# Google Chat Exporter

Google Chat 대화방(메시지, 스레드, 반응, 멤버, 첨부파일)을 로컬 디렉터리에 JSON + Markdown 형식으로 내보내는 Claude Code 플러그인입니다.

## 왜 만들었나

Google Chat 대화방의 내용을 LLM에게 요약시키려고 했습니다. 채팅방 URL을 그대로 넘겨봤지만 거절당합니다.

![URL 직접 접속 불가](docs/readme/failed-1.png)

> "보내주신 구글 채팅방 링크(URL)에 직접 접속하여 내용을 읽어오는 것은 지원되지 않고 있습니다."

LLM이 권하는 우회책은 결국 **대화 내용 복사/붙여넣기** 하나입니다. 메시지가 수백·수천 개에 달하는 실제 업무용 채팅방에서는 사실상 불가능합니다. 한번 더 채근해도 결론은 같습니다.

![권한상·기능상 지원 불가](docs/readme/failed-2.png)

> "저는 언어 모델일 뿐이라서 그것을 도와드릴 수가 없습니다."
>
> "현재 제가 직접 ... 채팅방에 접속해서 대화 내용을 읽어오거나 문서를 자동 생성하는 기능은 권한상 지원하지 않습니다."

이 플러그인은 그 공백을 메웁니다. Google Chat API와 Drive API를 OAuth 데스크톱 플로우로 직접 호출해서 대화방 내용을 통째로 로컬에 떨어뜨리고, LLM이 한 번에 읽을 수 있는 형태(JSON + Markdown + HTML)로 변환합니다. 이후 요약·검색·문서화는 평소 사용하던 Claude Code, Gemini 등 어떤 LLM에서도 자유롭게 할 수 있습니다.

## 결과

`/gchat-export <URL>` 한 번이면 메시지·멤버·첨부파일까지 모두 떨어집니다.

![export 실행 결과](docs/readme/done-1.png)

첨부파일은 messageId와 함께 디스크에 저장되고, 같은 폴더에 `conversation.md` / `conversation.html` / 원본 JSON이 함께 만들어집니다. 첨부 다운로드가 실패한 경우(예: Google Docs 네이티브 파일)는 `messages.json`에 사유와 함께 기록됩니다.

![export 디렉터리 구조](docs/readme/done-2.png)

## 설치 (최초 1회)

1. **의존성 설치** (플러그인 디렉터리에서): `npm install`

2. **Google Cloud Console에서 OAuth 자격증명 생성**:
   - `APIs & Services → Credentials` 열기
   - `Create Credentials → OAuth client ID`
   - 애플리케이션 유형: **Desktop app**
   - JSON 파일 다운로드

3. **자격증명을 지정 경로에 배치**:
   - macOS / Linux: `~/.config/gchat-exporter/client_secret.json`
   - Windows: `%APPDATA%\gchat-exporter\client_secret.json`

4. **동일 GCP 프로젝트에서 다음 API를 활성화**:
   - Google Chat API
   - Google Drive API

5. **인증 1회 실행**: `/gchat-auth` 슬래시 명령 실행. 브라우저가 열리면서 readonly 스코프 동의를 요청하고, refresh token이 `client_secret.json` 옆에 저장됩니다.

## 사용법

```text
/gchat-auth                                                  # 인증 (최초 1회)
/gchat-status                                                # OAuth 토큰 상태 확인

/gchat-export https://chat.google.com/room/AAQAGxSn-Ys       # 채팅방 내용 추출
/gchat-export <spaceId>
/gchat-export <URL> --out /path/to/output

/gchat-summary <export-dir>                                  # 타임라인 기반 요약 생성

/gchat-language [en|ko|ja|<custom>]                          # 응답 언어 설정/확인
```

URL은 다음 형식 모두 지원합니다 — `chat.google.com/{room,dm,space,app/chat}/<id>`, 그리고 `/u/<N>/` 계정 prefix가 붙은 모든 변형.

## 출력 구조

기본 출력 경로는 사용자 홈 디렉터리 아래의 `google-chat-export/`이며 cwd와 무관합니다:

| OS | 기본 경로 |
| --- | --- |
| macOS | `/Users/<username>/google-chat-export/` |
| Linux | `/home/<username>/google-chat-export/` |
| Windows | `C:\Users\<username>\google-chat-export\` |

다른 위치로 떨어뜨리려면 `--out <path>`를 추가하세요. 상대 경로도 허용되며 cwd 기준으로 해석됩니다.

```text
<홈 디렉터리>/google-chat-export/
└── <spaceId>-<room-name>/
    ├── space.json          # 대화방 메타데이터
    ├── members.json        # 멤버 목록
    ├── messages.json       # 원본 메시지 메타데이터 (무손실)
    ├── conversation.md     # Markdown 렌더링
    ├── conversation.html   # HTML 렌더링 (단일 파일, 라이트/다크 자동)
    └── attachments/
        ├── <messageId>-<filename>
        └── ...
