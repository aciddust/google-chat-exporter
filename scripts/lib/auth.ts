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
] as const;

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
  clientSecretFile?: string;
}

export async function createOAuth2Client(
  opts: CreateClientOptions = {}
): Promise<OAuth2Client> {
  const secret = await loadClientSecret(opts.clientSecretFile ?? CLIENT_SECRET_FILE);
  const redirectUri = opts.redirectUri ?? secret.redirect_uris[0] ?? 'http://localhost';
  const client = new google.auth.OAuth2(secret.client_id, secret.client_secret, redirectUri);

  const tokenFile = opts.tokenFile ?? TOKEN_FILE;
  let latestToken: StoredToken = (await loadToken(tokenFile)) ?? {};
  if (Object.keys(latestToken).length > 0) client.setCredentials(latestToken);

  // refresh_token is only delivered on initial auth, so we must merge each
  // refresh into the latest persisted state — not the snapshot from startup.
  // Skip nullish fields so a refresh response without refresh_token does not
  // wipe the previously stored one.
  client.on('tokens', (tokens) => {
    const sanitized: StoredToken = {};
    if (tokens.access_token != null) sanitized.access_token = tokens.access_token;
    if (tokens.refresh_token != null) sanitized.refresh_token = tokens.refresh_token;
    if (tokens.expiry_date != null) sanitized.expiry_date = tokens.expiry_date;
    if (tokens.scope != null) sanitized.scope = tokens.scope;
    if (tokens.token_type != null) sanitized.token_type = tokens.token_type;
    latestToken = { ...latestToken, ...sanitized };
    saveToken(tokenFile, latestToken).catch((err) => {
      console.error('[warn] failed to persist refreshed token:', err);
    });
  });

  return client;
}
