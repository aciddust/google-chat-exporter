import { google } from 'googleapis';
import type { OAuth2Client } from 'google-auth-library';
import type { ChatMessage, ChatMember, ChatSpace } from './types.js';

const PAGE_SIZE = 100;

export interface BackoffOptions {
  initialDelayMs?: number;
  maxAttempts?: number;
}

export function httpStatusFromError(err: unknown): number | undefined {
  // gaxios (the googleapis transport) exposes the HTTP status as `status` on
  // the error, with `response.status` as a fallback. Older releases used the
  // numeric `code` field. Accept any of these shapes.
  const e = err as { status?: unknown; code?: unknown; response?: { status?: unknown } };
  for (const candidate of [e.status, e.response?.status, e.code]) {
    if (typeof candidate === 'number') return candidate;
    if (typeof candidate === 'string') {
      const n = Number.parseInt(candidate, 10);
      if (Number.isFinite(n)) return n;
    }
  }
  return undefined;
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
      const status = httpStatusFromError(err);
      const retriable = status === 429 || (typeof status === 'number' && status >= 500 && status < 600);
      if (!retriable || attempt >= max) throw err;
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

function chatService(auth: OAuth2Client) {
  return google.chat({ version: 'v1', auth });
}

export async function getSpace(
  auth: OAuth2Client,
  spaceName: string,
  backoff: BackoffOptions = {},
): Promise<ChatSpace> {
  const chat = chatService(auth);
  const res = await withBackoff(() => chat.spaces.get({ name: spaceName }), backoff);
  return res.data as ChatSpace;
}

export async function listAllMembers(
  auth: OAuth2Client,
  spaceName: string,
  backoff: BackoffOptions = {},
): Promise<ChatMember[]> {
  const chat = chatService(auth);
  const out: ChatMember[] = [];
  let pageToken: string | undefined;
  do {
    const res = await withBackoff(
      () =>
        chat.spaces.members.list({
          parent: spaceName,
          pageSize: PAGE_SIZE,
          pageToken,
        }),
      backoff,
    );
    for (const m of res.data.memberships ?? []) out.push(m as ChatMember);
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}

export async function* listAllMessages(
  auth: OAuth2Client,
  spaceName: string,
  backoff: BackoffOptions = {},
): AsyncGenerator<ChatMessage[], void, void> {
  const chat = chatService(auth);
  let pageToken: string | undefined;
  do {
    const res = await withBackoff(
      () =>
        chat.spaces.messages.list({
          parent: spaceName,
          pageSize: PAGE_SIZE,
          orderBy: 'createTime asc',
          pageToken,
        }),
      backoff,
    );
    yield (res.data.messages ?? []) as ChatMessage[];
    pageToken = res.data.nextPageToken ?? undefined;
  } while (pageToken);
}
