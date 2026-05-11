import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  createOAuth2Client,
  loadClientSecret,
  loadToken,
  saveToken,
  CLIENT_SECRET_FILE,
  TOKEN_FILE,
} from '../../scripts/lib/auth.js';
import type { StoredToken } from '../../scripts/lib/types.js';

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

describe('createOAuth2Client', () => {
  async function waitForToken(
    file: string,
    predicate: (t: StoredToken) => boolean,
    timeoutMs = 1000,
  ): Promise<StoredToken> {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      try {
        const t = await loadToken(file);
        if (t && predicate(t)) return t;
      } catch {
        // mid-write race; retry
      }
      await new Promise((r) => setTimeout(r, 10));
    }
    throw new Error(`timed out waiting for token state in ${file}`);
  }

  async function makeClient(tokenFile: string) {
    const csFile = path.join(tmpDir, 'cs.json');
    await fs.writeFile(csFile, JSON.stringify({
      installed: { client_id: 'cid', client_secret: 'csecret', redirect_uris: ['http://localhost'] },
    }));
    return createOAuth2Client({ clientSecretFile: csFile, tokenFile });
  }

  it('preserves refresh_token across multiple tokens events', async () => {
    const tokenFile = path.join(tmpDir, 'token.json');
    const client = await makeClient(tokenFile);

    client.emit('tokens', { refresh_token: 'rt-1', access_token: 'at-1', expiry_date: 100 });
    await waitForToken(tokenFile, (t) => t.access_token === 'at-1' && t.refresh_token === 'rt-1');

    client.emit('tokens', { access_token: 'at-2', expiry_date: 200 });
    const after = await waitForToken(tokenFile, (t) => t.access_token === 'at-2');
    expect(after.refresh_token).toBe('rt-1');
    expect(after.expiry_date).toBe(200);
  });

  it('seeds credentials from existing token file', async () => {
    const tokenFile = path.join(tmpDir, 'token.json');
    await saveToken(tokenFile, { access_token: 'pre', refresh_token: 'rt-pre', expiry_date: 50 });
    const client = await makeClient(tokenFile);
    const creds = client.credentials;
    expect(creds.access_token).toBe('pre');
    expect(creds.refresh_token).toBe('rt-pre');
  });
});
