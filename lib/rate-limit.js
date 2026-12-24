import { hashClientIp } from './auth.js';

export const RATE_LIMIT_PRUNE_LIMIT = 50;
export const RATE_LIMIT_PRUNE_SAMPLE_RATE = 0.1;

export function shouldSampleRateLimitPrune(random = Math.random) {
  const sample = typeof random === 'function' ? random : Math.random;
  return sample() < RATE_LIMIT_PRUNE_SAMPLE_RATE;
}

export async function pruneExpiredRateLimits(db, limit = RATE_LIMIT_PRUNE_LIMIT) {
  const bounded = Math.max(1, Math.min(RATE_LIMIT_PRUNE_LIMIT, Math.trunc(Number(limit) || RATE_LIMIT_PRUNE_LIMIT)));
  await db.prepare(
    `DELETE FROM rate_limits
     WHERE rate_key IN (
       SELECT rate_key FROM rate_limits
       WHERE updated_at < datetime('now', '-1 hour')
       LIMIT ?
     )`
  ).bind(bounded).run();
}

// Per-IP limit backed by D1. Refuse the request if D1 is missing or failing.
export async function getRateLimitStatus({ request, env, random }, scope, max = 20) {
  if (!env?.JARVIS_DB) return 'unavailable';
  try {
    const hash = await hashClientIp(request);
    const key = `${scope}:${hash}`;
    const row = await env.JARVIS_DB.prepare(`
      INSERT INTO rate_limits (rate_key, window_id, request_count, updated_at)
      VALUES (?, strftime('%Y-%m-%dT%H:%M', 'now'), 1, CURRENT_TIMESTAMP)
      ON CONFLICT(rate_key) DO UPDATE SET
        request_count = CASE
          WHEN rate_limits.window_id = excluded.window_id THEN rate_limits.request_count + 1
          ELSE 1
        END,
        window_id = excluded.window_id,
        updated_at = CURRENT_TIMESTAMP
      RETURNING request_count
    `).bind(key).first();
    const count = Number(row?.request_count);
    if (!Number.isFinite(count) || count < 1) return 'unavailable';
    if (shouldSampleRateLimitPrune(random)) {
      try {
        await pruneExpiredRateLimits(env.JARVIS_DB);
      } catch {
        // Housekeeping is best-effort; a prune failure must not fail an allowed request.
      }
    }
    return count > max ? 'limited' : 'ok';
  } catch {
    return 'unavailable';
  }
}

export async function isRateLimited(context, scope, max = 20) {
  return (await getRateLimitStatus(context, scope, max)) !== 'ok';
}
