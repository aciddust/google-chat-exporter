# Google Chat Exporter — Design

**Date:** 2026-04-25
**Status:** Approved (brainstorming complete)
**Author:** d3fau1t

## 1. 목적

특정 Google Chat 룸의 메시지, 메타데이터(스레드/반응/멘션/멤버), 첨부파일을 로컬에 풀 백업하기 위한 Claude Code 플러그인. Win/Mac 동일하게 동작. URL을 주면 즉시 추출되고, 같은 룸에 대해 매번 재실행 가능.

예시 입력: `https://chat.google.com/room/AAQAGxSn-Ys?cls=7`

## 2. 범위

### 포함
- 룸 단위 풀 추출(메시지, 스레드, 반응, 멘션, 멤버, 타임스탬프)
- 첨부파일 로컬 다운로드 (Google Drive 첨부 포함)
- JSON(원본 메타데이터 무손실) + Markdown(사람이 읽는 용도) 동시 출력
- 매번 재추출 = 항상 처음부터 전체 다시 받음 (증분 미지원)
- 본인이 멤버인 룸만

### 미포함 (YAGNI)
- 증분 동기화
- 다중 룸 일괄 추출 (한 번에 한 룸; 여러 번 호출하면 됨)
- HTML 출력
- Workspace 관리자용 도메인 위임 (Service Account 흐름)
- GUI

## 3. 인증 모델

**OAuth 2.0 Desktop App (User OAuth)** 만 지원.

- 사용자가 GCP Console에서 OAuth Client(Desktop) 생성 후 `client_secret.json` 다운로드
- `~/.config/gchat-exporter/client_secret.json` (Win: `%APPDATA%\gchat-exporter\client_secret.json`) 에 배치
- `/gchat-auth` 실행 → 브라우저 동의 → localhost loopback 콜백으로 토큰 수신 → `token.json` 저장 (mode 0600)
- `googleapis` OAuth2Client가 access_token 만료 시 refresh_token으로 자동 갱신, `tokens` 이벤트에서 디스크 재저장

### 필요 OAuth scopes
- `https://www.googleapis.com/auth/chat.spaces.readonly`
- `https://www.googleapis.com/auth/chat.messages.readonly`
- `https://www.googleapis.com/auth/chat.memberships.readonly`
- `https://www.googleapis.com/auth/drive.readonly`

## 4. 아키텍처

Claude Code 플러그인 = 슬래시 커맨드 래퍼 + Node.js TS 스크립트.

```
google-chat-exporter/
├── .claude-plugin/plugin.json
├── commands/
│   ├── gchat-auth.md
│   ├── gchat-export.md
│   └── gchat-status.md
├── scripts/
│   ├── auth.ts                  # /gchat-auth 진입점
│   ├── export.ts                # /gchat-export 진입점
│   ├── status.ts                # /gchat-status 진입점
│   └── lib/
│       ├── auth.ts              # 토큰 로드/저장/갱신, OAuth 흐름
│       ├── chat-client.ts       # Chat API 래퍼 (페이지네이션, 백오프)
│       ├── drive-client.ts      # Drive 첨부 다운로드
│       ├── space-resolver.ts    # URL/spaceId 입력 정규화
│       ├── markdown-renderer.ts # JSON → Markdown
│       ├── paths.ts             # cross-platform 경로 (config dir, sanitize)
│       └── types.ts
├── package.json
├── tsconfig.json
├── README.md
└── docs/
```

**왜 이 구조인가:**
- 슬래시 커맨드는 마크다운 1장 — Claude가 결정 없이 `npx tsx scripts/<x>.ts` 그대로 실행
- 실제 로직은 결정론적 Node 스크립트 → Claude 추론 개입 없음, 재현성 확보
- `npx tsx` 로 빌드 산출물 없이 TS 직접 실행 → 배포/관리 단순

### 컴포넌트 책임

