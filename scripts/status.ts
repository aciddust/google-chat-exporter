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
