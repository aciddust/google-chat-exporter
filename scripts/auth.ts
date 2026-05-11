import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { URL } from 'node:url';
import open from 'open';
import { saveToken, SCOPES, TOKEN_FILE, loadClientSecret, CLIENT_SECRET_FILE } from './lib/auth.js';
import { google } from 'googleapis';

async function getAuthorizationCode(authUrl: (redirectUri: string) => string): Promise<{ code: string; redirectUri: string }> {
  return new Promise((resolve, reject) => {
    let redirectUri = '';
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
          res.end('<html><body><h2>Authentication successful.</h2><p>You can close this tab.</p></body></html>', () => {
            server.closeAllConnections();
            server.close();
            resolve({ code, redirectUri });
          });
        }
      } catch (err) {
        reject(err as Error);
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as AddressInfo).port;
      redirectUri = `http://localhost:${port}`;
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
      scope: [...SCOPES],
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
  await saveToken(TOKEN_FILE, tokens as import('./lib/types.js').StoredToken);
  console.log(`✅ Authentication complete. Token saved to ${TOKEN_FILE}.`);
}

main().catch((err) => {
  console.error('Authentication failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