| 컴포넌트 | 책임 | 의존 |
|---|---|---|
| `auth.ts` (lib) | client_secret 로드, OAuth2Client 생성, 토큰 저장/갱신 | googleapis, paths |
| `chat-client.ts` | spaces.get, members.list, messages.list 페이지네이션, 429/5xx 백오프 | auth |
| `drive-client.ts` | driveDataRef → 파일 다운로드, attachmentDataRef → media.download | auth |
| `space-resolver.ts` | URL/raw ID 입력을 `spaces/<id>` 정규형으로 | (순수 함수) |
| `markdown-renderer.ts` | messages.json + members.json → conversation.md | (순수 함수) |
| `paths.ts` | OS별 config 디렉토리, 파일명 sanitization | (순수 함수) |
| `export.ts` | 위 컴포넌트들을 조합한 메인 흐름 | 전부 |

## 5. 사용자 인터페이스 (슬래시 커맨드)

```
/gchat-auth                       # 최초 1회. OAuth 동의 + 토큰 저장
/gchat-export <URL-or-spaceId>    # 룸 추출
/gchat-export <URL> --out <path>  # 출력 경로 지정
/gchat-status                     # 토큰 존재/만료/scope 확인
```

기본 출력 디렉토리는 현재 작업 디렉토리의 `./google-chat-export/`.

### 출력 디렉토리 구조

```
google-chat-export/
└── <spaceId>-<sanitized-room-name>/
    ├── messages.json       # 모든 메시지 raw API 응답 배열 (메타데이터 무손실)
    ├── conversation.md     # 사람이 읽는 형태
    ├── members.json        # 멤버 목록 (displayName lookup용)
    ├── space.json          # 룸 자체 메타 (생성일, 타입 등)
    └── attachments/
        ├── <messageId>-<filename>
        └── ...
```

### 재실행 시 충돌 처리

같은 룸을 다시 추출하면 기존 출력 디렉토리를 `<dir>.bak.<ISO-timestamp>` 로 이름 변경 후 새로 받음. 덮어쓰기로 인한 데이터 손실 방지. (수동 정리는 사용자 책임)

## 6. 추출 흐름

1. 입력 파싱 (`space-resolver`): URL → `spaces/<id>` 정규화. 지원 형식: `chat.google.com/room/<id>`, `/dm/<id>`, `/space/<id>`, raw `<id>`.
2. 토큰 로드 (`auth`): 없거나 갱신 실패 시 명확한 에러 후 종료 (`/gchat-auth` 안내).
3. `spaces.get` → `space.json` 저장.
4. `spaces.members.list` 페이지네이션 → `members.json` 저장.
5. `spaces.messages.list` 페이지네이션 (`pageSize=100`, `orderBy=createTime asc`) → 메시지 누적. 매 페이지마다 stderr에 진행 표시. **수집 완료 시점에 `messages.json` 디스크 flush** (이후 첨부 다운로드 도중 죽어도 메시지는 남도록).
6. 각 메시지의 `attachment[]` 순회:
   - `driveDataRef.driveFileId` 있음 → Drive `files.get` (`alt=media`) 로 다운로드
   - `attachmentDataRef.resourceName` 있음 → Chat `media.download` 로 다운로드
   - 외부 URL 첨부는 다운로드 안 함, JSON에 URL만 보존
   - 저장 경로: `attachments/<messageId>-<sanitized-filename>`
   - 다운로드 실패 시 해당 메시지에 `attachment_download_error` 메타 추가, 나머지 진행
7. `markdown-renderer` 가 `messages.json` + `members.json` 읽어서 `conversation.md` 생성.
8. 완료 요약 출력: 메시지 수, 첨부 수, 출력 경로.

### Markdown 렌더링 규칙

- 시간순 정렬, 스레드는 들여쓰기 또는 `---` 구분
- 작성자: `users/<id>` → 멤버 lookup으로 `displayName`. 봇/앱은 `[App] <name>`
- 첨부: `[📎 filename.ext](attachments/<messageId>-<filename>)` 상대 링크
- 이모지 반응: 메시지 끝에 ` 👍 3  ❤️ 1`
- 멘션: `USER_MENTION` annotation을 `@displayName` 으로 치환
- 포맷팅 (`formattedText`): bold/italic/code/quote → 대응하는 markdown 문법
- 삭제된 메시지: `_[삭제된 메시지]_`

### Rate limit / 재시도

- 429 또는 5xx 응답 시 exponential backoff: 1s → 2s → 4s → 8s → 16s, 최대 5회.
- 5회 모두 실패하면 현재까지 받은 결과를 partial로 디스크 flush 후 종료, 명확한 에러 메시지 ("일부만 저장됨, 다시 실행하세요").

