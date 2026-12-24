import { hashClientIp } from './auth.js';

// Per-IP limit backed by D1. Refuse the request if D1 is missing or failing.
export async function getRateLimitStatus({ request, env }, scope, max = 20) {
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
    return count > max ? 'limited' : 'ok';
  } catch {
    return 'unavailable';
  }
}

export async function isRateLimited(context, scope, max = 20) {
  return (await getRateLimitStatus(context, scope, max)) !== 'ok';
}
