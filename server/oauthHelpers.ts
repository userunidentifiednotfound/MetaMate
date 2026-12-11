import crypto from 'node:crypto';
import type { Phase3IntegrationId } from './integrationsEngine.ts';

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export const STATE_COOKIE_NAME = 'metamate_oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'metamate_oauth_session';

export interface PendingOAuthStateEntry {
  provider: Phase3IntegrationId;
  redirectUri: string;
  codeVerifier?: string;
  nonceHash: string;
  expiresAt: number;
}

interface OAuthSessionRecord {
  sessionId: string;
  connectedProviders: Record<string, string>;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __metamateOAuthPendingStates?: Map<string, PendingOAuthStateEntry>;
  __metamateOAuthSessions?: Map<string, OAuthSessionRecord>;
  __metamateEphemeralEncKey?: Buffer;
};

const pendingStates = (globalStore.__metamateOAuthPendingStates ??= new Map());
const sessions = (globalStore.__metamateOAuthSessions ??= new Map());

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  try {
    return new URL(getAppUrl()).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  if (originHeader === getExpectedOrigin()) return true;
  // Allow localhost:3000 in local non-Cloud-Run dev environments when APP_URL is unset/localhost
  const appUrl = getAppUrl();
  if (appUrl.startsWith('http://localhost:') && originHeader === appUrl) return true;
  return false;
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function generatePkceChallenge(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function createOAuthState(meta: {
  provider: Phase3IntegrationId;
  redirectUri: string;
  codeVerifier?: string;
}): { state: string; nonce: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }

  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    provider: meta.provider,
    redirectUri: meta.redirectUri,
    codeVerifier: meta.codeVerifier,
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): { ok: true; entry: PendingOAuthStateEntry } | { ok: false; reason: string } {
  if (!incomingState) {
    return { ok: false, reason: 'Missing OAuth state parameter.' };
  }
  const entry = pendingStates.get(incomingState);
  if (!entry) {
    return { ok: false, reason: 'OAuth state is invalid or expired.' };
  }
  pendingStates.delete(incomingState); // Single-use CSRF defense

  if (entry.expiresAt <= Date.now()) {
    return { ok: false, reason: 'OAuth session expired. Please try connecting again.' };
  }
  if (!cookieNonce) {
    return {
      ok: false,
      reason:
        'Browser verification cookie missing. Ensure third-party cookies are enabled for this preview origin and retry.',
    };
  }

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return { ok: false, reason: 'OAuth browser-binding verification failed.' };
  }

  return { ok: true, entry };
}

export function saveOAuthSessionProvider(
  sessionId: string | undefined,
  provider: Phase3IntegrationId,
  accountLabel: string
): string {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }

  const resolvedId =
    sessionId && sessions.has(sessionId) ? sessionId : crypto.randomBytes(32).toString('hex');
  const existing = sessions.get(resolvedId);
  const nextProviders = { ...(existing?.connectedProviders || {}), [provider]: accountLabel };
  sessions.set(resolvedId, {
    sessionId: resolvedId,
    connectedProviders: nextProviders,
    expiresAt: now + SESSION_TTL_MS,
  });
  return resolvedId;
}

export function removeOAuthSessionProvider(
  sessionId: string | undefined,
  provider: Phase3IntegrationId
): void {
  if (!sessionId) return;
  const existing = sessions.get(sessionId);
  if (!existing) return;
  delete existing.connectedProviders[provider];
}

function getTokenEncryptionKey(): Buffer {
  const envSecret = (process.env['METAMATE_TOKEN_ENCRYPTION_KEY'] || '').trim();
  if (envSecret) {
    return crypto.scryptSync(envSecret, 'metamate-phase3-oauth-salt', 32);
  }
  if (!globalStore.__metamateEphemeralEncKey) {
    // Ephemeral process key when METAMATE_TOKEN_ENCRYPTION_KEY is not configured
    globalStore.__metamateEphemeralEncKey = crypto.randomBytes(32);
  }
  return globalStore.__metamateEphemeralEncKey;
}

export function encryptTokenPayload(plaintext: string): string {
  const key = getTokenEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${authTag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function decryptTokenPayload(ciphertext: string): string | null {
  try {
    const parts = ciphertext.split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64url');
    const authTag = Buffer.from(parts[1], 'base64url');
    const data = Buffer.from(parts[2], 'base64url');
    const key = getTokenEncryptionKey();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

export function renderOAuthCallbackHtml(
  success: boolean,
  provider: string,
  errorMessage?: string
): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider }
    : { type: 'OAUTH_AUTH_ERROR', provider, error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusTitle = success ? 'Connection Complete' : 'Connection Failed';
  const statusText = success
    ? 'Authorization succeeded. This window will close automatically.'
    : errorMessage || 'Authentication could not be completed. You may close this window.';

  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>${statusTitle} · MetaMate</title>
    <style>
      body { font-family: Inter, system-ui, sans-serif; background: #fff; color: #0a0a0a; margin: 0; padding: 32px; display: flex; align-items: center; justify-content: center; min-height: 80vh; }
      .card { max-width: 380px; border: 1px solid #e5e5e5; border-radius: 12px; padding: 24px; }
      h1 { font-size: 16px; margin: 0 0 8px; }
      p { font-size: 13px; color: #525252; margin: 0; line-height: 1.5; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${statusTitle}</h1>
      <p>${statusText.replace(/</g, '&lt;')}</p>
    </div>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/dashboard/integrations';
        }
      })();
    </script>
  </body>
</html>`;
}
