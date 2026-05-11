# Google Chat Exporter Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Claude Code plugin that exports a Google Chat room (messages + threads + reactions + members + attachments) to a local directory as JSON + Markdown.

**Architecture:** Three thin slash-command wrappers (`/gchat-auth`, `/gchat-export`, `/gchat-status`) each shell out to a Node.js TypeScript script via `npx tsx`. Heavy lifting happens in pure TS modules under `scripts/lib/`. Authentication uses OAuth 2.0 Desktop App flow with localhost loopback callback.

**Tech Stack:** Node.js 20+, TypeScript, `googleapis` SDK, `open` (browser launch), `vitest` (test runner), `nock` (HTTP mocking).

**Spec:** [docs/superpowers/specs/2026-04-25-google-chat-exporter-design.md](../specs/2026-04-25-google-chat-exporter-design.md)

---

## File Structure

```
google-chat-exporter/
├── .claude-plugin/
│   └── plugin.json                  # Plugin manifest
├── commands/
│   ├── gchat-auth.md                # /gchat-auth slash command
│   ├── gchat-export.md              # /gchat-export slash command
│   └── gchat-status.md              # /gchat-status slash command
├── scripts/
│   ├── auth.ts                      # OAuth flow entry point
│   ├── export.ts                    # Export orchestration entry point
│   ├── status.ts                    # Token status entry point
│   └── lib/
│       ├── paths.ts                 # OS-agnostic paths + filename sanitize
│       ├── space-resolver.ts        # URL/spaceId → "spaces/<id>" normalization
│       ├── types.ts                 # Shared TypeScript types
│       ├── auth.ts                  # Token load/save/refresh, OAuth2Client factory
│       ├── chat-client.ts           # Chat API: spaces/members/messages with pagination + backoff
│       ├── drive-client.ts          # Drive + Chat media downloads
│       └── markdown-renderer.ts     # JSON → conversation.md
├── tests/
│   ├── unit/
│   │   ├── paths.test.ts
│   │   ├── space-resolver.test.ts
│   │   ├── markdown-renderer.test.ts
│   │   ├── auth.test.ts
│   │   ├── chat-client.test.ts
│   │   └── drive-client.test.ts
│   ├── integration/
│   │   └── export.test.ts
│   └── fixtures/
│       ├── messages.json
│       └── members.json
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── README.md
└── docs/
```

**Module boundaries:** Pure functions (`paths`, `space-resolver`, `markdown-renderer`) have no I/O. API clients (`chat-client`, `drive-client`) take an authenticated `OAuth2Client` and return data. `auth.ts` (lib) handles token persistence. Script entry points (`auth.ts`, `export.ts`, `status.ts`) compose these and handle CLI/UX.

---

## Task 1: Project Scaffold

**Files:**
- Create: `package.json`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `.claude-plugin/plugin.json`
- Create: `scripts/.gitkeep`, `scripts/lib/.gitkeep`, `tests/unit/.gitkeep`, `tests/fixtures/.gitkeep`, `commands/.gitkeep`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "google-chat-exporter",
  "version": "0.1.0",
  "private": true,
  "description": "Claude Code plugin that exports Google Chat rooms to JSON + Markdown",
  "type": "module",
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "googleapis": "^144.0.0",
    "open": "^10.1.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "nock": "^13.5.0",
    "tsx": "^4.19.0",
    "typescript": "^5.6.0",
    "vitest": "^2.1.0"
  },
  "engines": {
    "node": ">=20"
  }
}
```

- [ ] **Step 2: Create tsconfig.json**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2022"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "skipLibCheck": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "forceConsistentCasingInFileNames": true,
    "noEmit": true,
    "types": ["node"]
  },
  "include": ["scripts/**/*.ts", "tests/**/*.ts"]
}
```

- [ ] **Step 3: Create vitest.config.ts**

```ts
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
```

- [ ] **Step 4: Create .claude-plugin/plugin.json**

```json
{
  "name": "google-chat-exporter",
  "version": "0.1.0",
  "description": "Export Google Chat rooms to JSON + Markdown with attachments",
  "author": "huray"
}
```

- [ ] **Step 5: Install dependencies**

Run: `npm install`
Expected: `node_modules/` populated, `package-lock.json` created, no errors.

- [ ] **Step 6: Verify typecheck baseline**

Run: `npm run typecheck`
Expected: PASS (no source files yet, so nothing to fail).

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json tsconfig.json vitest.config.ts .claude-plugin/plugin.json
git commit -m "chore: scaffold Node.js + TypeScript project"
```

---

## Task 2: paths.ts (Pure Utility)

OS-agnostic config directory and filename sanitization. Pure functions only — no actual I/O.

**Files:**
- Create: `scripts/lib/paths.ts`
- Create: `tests/unit/paths.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/paths.test.ts`:

```ts
import { describe, it, expect, vi, afterEach } from 'vitest';
import { getConfigDir, sanitizeFilename, truncateForWindowsPath } from '../../scripts/lib/paths.js';
import os from 'node:os';

describe('getConfigDir', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('returns ~/.config/gchat-exporter on darwin', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/Users/test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('darwin');
    expect(getConfigDir()).toBe('/Users/test/.config/gchat-exporter');
  });

  it('returns ~/.config/gchat-exporter on linux', () => {
    vi.spyOn(os, 'homedir').mockReturnValue('/home/test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('linux');
    expect(getConfigDir()).toBe('/home/test/.config/gchat-exporter');
  });

  it('returns %APPDATA%/gchat-exporter on win32', () => {
    vi.stubEnv('APPDATA', 'C:\\Users\\test\\AppData\\Roaming');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    expect(getConfigDir()).toBe('C:\\Users\\test\\AppData\\Roaming\\gchat-exporter');
  });

  it('falls back to homedir/AppData/Roaming on win32 if APPDATA unset', () => {
    vi.stubEnv('APPDATA', '');
    vi.spyOn(os, 'homedir').mockReturnValue('C:\\Users\\test');
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    expect(getConfigDir()).toBe('C:\\Users\\test\\AppData\\Roaming\\gchat-exporter');
  });
});

describe('sanitizeFilename', () => {
  it('replaces Windows forbidden chars with underscore', () => {
    expect(sanitizeFilename('a<b>c:d"e/f\\g|h?i*j')).toBe('a_b_c_d_e_f_g_h_i_j');
  });

  it('replaces ASCII control chars with underscore', () => {
    expect(sanitizeFilename('a\x00b\x1fc')).toBe('a_b_c');
  });

  it('strips trailing dots and spaces (Windows)', () => {
    expect(sanitizeFilename('name.   ')).toBe('name');
    expect(sanitizeFilename('name...')).toBe('name');
  });

  it('preserves normal filenames', () => {
    expect(sanitizeFilename('report-2026.pdf')).toBe('report-2026.pdf');
  });

  it('returns underscore for empty string', () => {
    expect(sanitizeFilename('')).toBe('_');
  });

  it('returns underscore for whitespace-only', () => {
    expect(sanitizeFilename('   ')).toBe('_');
  });
});

