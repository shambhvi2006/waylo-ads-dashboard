// One-time local script: sign in with Google and save a refresh token to .env.
//
// How it works (installed-app / "loopback" OAuth flow):
//   1. Start a tiny web server on http://127.0.0.1:<random port>.
//   2. Open Google's sign-in page in your browser, asking for the Ads scope.
//   3. Google redirects back to our tiny server with a one-time `code`.
//   4. We check `state` matches (stops someone else's redirect being accepted),
//      swap the code for tokens, and write the refresh token into .env.
// The token is never printed to the terminal.
//
// Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (a *Desktop* OAuth client) in .env.
// Run: npm run get-refresh-token
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { execFile } from 'node:child_process';
import { ENV_PATH } from '../src/config.js';

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/adwords';

const clientId = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
if (!clientId || !clientSecret) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in .env first.');
  process.exit(1);
}

// Random value we send to Google and expect back unchanged.
const state = crypto.randomBytes(16).toString('hex');
// PKCE: proves the code is redeemed by the same program that asked for it.
const codeVerifier = crypto.randomBytes(32).toString('base64url');
const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');

/** Replace (or add) one KEY=value line in .env, leaving every other line alone. */
function saveToEnv(key: string, value: string): void {
  const text = fs.existsSync(ENV_PATH) ? fs.readFileSync(ENV_PATH, 'utf8') : '';
  const line = `${key}=${value}`;
  const pattern = new RegExp(`^${key}=.*$`, 'm');
  const updated = pattern.test(text) ? text.replace(pattern, line) : `${text.trimEnd()}\n${line}\n`;
  fs.writeFileSync(ENV_PATH, updated, { mode: 0o600 });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname !== '/') {
    res.writeHead(404).end();
    return;
  }

  const finish = (message: string, ok: boolean) => {
    res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/plain' }).end(message);
    console.log(message);
    server.close();
    process.exitCode = ok ? 0 : 1;
  };

  if (url.searchParams.get('state') !== state) return finish('State did not match. Stopped.', false);
  const error = url.searchParams.get('error');
  if (error) return finish(`Google returned an error: ${error}`, false);
  const code = url.searchParams.get('code');
  if (!code) return finish('No code in the redirect. Stopped.', false);

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: codeVerifier,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await response.json()) as { refresh_token?: string; error?: string };

  if (!response.ok) return finish(`Token exchange failed: ${body.error ?? response.status}`, false);
  if (!body.refresh_token) {
    return finish('Google sent no refresh token. Remove the app at myaccount.google.com/permissions and run again.', false);
  }
  saveToEnv('GOOGLE_REFRESH_TOKEN', body.refresh_token);
  finish(`Done. Refresh token saved to ${ENV_PATH}. You can close this tab.`, true);
});

let redirectUri = '';
// Port 0 = let the operating system pick a free port.
server.listen(0, '127.0.0.1', () => {
  const { port } = server.address() as AddressInfo;
  redirectUri = `http://127.0.0.1:${port}`;

  const authUrl = new URL(AUTH_URL);
  authUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    access_type: 'offline', // ask for a refresh token
    prompt: 'consent', // always show consent so Google returns a refresh token
  }).toString();

  console.log('Opening Google sign-in in your browser. If it does not open, visit:');
  console.log(authUrl.toString()); // contains the client ID (public) but no secret
  execFile('open', [authUrl.toString()], () => {});
});