```

`/gchat-summary <export-dir>`를 실행하면 같은 디렉터리에 `summary.md`와 `summary.html`이 추가됩니다. 메시지를 시간 버킷(일별 또는 주별, 기간에 따라 자동 선택)으로 묶고 주요 토픽·결정·액션 아이템을 LLM이 정리합니다.

같은 대화방에 대해 `/gchat-export`를 다시 실행하면 기존 디렉터리를 `<dir>.bak.<timestamp>` 로 이름을 바꿔 보관하므로, 이전 결과물이 덮어쓰이는 일은 없습니다.

## HTML 렌더링

![done-3.png](./docs/readme/done-3.png)

`conversation.html`은 외부 의존성 없는 단일 파일이라 어디서나 더블클릭으로 열립니다.

**투-페인 레이아웃** — Google Chat과 동일하게 왼쪽에 스레드 목록(루트 메시지만), 오른쪽에 선택한 스레드의 전체 답장이 표시됩니다. 시간순으로 평탄화되지 않으므로 다른 스레드의 답장이 끼어들어 그루핑이 깨지지 않습니다. 클릭으로 스레드를 전환하며, JS가 비활성화된 환경(LLM 등)에서는 모든 스레드가 위에서 아래로 보입니다.

자동 처리 항목:

- **채팅 UI 스타일** — 발신자별 결정론적 색상 아바타, 봇 메시지 별도 표시, 답장 수 뱃지
- **라이트/다크 테마** — OS 설정(`prefers-color-scheme`)에 자동 동기화
- **반응형** — 좁은 화면(800px 이하)에서는 두 패널이 위·아래로 stack
- **코드 블록** — 트리플 백틱(```` ``` ````)은 가로 스크롤 가능한 `<pre>` 블록, 인라인 백틱(`` ` ``)은 모노스페이스 인라인 코드로 렌더
- **멘션** — 메시지 본문의 `@users/<id>`, `<users/<id>>`, `<users/<id>|이름>` 패턴을 멤버 정보로 해석 (annotations 없는 raw 멘션도 인식)
- **링크** — `<URL>`, `<URL|표시 텍스트>` 형식을 새 탭에서 열리는 anchor로 변환 (javascript: 등 위험 스킴은 거부)
- **메시지 참조** — `rs/<id>`, `messages/<id>`, `spaces/<spaceId>/messages/<id>` 패턴을 자동 인식. 참조된 메시지가 같은 export 안에 있으면 발신자 + 미리보기가 페이드아웃되는 quote-card로 렌더되고 클릭 시 해당 메시지 위치로 부드럽게 스크롤·하이라이트됩니다. 참조된 메시지가 export 범위 밖이면 ref pill로 fallback
- **첨부파일** — 로컬에 다운로드된 파일은 상대 경로 링크로, 실패한 항목은 사유와 함께 노출. **이미지(png/jpg/gif/webp/svg/heic 등)는 인라인 `<img>`로 메시지 안에 바로 렌더**되며 클릭 시 새 탭에서 원본 크기로 열립니다 (markdown에서도 `![alt](url)` 문법으로 출력해 GitHub 등에서 인라인으로 보임)

코드 블록 안의 멘션·참조·링크 패턴은 변환되지 않고 원문 그대로 보존됩니다. 그래서 코드 예제에 사용자 ID나 메시지 리소스 이름이 들어 있어도 안전합니다.

## Google Workspace 파일

채팅에 첨부된 Google Docs/Sheets/Slides 등은 일반 binary가 아니라 Workspace 네이티브 타입이라 로컬로 다운로드하지 않고 Drive `webViewLink`(원본 문서로 가는 URL)를 그대로 첨부 링크로 보존합니다. 메시지의 첨부 항목을 클릭하면 새 탭에서 Docs/Sheets/Slides가 열립니다.

권한이 없는 일반 binary 파일이 다운로드 실패한 경우엔 사유가 `messages.json`의 `attachment_download_errors` 필드에 기록되고 다른 메시지 처리는 계속 진행됩니다.

## 익명화

멤버 목록(`members.json`)에 없는 사용자가 메시지에 등장하면 raw `users/<id>`를 그대로 노출하지 않고 결정론적 가명으로 대체합니다.

```text
@users/114571566793211388513   →   @고독한 미식가
@users/991122334455667788123   →   @선릉역 이혜미
```

같은 ID는 항상 같은 가명으로 매핑되므로, 한 사람이 대화방 전체에서 일관된 이름으로 보입니다. 가명은 FNV-1a 해시를 시드로 두 가지 패턴(수식어+페르소나, 장소+이름) 중 하나를 결정론적으로 선택합니다. raw 숫자 ID는 어떤 출력에도 노출되지 않습니다.

## 사용하는 OAuth 스코프

- `chat.spaces.readonly`
- `chat.messages.readonly`
- `chat.memberships.readonly`
- `drive.readonly`