describe('truncateForWindowsPath', () => {
  it('returns name unchanged when under limit', () => {
    expect(truncateForWindowsPath('short.txt', 100)).toBe('short.txt');
  });

  it('truncates long names preserving extension', () => {
    const long = 'a'.repeat(50) + '.pdf';
    expect(truncateForWindowsPath(long, 20)).toBe('aaaaaaaaaaaaaaaa.pdf');
  });

  it('truncates names without extension', () => {
    expect(truncateForWindowsPath('a'.repeat(50), 10)).toBe('aaaaaaaaaa');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- paths`
Expected: FAIL — `Cannot find module '../../scripts/lib/paths.js'`.

- [ ] **Step 3: Implement paths.ts**

Create `scripts/lib/paths.ts`:

```ts
import os from 'node:os';
import path from 'node:path';

export function getConfigDir(): string {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA;
    if (appData) return path.join(appData, 'gchat-exporter');
    return path.join(os.homedir(), 'AppData', 'Roaming', 'gchat-exporter');
  }
  return path.join(os.homedir(), '.config', 'gchat-exporter');
}

const WINDOWS_FORBIDDEN = /[<>:"/\\|?*\x00-\x1f]/g;

export function sanitizeFilename(name: string): string {
  const replaced = name.replace(WINDOWS_FORBIDDEN, '_');
  const stripped = replaced.replace(/[. ]+$/, '');
  return stripped.length === 0 ? '_' : stripped;
}

export function truncateForWindowsPath(name: string, maxLen: number): string {
  if (name.length <= maxLen) return name;
  const ext = path.extname(name);
  const base = name.slice(0, name.length - ext.length);
  const baseMax = Math.max(0, maxLen - ext.length);
  return base.slice(0, baseMax) + ext;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- paths`
Expected: PASS — all tests green.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/paths.ts tests/unit/paths.test.ts
git commit -m "feat: add cross-platform paths and filename sanitization"
```

---

## Task 3: space-resolver.ts (Pure Utility)

URL/raw-id → canonical `spaces/<id>` form. Pure function, no I/O.

**Files:**
- Create: `scripts/lib/space-resolver.ts`
- Create: `tests/unit/space-resolver.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/space-resolver.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { parseSpaceId } from '../../scripts/lib/space-resolver.js';

describe('parseSpaceId', () => {
  it('parses room URL', () => {
    expect(parseSpaceId('https://chat.google.com/room/AAQAGxSn-Ys?cls=7'))
      .toBe('spaces/AAQAGxSn-Ys');
  });

  it('parses room URL without query', () => {
    expect(parseSpaceId('https://chat.google.com/room/AAQAGxSn-Ys'))
      .toBe('spaces/AAQAGxSn-Ys');
  });

  it('parses dm URL', () => {
    expect(parseSpaceId('https://chat.google.com/dm/abc123'))
      .toBe('spaces/abc123');
  });

  it('parses space URL', () => {
    expect(parseSpaceId('https://chat.google.com/space/xyz789'))
      .toBe('spaces/xyz789');
  });

  it('accepts already-prefixed canonical form', () => {
    expect(parseSpaceId('spaces/AAQAGxSn-Ys')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('accepts raw spaceId', () => {
    expect(parseSpaceId('AAQAGxSn-Ys')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('trims whitespace', () => {
    expect(parseSpaceId('  AAQAGxSn-Ys  ')).toBe('spaces/AAQAGxSn-Ys');
  });

  it('throws on empty string', () => {
    expect(() => parseSpaceId('')).toThrow(/empty/i);
  });

  it('throws on URL without recognizable space segment', () => {
    expect(() => parseSpaceId('https://chat.google.com/'))
      .toThrow(/could not extract space id/i);
  });

  it('throws on input with invalid characters', () => {
    expect(() => parseSpaceId('bad id with spaces'))
      .toThrow(/invalid/i);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- space-resolver`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement space-resolver.ts**

Create `scripts/lib/space-resolver.ts`:

```ts
const URL_PATTERN = /chat\.google\.com\/(?:room|dm|space)\/([A-Za-z0-9_-]+)/;
const VALID_ID = /^[A-Za-z0-9_-]+$/;

export function parseSpaceId(input: string): string {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    throw new Error('Space input is empty');
  }

  if (trimmed.startsWith('spaces/')) {
    const id = trimmed.slice('spaces/'.length);
    if (!VALID_ID.test(id)) {
      throw new Error(`Invalid space id in canonical form: ${trimmed}`);
    }
    return `spaces/${id}`;
  }

  if (trimmed.includes('chat.google.com')) {
    const match = trimmed.match(URL_PATTERN);
    if (!match) {
      throw new Error(
        `Could not extract space id from URL. Expected /room/<id>, /dm/<id>, or /space/<id>: ${trimmed}`
      );
    }
    return `spaces/${match[1]}`;
  }

  if (!VALID_ID.test(trimmed)) {
    throw new Error(
      `Invalid space id: ${trimmed}. Expected URL or alphanumeric id (with - or _).`
    );
  }
  return `spaces/${trimmed}`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- space-resolver`
Expected: PASS — all 10 tests green.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/space-resolver.ts tests/unit/space-resolver.test.ts
git commit -m "feat: parse Google Chat URLs and space ids"
```

---

## Task 4: types.ts

Shared TypeScript types matching Chat API + Drive API responses we use. Defining these centrally keeps later tasks consistent.

**Files:**
- Create: `scripts/lib/types.ts`

- [ ] **Step 1: Create types.ts**

```ts
export interface OAuthClientSecret {
  installed?: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
  web?: {
    client_id: string;
    client_secret: string;
    redirect_uris: string[];
  };
}

export interface StoredToken {
  access_token?: string;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  expiry_date?: number;
}

export interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
  createTime?: string;
  [key: string]: unknown;
}

export interface ChatMember {
  name: string;
  member?: { name?: string; type?: string; displayName?: string };
  role?: string;
  state?: string;
  createTime?: string;
  [key: string]: unknown;
}

export interface ChatAttachment {
  name?: string;
  contentName?: string;
  contentType?: string;
  attachmentDataRef?: { resourceName?: string; attachmentUploadToken?: string };
  driveDataRef?: { driveFileId?: string };
  thumbnailUri?: string;
  downloadUri?: string;
  source?: string;
  [key: string]: unknown;
}

export interface ChatAnnotation {
  type?: string;
  startIndex?: number;
  length?: number;
  userMention?: { user?: { name?: string; displayName?: string }; type?: string };
  slashCommand?: { commandName?: string };
  richLinkMetadata?: unknown;
  [key: string]: unknown;
}

export interface ChatEmoji {
  unicode?: string;
  customEmoji?: { uid?: string };
}

export interface ChatReaction {
  name?: string;
  user?: { name?: string };
  emoji?: ChatEmoji;
}

export interface ChatMessage {
  name: string;
  sender?: { name?: string; displayName?: string; type?: string };
  createTime?: string;
  lastUpdateTime?: string;
  text?: string;
  formattedText?: string;
  thread?: { name?: string };
  attachment?: ChatAttachment[];
  annotations?: ChatAnnotation[];
  emojiReactionSummaries?: Array<{ emoji?: ChatEmoji; reactionCount?: number }>;
  deletionMetadata?: { deletionType?: string };
  attachment_download_errors?: Array<{ index: number; reason: string }>;
  [key: string]: unknown;
}

export interface ExportSummary {
  spaceId: string;
  spaceName: string | undefined;
  outputDir: string;
  messageCount: number;
  attachmentCount: number;
  attachmentErrors: number;
}
```

- [ ] **Step 2: Verify typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Commit**

```bash
git add scripts/lib/types.ts
git commit -m "feat: add shared types for Chat/Drive API"
```

---

## Task 5: lib/auth.ts (Token Persistence + OAuth Client Factory)

Pure-ish I/O module: load client_secret, load/save tokens, build an `OAuth2Client` that auto-persists refreshed tokens.

**Files:**
- Create: `scripts/lib/auth.ts`
- Create: `tests/unit/auth.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/auth.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  loadClientSecret,
  loadToken,
  saveToken,
  CLIENT_SECRET_FILE,
  TOKEN_FILE,
} from '../../scripts/lib/auth.js';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-auth-'));
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
});

describe('loadClientSecret', () => {
  it('reads installed-shape client_secret.json', async () => {
    const file = path.join(tmpDir, 'cs.json');
    await fs.writeFile(file, JSON.stringify({
      installed: {
        client_id: 'cid',
        client_secret: 'csecret',
        redirect_uris: ['http://localhost'],
      },
    }));
    const result = await loadClientSecret(file);
    expect(result.client_id).toBe('cid');
    expect(result.client_secret).toBe('csecret');
  });

  it('reads web-shape client_secret.json as fallback', async () => {
    const file = path.join(tmpDir, 'cs.json');
    await fs.writeFile(file, JSON.stringify({
      web: {
        client_id: 'cid2',
        client_secret: 'csecret2',
        redirect_uris: ['http://localhost'],
      },
    }));
    const result = await loadClientSecret(file);
    expect(result.client_id).toBe('cid2');
  });

  it('throws helpful error when file missing', async () => {
    await expect(loadClientSecret(path.join(tmpDir, 'nope.json')))
      .rejects.toThrow(/client_secret\.json not found/i);
  });

  it('throws when JSON has neither installed nor web shape', async () => {
    const file = path.join(tmpDir, 'cs.json');
    await fs.writeFile(file, JSON.stringify({ random: true }));
    await expect(loadClientSecret(file)).rejects.toThrow(/installed.*web/i);
  });
});

describe('loadToken / saveToken', () => {
  it('returns null when token file missing', async () => {
    expect(await loadToken(path.join(tmpDir, 'no.json'))).toBeNull();
  });

  it('round-trips token via save then load', async () => {
    const file = path.join(tmpDir, 'token.json');
    const token = {
      access_token: 'a',
      refresh_token: 'r',
      expiry_date: 1700000000000,
      scope: 'x',
    };
    await saveToken(file, token);
    const loaded = await loadToken(file);
    expect(loaded).toEqual(token);
  });

  it('saveToken sets file mode 0600 on POSIX', async () => {
    if (process.platform === 'win32') return;
    const file = path.join(tmpDir, 'token.json');
    await saveToken(file, { access_token: 'a' });
    const stat = await fs.stat(file);
    const mode = stat.mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe('CLIENT_SECRET_FILE / TOKEN_FILE', () => {
  it('point inside config dir', () => {
    expect(CLIENT_SECRET_FILE).toMatch(/gchat-exporter[\\/]client_secret\.json$/);
    expect(TOKEN_FILE).toMatch(/gchat-exporter[\\/]token\.json$/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- auth`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement lib/auth.ts**

Create `scripts/lib/auth.ts`:

```ts
import fs from 'node:fs/promises';
import path from 'node:path';
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import { getConfigDir } from './paths.js';
import type { OAuthClientSecret, StoredToken } from './types.js';

export const CLIENT_SECRET_FILE = path.join(getConfigDir(), 'client_secret.json');
export const TOKEN_FILE = path.join(getConfigDir(), 'token.json');

export const SCOPES = [
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
  'https://www.googleapis.com/auth/drive.readonly',
];

export interface FlatClientSecret {
  client_id: string;
  client_secret: string;
  redirect_uris: string[];
}

export async function loadClientSecret(file: string): Promise<FlatClientSecret> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(
        `client_secret.json not found at ${file}.\n` +
          `Create an OAuth Client (Desktop app) in GCP Console and place the downloaded JSON there.`
      );
    }
    throw err;
  }
  const parsed = JSON.parse(raw) as OAuthClientSecret;
  const data = parsed.installed ?? parsed.web;
  if (!data) {
    throw new Error(
      `client_secret.json must contain "installed" or "web" key. Got: ${Object.keys(parsed).join(', ')}`
    );
  }
  return {
    client_id: data.client_id,
    client_secret: data.client_secret,
    redirect_uris: data.redirect_uris,
  };
}

export async function loadToken(file: string): Promise<StoredToken | null> {
  try {
    const raw = await fs.readFile(file, 'utf8');
    return JSON.parse(raw) as StoredToken;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

export async function saveToken(file: string, token: StoredToken): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const json = JSON.stringify(token, null, 2);
  if (process.platform === 'win32') {
    await fs.writeFile(file, json, 'utf8');
  } else {
    await fs.writeFile(file, json, { encoding: 'utf8', mode: 0o600 });
    await fs.chmod(file, 0o600);
  }
}

export interface CreateClientOptions {
  redirectUri?: string;
  tokenFile?: string;
}

export async function createOAuth2Client(
  opts: CreateClientOptions = {}
): Promise<OAuth2Client> {
  const secret = await loadClientSecret(CLIENT_SECRET_FILE);
  const redirectUri = opts.redirectUri ?? secret.redirect_uris[0] ?? 'http://localhost';
  const client = new google.auth.OAuth2(secret.client_id, secret.client_secret, redirectUri);

  const tokenFile = opts.tokenFile ?? TOKEN_FILE;
  const existing = await loadToken(tokenFile);
  if (existing) client.setCredentials(existing);

  client.on('tokens', (tokens) => {
    const merged: StoredToken = { ...(existing ?? {}), ...tokens };
    saveToken(tokenFile, merged).catch((err) => {
      console.error('[warn] failed to persist refreshed token:', err);
    });
  });

  return client;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- auth`
Expected: PASS — all tests green. (Note: `createOAuth2Client` is exercised manually in Task 6's verification.)

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/auth.ts tests/unit/auth.test.ts
git commit -m "feat: add OAuth token persistence and client factory"
```

---

## Task 6: scripts/auth.ts (OAuth Desktop Flow)

Interactive script: open browser, capture authorization code via localhost loopback, exchange for tokens. Browser-driven, so we cover URL building and code exchange unit-testably and rely on manual verification for the live flow.

**Files:**
- Create: `scripts/auth.ts`

- [ ] **Step 1: Implement scripts/auth.ts**

Create `scripts/auth.ts`:

```ts
import http from 'node:http';
import { AddressInfo } from 'node:net';
import { URL } from 'node:url';
import open from 'open';
import { createOAuth2Client, saveToken, SCOPES, TOKEN_FILE, loadClientSecret, CLIENT_SECRET_FILE } from './lib/auth.js';
import { google } from 'googleapis';

async function getAuthorizationCode(authUrl: (redirectUri: string) => string): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      try {
        if (!req.url) return;
        const reqUrl = new URL(req.url, `http://localhost`);
        const code = reqUrl.searchParams.get('code');
        const error = reqUrl.searchParams.get('error');
        if (error) {
          res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(`OAuth error: ${error}`);
          server.close();
          reject(new Error(`OAuth error: ${error}`));
          return;
        }
        if (code) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<html><body><h2>Authentication successful.</h2><p>You can close this tab.</p></body></html>');
          server.close();
          const port = (server.address() as AddressInfo).port;
          resolve({ code, redirectUri: `http://localhost:${port}` });
        }
      } catch (err) {
        reject(err as Error);
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      const redirectUri = `http://localhost:${port}`;
      const url = authUrl(redirectUri);
      console.log(`Opening browser for Google sign-in...`);
      console.log(`If the browser does not open automatically, visit:\n  ${url}`);
      open(url).catch((err) => {
        console.error('[warn] could not open browser automatically:', err);
      });
    });

    server.on('error', reject);
  });
}

async function main() {
  const secret = await loadClientSecret(CLIENT_SECRET_FILE);

  const { code, redirectUri } = await getAuthorizationCode((redirectUri) => {
    const client = new google.auth.OAuth2(secret.client_id, secret.client_secret, redirectUri);
    return client.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: SCOPES,
    });
  });

  const client = new google.auth.OAuth2(secret.client_id, secret.client_secret, redirectUri);
  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    console.warn(
      '[warn] No refresh_token returned. You may need to revoke previous consent at ' +
        'https://myaccount.google.com/permissions and re-run /gchat-auth.'
    );
  }
  await saveToken(TOKEN_FILE, tokens);
  console.log(`✅ Authentication complete. Token saved to ${TOKEN_FILE}.`);
}