## 7. 에러 / 엣지 케이스

| 케이스 | 동작 |
|---|---|
| `client_secret.json` 없음 | 어디에 두라는 안내 메시지 후 종료 |
| `token.json` 없음 / refresh 거부 | "/gchat-auth 다시 실행하세요" 안내 후 종료 |
| Chat/Drive API 비활성화 | API 활성화 가이드 + 콘솔 링크 |
| 사용자가 룸 멤버 아님 (403) | "이 룸의 멤버가 아닙니다" |
| 잘못된 URL 형식 | 형식 예시 출력 후 종료 |
| 네트워크 단절 / 5xx | 백오프 재시도, 최대 5회 |
| 첨부 다운로드 실패 (권한 없음 등) | 해당 첨부 스킵, JSON에 에러 메타, 나머지 계속 |
| 디스크 공간 부족 | 명시적 에러 |
| 출력 디렉토리 이미 존재 | `.bak.<timestamp>` 로 rename 후 새로 받음 |
| 삭제된 메시지 | JSON 보존, Markdown은 placeholder |
| Windows 금지문자 (`< > : " / \ | ? *`) | `_` 로 치환 |
| Windows 경로 길이 260자 초과 | 룸 이름 부분 truncate |

## 8. 테스트 전략

### 단위 테스트 (vitest)
- `space-resolver`: URL 다양한 형식, 잘못된 입력
- `markdown-renderer`: JSON 픽스처 → 기대 Markdown 비교 (스레드/멘션/이모지/첨부/삭제)
- `paths`: 파일명 sanitization (Windows 금지문자, 길이)
- `auth`: 토큰 로드/저장, 만료 토큰 갱신 (mock OAuth2Client)

### 통합 테스트 (vitest + nock)
- Google API 응답 mock → 페이지네이션, 첨부 다운로드, 429 백오프, 부분 실패 흐름
- 가짜 작은 룸(메시지 5개, 스레드 1개, 첨부 2개) 풀 export → 출력 디렉토리 구조 검증

### 수동 검증 (1회)
- huray.net 실 룸으로 첫 실행 → JSON 무손실, Markdown 가독성, 첨부 실제 다운로드 여부 확인

### 의도적으로 테스트 안 함
- googleapis SDK 자체 (Google 책임)
- OAuth 콜백 서버 (수동 검증으로 충분)

## 9. 의존성

```json
{
  "dependencies": {
    "googleapis": "^144.0.0",
    "open": "^10.0.0"
  },
  "devDependencies": {
    "tsx": "^4.0.0",
    "typescript": "^5.0.0",
    "vitest": "^2.0.0",
    "nock": "^13.0.0",
    "@types/node": "^22.0.0"
  }
}
```

## 10. 비목표 / 향후 고려

- 증분 동기화는 추가하지 않음 (메시지 수정/삭제 동기화 엣지 케이스 비용 > 효용)
- 다중 룸 배치는 외부 셸 루프로 충분
- HTML 렌더링은 활용도 대비 비용 큼
- Service Account / domain-wide delegation 은 별도 admin 모드로 분리 가능하지만 현 단계 범위 밖

## 11. 슬래시 커맨드 매니페스트 예시

`commands/gchat-export.md`:
```markdown
---
description: Export a Google Chat room to JSON + Markdown with attachments
argument-hint: <room-url-or-spaceId> [--out <path>]
---

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/export.ts $ARGUMENTS`
```

`commands/gchat-auth.md`:
```markdown
---
description: One-time OAuth setup for Google Chat Exporter
---

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/auth.ts`
```

`commands/gchat-status.md`:
```markdown
---
description: Show current OAuth token status (existence, expiry, scopes)
---

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/status.ts`
```

## 12. 사용자 셋업 단계 (README 핵심)

1. 플러그인 설치 (`/plugin install` 또는 marketplace 등록 후)
2. `cd <plugin-root> && npm install` (1회)
3. GCP Console에서 OAuth Client(Desktop) 생성 → `client_secret.json` 다운로드 → `~/.config/gchat-exporter/client_secret.json` (Win: `%APPDATA%\gchat-exporter\client_secret.json`)
4. `/gchat-auth` 1회 실행
5. `/gchat-export <URL>` 사용
