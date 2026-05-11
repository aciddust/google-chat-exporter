import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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

function gaxiosLikeError(message: string, status: number): Error {
  // gaxios sets `status` on its errors (with `response.status` as a fallback);
  // older releases used `code`. Mirror the modern shape.
  const err = new Error(message) as Error & { status?: number; response?: { status?: number } };
  err.status = status;
  err.response = { status };
  return err;
}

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
      if (calls < 3) throw gaxiosLikeError('rate limited', 429);
      return 'recovered';
    }, { initialDelayMs: 1, maxAttempts: 5 });
    expect(result).toBe('recovered');
    expect(calls).toBe(3);
  });

  it('does not retry on 4xx other than 429', async () => {
    let calls = 0;
    await expect(withBackoff(async () => {
      calls += 1;
      throw gaxiosLikeError('forbidden', 403);
    }, { initialDelayMs: 1, maxAttempts: 5 })).rejects.toThrow(/forbidden/);
    expect(calls).toBe(1);
  });

  it('throws after maxAttempts', async () => {
    let calls = 0;
    await expect(withBackoff(async () => {
      calls += 1;
      throw gaxiosLikeError('server error', 503);
    }, { initialDelayMs: 1, maxAttempts: 3 })).rejects.toThrow(/server error/);
    expect(calls).toBe(3);
  });

  it('retries real googleapis-shaped errors when getSpace hits 503 then 200', async () => {
    nock(CHAT_BASE).get('/v1/spaces/abc').reply(503, { error: { message: 'transient' } });
    nock(CHAT_BASE).get('/v1/spaces/abc').reply(200, { name: 'spaces/abc', displayName: 'OK' });

    const space = await getSpace(fakeAuthClient(), 'spaces/abc', { initialDelayMs: 1, maxAttempts: 3 });
    expect(space.displayName).toBe('OK');
  });
});