main().catch((err) => {
  console.error('Authentication failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

- [ ] **Step 2: Verify typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Manual verification (one-time)**

Run: `npx tsx scripts/auth.ts`

Expected:
1. Browser opens to Google consent screen for the four scopes.
2. After consent, browser shows "Authentication successful."
3. Terminal prints `✅ Authentication complete.`
4. `~/.config/gchat-exporter/token.json` exists with mode 0600 (POSIX) and contains `access_token` + `refresh_token`.

If the run fails, fix and re-verify before committing.

- [ ] **Step 4: Commit**

```bash
git add scripts/auth.ts
git commit -m "feat: add OAuth desktop authentication script"
```

---

## Task 7: scripts/status.ts (Token Status)

Print token state for debugging.

**Files:**
- Create: `scripts/status.ts`

- [ ] **Step 1: Implement scripts/status.ts**

Create `scripts/status.ts`:

```ts
import { CLIENT_SECRET_FILE, TOKEN_FILE, loadToken } from './lib/auth.js';
import fs from 'node:fs/promises';

async function main() {
  console.log('Google Chat Exporter — auth status');
  console.log('');
  console.log(`Client secret: ${CLIENT_SECRET_FILE}`);
  try {
    await fs.access(CLIENT_SECRET_FILE);
    console.log('  → present');
  } catch {
    console.log('  → MISSING. Place client_secret.json from GCP Console here.');
  }

  console.log(`Token file:    ${TOKEN_FILE}`);
  const token = await loadToken(TOKEN_FILE);
  if (!token) {
    console.log('  → MISSING. Run /gchat-auth.');
    return;
  }
  console.log('  → present');
  if (token.scope) console.log(`  scopes:   ${token.scope}`);
  if (token.expiry_date) {
    const date = new Date(token.expiry_date);
    const expired = token.expiry_date < Date.now();
    console.log(`  expires:  ${date.toISOString()} ${expired ? '(EXPIRED — will auto-refresh)' : ''}`);
  }
  console.log(`  refresh_token: ${token.refresh_token ? 'yes' : 'NO (re-run /gchat-auth)'}`);
}

main().catch((err) => {
  console.error('Status check failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

- [ ] **Step 2: Verify typecheck**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 3: Manual verification**

Run: `npx tsx scripts/status.ts`
Expected: Prints both file paths, indicates `client_secret.json` and `token.json` are present (assuming Task 6 ran), shows scopes + expiry.

- [ ] **Step 4: Commit**

```bash
git add scripts/status.ts
git commit -m "feat: add status command for OAuth token inspection"
```

---

## Task 8: lib/chat-client.ts (Chat API Wrapper)

Pagination over `messages.list` + `members.list`, retry with exponential backoff on 429/5xx. Test with `nock`.

**Files:**
- Create: `scripts/lib/chat-client.ts`
- Create: `tests/unit/chat-client.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/chat-client.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import nock from 'nock';
import { google } from 'googleapis';
import { getSpace, listAllMembers, listAllMessages, withBackoff } from '../../scripts/lib/chat-client.js';

const CHAT_BASE = 'https://chat.googleapis.com';

function fakeAuthClient() {
  const c = new google.auth.OAuth2('cid', 'csecret', 'http://localhost');
  c.setCredentials({ access_token: 'fake-access-token', expiry_date: Date.now() + 3_600_000 });
  return c;
}

beforeEach(() => {
  nock.cleanAll();
});

afterEach(() => {
  nock.cleanAll();
});

describe('getSpace', () => {
  it('fetches a space by id', async () => {
    nock(CHAT_BASE)
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'My Room' });

    const result = await getSpace(fakeAuthClient(), 'spaces/abc');
    expect(result.displayName).toBe('My Room');
  });
});

describe('listAllMembers', () => {
  it('paginates through members', async () => {
    nock(CHAT_BASE)
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, {
        memberships: [{ name: 'spaces/abc/members/u1' }],
        nextPageToken: 'p2',
      });
    nock(CHAT_BASE)
      .get('/v1/spaces/abc/members')
      .query((q) => q.pageToken === 'p2')
      .reply(200, {
        memberships: [{ name: 'spaces/abc/members/u2' }],
      });

    const members = await listAllMembers(fakeAuthClient(), 'spaces/abc');
    expect(members).toHaveLength(2);
    expect(members[0]!.name).toBe('spaces/abc/members/u1');
  });
});

