async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([sha256(left), sha256(right)]);
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

export function readBearerPassword(request) {
  const authorization = request.headers.get('Authorization') || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
}

export async function hashClientIp(request) {
  return sha256(request.headers.get('CF-Connecting-IP') || 'unknown-client');
}

export async function loginLockoutKey(request) {
  return `login:${await hashClientIp(request)}`;
}

export async function selfImproveQuotaKey(request) {
  return `self-improve:${await hashClientIp(request)}`;
}

export async function isLoginPasswordValid(request, env) {
  const expected = typeof env?.JARVIS_LOGIN_PASSWORD === 'string' ? env.JARVIS_LOGIN_PASSWORD : '';
  const supplied = readBearerPassword(request);
  if (!expected || supplied.length === 0 || supplied.length > 512) return false;
  return constantTimeEqual(supplied, expected);
}

const OPEN_PREVIEW_HOSTNAME = 'preview.jarvis-assistant-e9l.pages.dev';

export function isOpenPreviewEnabled(env, request) {
  if (String(env?.JARVIS_ALLOW_OPEN_PREVIEW || '').trim().toLowerCase() !== 'true') return false;
  try {
    return new URL(request.url).hostname.toLowerCase() === OPEN_PREVIEW_HOSTNAME;
  } catch {
    return false;
  }
}

export async function countRecentFailedAuthAttempts(db, ipHash) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND succeeded = 0 AND attempted_at >= datetime('now', '-15 minutes')"
  ).bind(ipHash).first();
  return Number(row?.total || 0);
}

export async function isAuthLockedOut(db, ipHash, maxFailures = 5) {
  return (await countRecentFailedAuthAttempts(db, ipHash)) >= maxFailures;
}

export async function recordAuthAttempt(db, ipHash, succeeded) {
  await db.prepare('INSERT INTO auth_attempts (ip_hash, succeeded) VALUES (?, ?)').bind(ipHash, succeeded ? 1 : 0).run();
}

export const AUTH_ATTEMPT_PRUNE_LIMIT = 50;

export async function pruneExpiredAuthAttempts(db, ipHash) {
  await db.prepare(
    "DELETE FROM auth_attempts WHERE ip_hash = ? AND attempted_at < datetime('now', '-1 day')"
  ).bind(ipHash).run();
  await pruneExpiredAuthAttemptsGlobally(db);
}

export async function pruneExpiredAuthAttemptsGlobally(db, limit = AUTH_ATTEMPT_PRUNE_LIMIT) {
  const bounded = Math.max(1, Math.min(AUTH_ATTEMPT_PRUNE_LIMIT, Math.trunc(Number(limit) || AUTH_ATTEMPT_PRUNE_LIMIT)));
  await db.prepare(
    `DELETE FROM auth_attempts
     WHERE rowid IN (
       SELECT rowid FROM auth_attempts
       WHERE attempted_at < datetime('now', '-1 day')
       LIMIT ?
     )`
  ).bind(bounded).run();
}