describe('listAllMessages', () => {
  it('paginates through messages', async () => {
    nock(CHAT_BASE)
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [{ name: 'spaces/abc/messages/m1', text: 'hi' }],
        nextPageToken: 'p2',
      });
    nock(CHAT_BASE)
      .get('/v1/spaces/abc/messages')
      .query((q) => q.pageToken === 'p2')
      .reply(200, {
        messages: [{ name: 'spaces/abc/messages/m2', text: 'bye' }],
      });

    const messages: any[] = [];
    let pageCount = 0;
    for await (const page of listAllMessages(fakeAuthClient(), 'spaces/abc')) {
      messages.push(...page);
      pageCount += 1;
    }
    expect(messages).toHaveLength(2);
    expect(pageCount).toBe(2);
  });
});

describe('withBackoff', () => {
  it('returns immediately on success', async () => {
    let calls = 0;
    const result = await withBackoff(async () => {
      calls += 1;
      return 'ok';
    }, { initialDelayMs: 1, maxAttempts: 5 });
    expect(result).toBe('ok');
    expect(calls).toBe(1);
  });

  it('retries on 429 then succeeds', async () => {
    let calls = 0;
    const result = await withBackoff(async () => {
      calls += 1;
      if (calls < 3) {
        const err = new Error('rate limited') as Error & { code?: number };
        err.code = 429;
        throw err;
      }
      return 'recovered';
    }, { initialDelayMs: 1, maxAttempts: 5 });
    expect(result).toBe('recovered');
    expect(calls).toBe(3);
  });

  it('does not retry on 4xx other than 429', async () => {
    let calls = 0;
    await expect(withBackoff(async () => {
      calls += 1;
      const err = new Error('forbidden') as Error & { code?: number };
      err.code = 403;
      throw err;
    }, { initialDelayMs: 1, maxAttempts: 5 })).rejects.toThrow(/forbidden/);
    expect(calls).toBe(1);
  });

  it('throws after maxAttempts', async () => {
    let calls = 0;
    await expect(withBackoff(async () => {
      calls += 1;
      const err = new Error('server error') as Error & { code?: number };
      err.code = 503;
      throw err;
    }, { initialDelayMs: 1, maxAttempts: 3 })).rejects.toThrow(/server error/);
    expect(calls).toBe(3);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- chat-client`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement chat-client.ts**

Create `scripts/lib/chat-client.ts`:

```ts
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { ChatMessage, ChatMember, ChatSpace } from './types.js';

const PAGE_SIZE = 100;

export interface BackoffOptions {
  initialDelayMs?: number;
  maxAttempts?: number;
}

export async function withBackoff<T>(fn: () => Promise<T>, opts: BackoffOptions = {}): Promise<T> {
  const initial = opts.initialDelayMs ?? 1000;
  const max = opts.maxAttempts ?? 5;
  let attempt = 0;
  let delay = initial;
  while (true) {
    attempt += 1;
    try {
      return await fn();
    } catch (err: unknown) {
      const code = (err as { code?: number }).code;
      const retriable = code === 429 || (typeof code === 'number' && code >= 500 && code < 600);
      if (!retriable || attempt >= max) throw err;
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

function chatService(auth: OAuth2Client) {
  return google.chat({ version: 'v1', auth });
}

export async function getSpace(auth: OAuth2Client, spaceName: string): Promise<ChatSpace> {
  const chat = chatService(auth);
  const res = await withBackoff(() => chat.spaces.get({ name: spaceName }));
  return res.data as ChatSpace;
}

export async function listAllMembers(auth: OAuth2Client, spaceName: string): Promise<ChatMember[]> {
  const chat = chatService(auth);
  const out: ChatMember[] = [];
  let pageToken: string | undefined;
  do {
    const res = await withBackoff(() =>
      chat.spaces.members.list({
        parent: spaceName,
        pageSize: PAGE_SIZE,
        pageToken,
      })
    );
    for (const m of res.data.memberships ?? []) out.push(m as ChatMember);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

export async function* listAllMessages(
  auth: OAuth2Client,
  spaceName: string
): AsyncGenerator<ChatMessage[], void, void> {
  const chat = chatService(auth);
  let pageToken: string | undefined;
  do {
    const res = await withBackoff(() =>
      chat.spaces.messages.list({
        parent: spaceName,
        pageSize: PAGE_SIZE,
        orderBy: 'createTime asc',
        pageToken,
      })
    );
    yield (res.data.messages ?? []) as ChatMessage[];
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- chat-client`
Expected: PASS — all tests green.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/chat-client.ts tests/unit/chat-client.test.ts
git commit -m "feat: add Chat API client with pagination and backoff"
```

---

## Task 9: lib/drive-client.ts (Attachment Downloads)

Two download paths: Drive files (via Drive API) and Chat-uploaded attachments (via Chat `media.download`). Returns the saved path.

**Files:**
- Create: `scripts/lib/drive-client.ts`
- Create: `tests/unit/drive-client.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/unit/drive-client.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { google } from 'googleapis';
import { downloadDriveFile, downloadChatAttachment } from '../../scripts/lib/drive-client.js';

let tmpDir: string;

beforeEach(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-drive-'));
  nock.cleanAll();
});

afterEach(async () => {
  await fs.rm(tmpDir, { recursive: true, force: true });
  nock.cleanAll();
});

function fakeAuthClient() {
  const c = new google.auth.OAuth2('cid', 'csecret', 'http://localhost');
  c.setCredentials({ access_token: 'fake', expiry_date: Date.now() + 3_600_000 });
  return c;
}

describe('downloadDriveFile', () => {
  it('downloads a Drive file to disk', async () => {
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file123')
      .query({ alt: 'media' })
      .reply(200, 'hello-bytes');

    const dest = path.join(tmpDir, 'out.bin');
    await downloadDriveFile(fakeAuthClient(), 'file123', dest);
    expect(await fs.readFile(dest, 'utf8')).toBe('hello-bytes');
  });
});

describe('downloadChatAttachment', () => {
  it('downloads a Chat-uploaded attachment via media.download', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/media/spaces/abc/messages/m1/attachments/foo')
      .query({ alt: 'media' })
      .reply(200, 'attachment-bytes');

    const dest = path.join(tmpDir, 'out.bin');
    await downloadChatAttachment(
      fakeAuthClient(),
      'spaces/abc/messages/m1/attachments/foo',
      dest
    );
    expect(await fs.readFile(dest, 'utf8')).toBe('attachment-bytes');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- drive-client`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement drive-client.ts**

Create `scripts/lib/drive-client.ts`:

```ts
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import { withBackoff } from './chat-client.js';

async function streamToFile(stream: NodeJS.ReadableStream, dest: string): Promise<void> {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await new Promise<void>((resolve, reject) => {
    const out = fs.createWriteStream(dest);
    stream.on('error', reject);
    out.on('error', reject);
    out.on('finish', resolve);
    stream.pipe(out);
  });
}

export async function downloadDriveFile(
  auth: OAuth2Client,
  fileId: string,
  dest: string
): Promise<void> {
  const drive = google.drive({ version: 'v3', auth });
  await withBackoff(async () => {
    const res = await drive.files.get(
      { fileId, alt: 'media' },
      { responseType: 'stream' }
    );
    await streamToFile(res.data, dest);
  });
}

export async function downloadChatAttachment(
  auth: OAuth2Client,
  resourceName: string,
  dest: string
): Promise<void> {
  const chat = google.chat({ version: 'v1', auth });
  await withBackoff(async () => {
    const res = await chat.media.download(
      { resourceName },
      { responseType: 'stream' }
    );
    await streamToFile(res.data, dest);
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test -- drive-client`
Expected: PASS — both tests green.

- [ ] **Step 5: Commit**

```bash
git add scripts/lib/drive-client.ts tests/unit/drive-client.test.ts
git commit -m "feat: add Drive and Chat media download helpers"
```

---

## Task 10: lib/markdown-renderer.ts

Pure function: `messages[]` + `members[]` → conversation Markdown. Tested with fixtures.

**Files:**
- Create: `scripts/lib/markdown-renderer.ts`
- Create: `tests/unit/markdown-renderer.test.ts`
- Create: `tests/fixtures/messages.json`
- Create: `tests/fixtures/members.json`

- [ ] **Step 1: Create test fixtures**

Create `tests/fixtures/members.json`:

```json
[
  {
    "name": "spaces/abc/members/users.alice",
    "member": { "name": "users/alice", "displayName": "Alice", "type": "HUMAN" },
    "role": "ROLE_MEMBER"
  },
  {
    "name": "spaces/abc/members/users.bob",
    "member": { "name": "users/bob", "displayName": "Bob", "type": "HUMAN" }
  },
  {
    "name": "spaces/abc/members/apps.bot",
    "member": { "name": "users/bot", "displayName": "Helper Bot", "type": "BOT" }
  }
]
```

Create `tests/fixtures/messages.json`:

```json
[
  {
    "name": "spaces/abc/messages/m1",
    "sender": { "name": "users/alice", "type": "HUMAN" },
    "createTime": "2026-04-20T09:00:00Z",
    "text": "Hello team",
    "thread": { "name": "spaces/abc/threads/t1" }
  },
  {
    "name": "spaces/abc/messages/m2",
    "sender": { "name": "users/bob", "type": "HUMAN" },
    "createTime": "2026-04-20T09:05:00Z",
    "text": "Hi @Alice, see attached",
    "annotations": [
      {
        "type": "USER_MENTION",
        "startIndex": 3,
        "length": 6,
        "userMention": { "user": { "name": "users/alice", "displayName": "Alice" }, "type": "MENTION" }
      }
    ],
    "thread": { "name": "spaces/abc/threads/t1" },
    "attachment": [
      { "contentName": "report.pdf", "driveDataRef": { "driveFileId": "file123" } }
    ],
    "emojiReactionSummaries": [
      { "emoji": { "unicode": "👍" }, "reactionCount": 2 }
    ]
  },
  {
    "name": "spaces/abc/messages/m3",
    "sender": { "name": "users/alice", "type": "HUMAN" },
    "createTime": "2026-04-20T09:10:00Z",
    "thread": { "name": "spaces/abc/threads/t2" },
    "deletionMetadata": { "deletionType": "CREATOR" }
  },
  {
    "name": "spaces/abc/messages/m4",
    "sender": { "name": "users/bot", "type": "BOT" },
    "createTime": "2026-04-20T09:15:00Z",
    "text": "Build succeeded",
    "thread": { "name": "spaces/abc/threads/t3" }
  }
]
```

- [ ] **Step 2: Write the failing test**

Create `tests/unit/markdown-renderer.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderConversation } from '../../scripts/lib/markdown-renderer.js';
import type { ChatMessage, ChatMember, ChatSpace } from '../../scripts/lib/types.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixtures = path.join(here, '..', 'fixtures');

const messages = JSON.parse(
  fs.readFileSync(path.join(fixtures, 'messages.json'), 'utf8')
) as ChatMessage[];
const members = JSON.parse(
  fs.readFileSync(path.join(fixtures, 'members.json'), 'utf8')
) as ChatMember[];
const space: ChatSpace = { name: 'spaces/abc', displayName: 'Test Room' };

describe('renderConversation', () => {
  const md = renderConversation(messages, members, space, {
    attachmentLinks: new Map([['spaces/abc/messages/m2:0', 'attachments/m2-report.pdf']]),
  });

  it('includes a title with the space displayName', () => {
    expect(md).toMatch(/^# Test Room$/m);
  });

  it('shows author display names instead of user resource ids', () => {
    expect(md).toContain('Alice');
    expect(md).toContain('Bob');
    expect(md).not.toContain('users/alice');
  });

  it('includes timestamps', () => {
    expect(md).toContain('2026-04-20');
  });

  it('renders @mentions using displayName', () => {
    expect(md).toContain('@Alice');
  });

  it('renders attachments with relative links', () => {
    expect(md).toContain('[📎 report.pdf](attachments/m2-report.pdf)');
  });

  it('renders reactions inline', () => {
    expect(md).toMatch(/👍\s*2/);
  });

  it('marks deleted messages with a placeholder', () => {
    expect(md).toContain('_[deleted message]_');
  });

  it('marks bot messages with [App] prefix', () => {
    expect(md).toMatch(/\[App\] Helper Bot/);
  });

  it('groups messages by thread', () => {
    const t1Index = md.indexOf('Hello team');
    const t1ReplyIndex = md.indexOf('see attached');
    const t2Index = md.indexOf('[deleted message]');
    expect(t1Index).toBeLessThan(t1ReplyIndex);
    expect(t1ReplyIndex).toBeLessThan(t2Index);
  });
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npm test -- markdown-renderer`
Expected: FAIL — module not found.

- [ ] **Step 4: Implement markdown-renderer.ts**

Create `scripts/lib/markdown-renderer.ts`:

```ts
import type { ChatMessage, ChatMember, ChatSpace } from './types.js';

export interface RenderOptions {
  // Map "messageName:attachmentIndex" → relative path stored on disk.
  attachmentLinks?: Map<string, string>;
}

interface MemberLookup {
  byUserName: Map<string, { displayName: string; type: string }>;
}

function buildMemberLookup(members: ChatMember[]): MemberLookup {
  const byUserName = new Map<string, { displayName: string; type: string }>();
  for (const m of members) {
    const user = m.member;
    if (!user?.name) continue;
    byUserName.set(user.name, {
      displayName: user.displayName ?? user.name,
      type: user.type ?? 'HUMAN',
    });
  }
  return { byUserName };
}

function senderLabel(message: ChatMessage, lookup: MemberLookup): string {
  const userName = message.sender?.name;
  const fromMessage = message.sender?.displayName;
  const fromLookup = userName ? lookup.byUserName.get(userName) : undefined;
  const display = fromLookup?.displayName ?? fromMessage ?? userName ?? 'Unknown';
  const type = fromLookup?.type ?? message.sender?.type;
  return type === 'BOT' ? `[App] ${display}` : display;
}

function applyMentions(text: string, message: ChatMessage, lookup: MemberLookup): string {
  if (!message.annotations || message.annotations.length === 0) return text;
  const mentions = message.annotations
    .filter((a) => a.type === 'USER_MENTION' && typeof a.startIndex === 'number' && typeof a.length === 'number')
    .sort((a, b) => (b.startIndex ?? 0) - (a.startIndex ?? 0)); // replace from end

  let out = text;
  for (const ann of mentions) {
    const start = ann.startIndex ?? 0;
    const len = ann.length ?? 0;
    const userName = ann.userMention?.user?.name;
    const fromLookup = userName ? lookup.byUserName.get(userName) : undefined;
    const display = fromLookup?.displayName ?? ann.userMention?.user?.displayName ?? userName ?? 'unknown';
    out = out.slice(0, start) + `@${display}` + out.slice(start + len);
  }
  return out;
}

function renderReactions(message: ChatMessage): string {
  const summaries = message.emojiReactionSummaries ?? [];
  if (summaries.length === 0) return '';
  const parts = summaries.map((s) => {
    const e = s.emoji?.unicode ?? ':custom:';
    const n = s.reactionCount ?? 0;
    return `${e} ${n}`;
  });
  return ` _${parts.join('  ')}_`;
}

function renderAttachments(
  message: ChatMessage,
  links: Map<string, string> | undefined
): string {
  const atts = message.attachment ?? [];
  if (atts.length === 0) return '';
  const lines: string[] = [];
  atts.forEach((a, i) => {
    const name = a.contentName ?? a.name ?? `attachment-${i}`;
    const linkKey = `${message.name}:${i}`;
    const link = links?.get(linkKey);
    if (link) lines.push(`  - [📎 ${name}](${link})`);
    else if (a.downloadUri) lines.push(`  - [📎 ${name}](${a.downloadUri})`);
    else lines.push(`  - 📎 ${name} _(not downloaded)_`);
  });
  return '\n' + lines.join('\n');
}

function formatTimestamp(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').replace(/\.\d{3}Z$/, ' UTC');
}

export function renderConversation(
  messages: ChatMessage[],
  members: ChatMember[],
  space: ChatSpace,
  options: RenderOptions = {}
): string {
  const lookup = buildMemberLookup(members);
  const title = space.displayName ?? space.name;
  const lines: string[] = [`# ${title}`, ''];
  if (space.name) lines.push(`_Space:_ \`${space.name}\``);
  if (space.createTime) lines.push(`_Created:_ ${formatTimestamp(space.createTime)}`);
  lines.push('', '---', '');

  const sorted = [...messages].sort((a, b) => {
    const at = Date.parse(a.createTime ?? '');
    const bt = Date.parse(b.createTime ?? '');
    return at - bt;
  });

  let lastThread: string | undefined;
  for (const msg of sorted) {
    const thread = msg.thread?.name;
    if (lastThread && thread !== lastThread) lines.push('---', '');
    lastThread = thread;

    const author = senderLabel(msg, lookup);
    const ts = formatTimestamp(msg.createTime);
    lines.push(`**${author}** · ${ts}`);

    if (msg.deletionMetadata) {
      lines.push('', '_[deleted message]_');
    } else {
      const rawText = msg.formattedText ?? msg.text ?? '';
      const withMentions = applyMentions(rawText, msg, lookup);
      lines.push('', withMentions || '_(no text)_');
    }

    const reactions = renderReactions(msg);
    if (reactions) lines.push(reactions.trim());

    const attachmentBlock = renderAttachments(msg, options.attachmentLinks);
    if (attachmentBlock) lines.push(attachmentBlock.trimStart());

    lines.push('');
  }

  return lines.join('\n');
}
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `npm test -- markdown-renderer`
Expected: PASS — all tests green.

- [ ] **Step 6: Commit**

```bash
git add scripts/lib/markdown-renderer.ts tests/unit/markdown-renderer.test.ts tests/fixtures/messages.json tests/fixtures/members.json
git commit -m "feat: add Markdown conversation renderer"
```

---

## Task 11: scripts/export.ts (Orchestration + Integration Test)

Compose all pieces. Argv parsing, output directory management, message fetch, attachment download, JSON + Markdown emission. Integration test uses `nock` to drive the full pipeline.

**Files:**
- Create: `scripts/export.ts`
- Create: `tests/integration/export.test.ts`

- [ ] **Step 1: Write the failing integration test**

Create `tests/integration/export.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import nock from 'nock';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runExport } from '../../scripts/export.js';
import { google } from 'googleapis';

let tmpOut: string;
let tmpConfig: string;

beforeEach(async () => {
  tmpOut = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-out-'));
  tmpConfig = await fs.mkdtemp(path.join(os.tmpdir(), 'gchat-cfg-'));
  nock.cleanAll();
});

afterEach(async () => {
  await fs.rm(tmpOut, { recursive: true, force: true });
  await fs.rm(tmpConfig, { recursive: true, force: true });
  nock.cleanAll();
});

function fakeAuthClient() {
  const c = new google.auth.OAuth2('cid', 'csecret', 'http://localhost');
  c.setCredentials({ access_token: 'fake', expiry_date: Date.now() + 3_600_000 });
  return c;
}

describe('runExport', () => {
  it('writes space.json, members.json, messages.json, conversation.md, and attachments', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'Test Room', createTime: '2026-01-01T00:00:00Z' });

    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, {
        memberships: [
          { name: 'spaces/abc/members/u1', member: { name: 'users/alice', displayName: 'Alice', type: 'HUMAN' } },
        ],
      });

    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [
          {
            name: 'spaces/abc/messages/m1',
            sender: { name: 'users/alice', type: 'HUMAN' },
            createTime: '2026-04-20T09:00:00Z',
            text: 'hello',
            thread: { name: 'spaces/abc/threads/t1' },
            attachment: [
              {
                contentName: 'report.pdf',
                driveDataRef: { driveFileId: 'file123' },
              },
            ],
          },
        ],
      });

    nock('https://www.googleapis.com')
      .get('/drive/v3/files/file123')
      .query({ alt: 'media' })
      .reply(200, 'PDF-CONTENT');

    const summary = await runExport({
      spaceInput: 'https://chat.google.com/room/abc',
      outputRoot: tmpOut,
      authClient: fakeAuthClient(),
    });

    expect(summary.spaceId).toBe('spaces/abc');
    expect(summary.messageCount).toBe(1);
    expect(summary.attachmentCount).toBe(1);
    expect(summary.attachmentErrors).toBe(0);

    const dirEntries = await fs.readdir(tmpOut);
    expect(dirEntries).toHaveLength(1);
    const exportDir = path.join(tmpOut, dirEntries[0]!);

    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'space.json'), 'utf8')).displayName)
      .toBe('Test Room');
    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'members.json'), 'utf8')))
      .toHaveLength(1);
    expect(JSON.parse(await fs.readFile(path.join(exportDir, 'messages.json'), 'utf8')))
      .toHaveLength(1);

    const md = await fs.readFile(path.join(exportDir, 'conversation.md'), 'utf8');
    expect(md).toContain('Test Room');
    expect(md).toContain('hello');
    expect(md).toContain('Alice');

    const attDir = path.join(exportDir, 'attachments');
    const attFiles = await fs.readdir(attDir);
    expect(attFiles).toHaveLength(1);
    expect(attFiles[0]).toContain('report.pdf');
    expect(await fs.readFile(path.join(attDir, attFiles[0]!), 'utf8')).toBe('PDF-CONTENT');
  });

  it('continues when an attachment download fails and records the error', async () => {
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc')
      .reply(200, { name: 'spaces/abc', displayName: 'Test Room' });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/members')
      .query(true)
      .reply(200, { memberships: [] });
    nock('https://chat.googleapis.com')
      .get('/v1/spaces/abc/messages')
      .query(true)
      .reply(200, {
        messages: [
          {
            name: 'spaces/abc/messages/m1',
            createTime: '2026-04-20T09:00:00Z',
            attachment: [{ contentName: 'forbidden.pdf', driveDataRef: { driveFileId: 'fileX' } }],
          },
        ],
      });
    nock('https://www.googleapis.com')
      .get('/drive/v3/files/fileX')
      .query({ alt: 'media' })
      .reply(403, { error: { message: 'forbidden' } });

    const summary = await runExport({
      spaceInput: 'spaces/abc',
      outputRoot: tmpOut,
      authClient: fakeAuthClient(),
    });

    expect(summary.attachmentErrors).toBe(1);
    expect(summary.attachmentCount).toBe(0);

    const dirEntries = await fs.readdir(tmpOut);
    const exportDir = path.join(tmpOut, dirEntries[0]!);
    const messages = JSON.parse(await fs.readFile(path.join(exportDir, 'messages.json'), 'utf8'));
    expect(messages[0].attachment_download_errors).toBeDefined();
    expect(messages[0].attachment_download_errors[0].index).toBe(0);
  });

  it('renames existing output dir to .bak.<timestamp>', async () => {
    nock('https://chat.googleapis.com').get('/v1/spaces/abc').reply(200, { name: 'spaces/abc', displayName: 'Room' });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/members').query(true).reply(200, { memberships: [] });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/messages').query(true).reply(200, { messages: [] });

    // First run
    await runExport({ spaceInput: 'spaces/abc', outputRoot: tmpOut, authClient: fakeAuthClient() });

    nock('https://chat.googleapis.com').get('/v1/spaces/abc').reply(200, { name: 'spaces/abc', displayName: 'Room' });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/members').query(true).reply(200, { memberships: [] });
    nock('https://chat.googleapis.com').get('/v1/spaces/abc/messages').query(true).reply(200, { messages: [] });

    // Second run
    await runExport({ spaceInput: 'spaces/abc', outputRoot: tmpOut, authClient: fakeAuthClient() });

    const entries = await fs.readdir(tmpOut);
    expect(entries.length).toBe(2);
    const bakCount = entries.filter((e) => e.includes('.bak.')).length;
    expect(bakCount).toBe(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- export`
Expected: FAIL — module not found / `runExport` not exported.

- [ ] **Step 3: Implement scripts/export.ts**

Create `scripts/export.ts`:

```ts
import fs from 'node:fs/promises';
import path from 'node:path';
import type { OAuth2Client } from 'google-auth-library';
import { createOAuth2Client } from './lib/auth.js';
import { parseSpaceId } from './lib/space-resolver.js';
import { getSpace, listAllMembers, listAllMessages } from './lib/chat-client.js';
import { downloadDriveFile, downloadChatAttachment } from './lib/drive-client.js';
import { renderConversation } from './lib/markdown-renderer.js';
import { sanitizeFilename, truncateForWindowsPath } from './lib/paths.js';
import type { ChatMessage, ExportSummary } from './lib/types.js';

const MAX_DIR_NAME = 100;

function spaceIdFromCanonical(canonical: string): string {
  return canonical.startsWith('spaces/') ? canonical.slice('spaces/'.length) : canonical;
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function prepareOutputDir(outputRoot: string, spaceCanonical: string, displayName: string | undefined): Promise<string> {
  const idPart = spaceIdFromCanonical(spaceCanonical);
  const namePart = displayName ? `-${sanitizeFilename(displayName)}` : '';
  const dirName = truncateForWindowsPath(`${idPart}${namePart}`, MAX_DIR_NAME);
  const target = path.join(outputRoot, dirName);

  if (await pathExists(target)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = `${target}.bak.${stamp}`;
    await fs.rename(target, backup);
    console.error(`[info] existing output renamed to ${backup}`);
  }
  await fs.mkdir(target, { recursive: true });
  return target;
}

export interface RunExportOptions {
  spaceInput: string;
  outputRoot: string;
  authClient?: OAuth2Client;
}

export async function runExport(opts: RunExportOptions): Promise<ExportSummary> {
  const auth = opts.authClient ?? (await createOAuth2Client());
  const spaceCanonical = parseSpaceId(opts.spaceInput);

  console.error(`[info] fetching space metadata: ${spaceCanonical}`);
  const space = await getSpace(auth, spaceCanonical);

  const exportDir = await prepareOutputDir(opts.outputRoot, spaceCanonical, space.displayName);
  await fs.writeFile(path.join(exportDir, 'space.json'), JSON.stringify(space, null, 2));

  console.error('[info] fetching members...');
  const members = await listAllMembers(auth, spaceCanonical);
  await fs.writeFile(path.join(exportDir, 'members.json'), JSON.stringify(members, null, 2));
  console.error(`[info] ${members.length} members`);

  console.error('[info] fetching messages...');
  const allMessages: ChatMessage[] = [];
  for await (const page of listAllMessages(auth, spaceCanonical)) {
    allMessages.push(...page);
    process.stderr.write(`\r[info] ${allMessages.length} messages fetched...`);
  }
  process.stderr.write('\n');
  await fs.writeFile(path.join(exportDir, 'messages.json'), JSON.stringify(allMessages, null, 2));

  console.error('[info] downloading attachments...');
  const attachmentsDir = path.join(exportDir, 'attachments');
  let attachmentCount = 0;
  let attachmentErrors = 0;
  const attachmentLinks = new Map<string, string>();

  for (const msg of allMessages) {
    const atts = msg.attachment ?? [];
    if (atts.length === 0) continue;
    await fs.mkdir(attachmentsDir, { recursive: true });

    for (let i = 0; i < atts.length; i += 1) {
      const att = atts[i]!;
      const fileName = sanitizeFilename(att.contentName ?? `attachment-${i}`);
      const messageIdShort = (msg.name?.split('/').pop() ?? 'msg');
      const dest = path.join(attachmentsDir, `${messageIdShort}-${fileName}`);
      try {
        if (att.driveDataRef?.driveFileId) {
          await downloadDriveFile(auth, att.driveDataRef.driveFileId, dest);
        } else if (att.attachmentDataRef?.resourceName) {
          await downloadChatAttachment(auth, att.attachmentDataRef.resourceName, dest);
        } else {
          // External link or unknown shape — skip.
          continue;
        }
        attachmentCount += 1;
        attachmentLinks.set(`${msg.name}:${i}`, `attachments/${path.basename(dest)}`);
      } catch (err: unknown) {
        attachmentErrors += 1;
        const reason = err instanceof Error ? err.message : String(err);
        msg.attachment_download_errors = msg.attachment_download_errors ?? [];
        msg.attachment_download_errors.push({ index: i, reason });
        console.error(`[warn] attachment failed (msg=${msg.name} idx=${i}): ${reason}`);
      }
    }
  }

  if (attachmentErrors > 0) {
    await fs.writeFile(path.join(exportDir, 'messages.json'), JSON.stringify(allMessages, null, 2));
  }

  console.error('[info] rendering Markdown...');
  const md = renderConversation(allMessages, members, space, { attachmentLinks });
  await fs.writeFile(path.join(exportDir, 'conversation.md'), md);

  return {
    spaceId: spaceCanonical,
    spaceName: space.displayName,
    outputDir: exportDir,
    messageCount: allMessages.length,
    attachmentCount,
    attachmentErrors,
  };
}

function parseArgs(argv: string[]): { spaceInput: string; outputRoot: string } {
  const args = argv.slice(2);
  if (args.length === 0) {
    throw new Error('Usage: gchat-export <room-url-or-spaceId> [--out <path>]');
  }
  let spaceInput: string | undefined;
  let outputRoot = path.resolve('google-chat-export');
  for (let i = 0; i < args.length; i += 1) {
    const a = args[i]!;
    if (a === '--out') {
      const v = args[i + 1];
      if (!v) throw new Error('--out requires a path');
      outputRoot = path.resolve(v);
      i += 1;
    } else if (!spaceInput) {
      spaceInput = a;
    } else {
      throw new Error(`Unexpected argument: ${a}`);
    }
  }
  if (!spaceInput) throw new Error('Missing room URL or spaceId');
  return { spaceInput, outputRoot };
}

async function main() {
  const { spaceInput, outputRoot } = parseArgs(process.argv);
  await fs.mkdir(outputRoot, { recursive: true });
  const summary = await runExport({ spaceInput, outputRoot });
  console.log('');
  console.log(`✅ Export complete`);
  console.log(`   space:        ${summary.spaceId}${summary.spaceName ? ' (' + summary.spaceName + ')' : ''}`);
  console.log(`   messages:     ${summary.messageCount}`);
  console.log(`   attachments:  ${summary.attachmentCount}${summary.attachmentErrors ? ' (' + summary.attachmentErrors + ' failed)' : ''}`);
  console.log(`   output:       ${summary.outputDir}`);
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  main().catch((err) => {
    console.error('Export failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npm test`
Expected: PASS — all unit + integration tests green.

- [ ] **Step 5: Verify typecheck on the whole codebase**

Run: `npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add scripts/export.ts tests/integration/export.test.ts
git commit -m "feat: add export orchestration with attachment downloads"
```

---

## Task 12: Slash Commands

Thin Markdown wrappers Claude reads. Each just shells out to the corresponding script.

**Files:**
- Create: `commands/gchat-auth.md`
- Create: `commands/gchat-export.md`
- Create: `commands/gchat-status.md`

- [ ] **Step 1: Create commands/gchat-auth.md**

```markdown
---
description: One-time OAuth setup for Google Chat Exporter
---

Run the auth script. Report the result and the token file location to the user.

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/auth.ts`
```

- [ ] **Step 2: Create commands/gchat-export.md**

```markdown
---
description: Export a Google Chat room to JSON + Markdown with attachments
argument-hint: <room-url-or-spaceId> [--out <path>]
---

Run the export script with the user's arguments. Report the output directory and counts back to the user.

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/export.ts $ARGUMENTS`
```

- [ ] **Step 3: Create commands/gchat-status.md**

```markdown
---
description: Show OAuth token status (existence, expiry, scopes)
---

Run the status script and report what it prints.

!`cd ${CLAUDE_PLUGIN_ROOT} && npx tsx scripts/status.ts`
```

- [ ] **Step 4: Commit**

```bash
git add commands/gchat-auth.md commands/gchat-export.md commands/gchat-status.md
git commit -m "feat: add slash commands for auth/export/status"
```

---

## Task 13: README

End-user setup + usage.

**Files:**
- Create: `README.md`

- [ ] **Step 1: Create README.md**

```markdown
# Google Chat Exporter

Claude Code plugin that exports a Google Chat room (messages, threads, reactions, members, attachments) to a local directory as JSON + Markdown.

## Setup (one-time)

1. **Install dependencies** (from the plugin directory):
   ```bash
   npm install
   ```

2. **Create OAuth credentials** in Google Cloud Console:
   - Open `APIs & Services → Credentials`
   - `Create Credentials → OAuth client ID`
   - Application type: **Desktop app**
   - Download the JSON file

3. **Place the credentials** at the expected path:
   - macOS / Linux: `~/.config/gchat-exporter/client_secret.json`
   - Windows: `%APPDATA%\gchat-exporter\client_secret.json`

4. **Enable required APIs** in the same GCP project:
   - Google Chat API
   - Google Drive API

5. **Run authentication once**:
   ```
   /gchat-auth
   ```
   This opens a browser, asks you to grant the readonly scopes, and stores a refresh token next to `client_secret.json`.

## Usage

```
/gchat-export https://chat.google.com/room/AAQAGxSn-Ys
/gchat-export <spaceId>
/gchat-export <URL> --out /path/to/output
/gchat-status
```

## Output layout

```
google-chat-export/
└── <spaceId>-<room-name>/
    ├── space.json          # space metadata
    ├── members.json        # members
    ├── messages.json       # raw message metadata (lossless)
    ├── conversation.md     # human-readable rendering
    └── attachments/
        ├── <messageId>-<filename>
        └── ...
```

Re-running on the same room renames the existing directory to `<dir>.bak.<timestamp>` first, so previous exports are never overwritten.

## OAuth scopes used

- `chat.spaces.readonly`
- `chat.messages.readonly`
- `chat.memberships.readonly`
- `drive.readonly`
```

- [ ] **Step 2: Final smoke test (manual, real room)**

Run against a small real room you're a member of:
```
/gchat-export https://chat.google.com/room/<some-id>
```

Verify:
- `messages.json`, `members.json`, `space.json`, `conversation.md` exist
- `attachments/` populated for messages with attachments
- `conversation.md` is readable: names show as displayNames, timestamps present, threads grouped, reactions inline

- [ ] **Step 3: Commit**

```bash
git add README.md
git commit -m "docs: add README with setup and usage"
```

---

## Done Criteria

- All unit + integration tests pass: `npm test`
- Typecheck passes: `npm run typecheck`
- Slash commands work end-to-end against a real Chat room:
  - `/gchat-auth` produces a valid token file
  - `/gchat-status` reports a healthy state
  - `/gchat-export <URL>` produces the documented output structure
- Re-running `/gchat-export` on an existing space renames the prior export to `.bak.<timestamp>`
