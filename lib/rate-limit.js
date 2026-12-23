// Per-IP limit backed by D1. Refuse the request if D1 is missing or failing.
export async function getRateLimitStatus({ request, env }, scope, max = 20) {
  if (!env?.JARVIS_DB) return 'unavailable';
  try {
    const bytes = new TextEncoder().encode(request.headers.get('CF-Connecting-IP') || 'unknown-client');
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    const key = `${scope}:${hash}`;
    const row = await env.JARVIS_DB.prepare("SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND attempted_at >= datetime('now', '-1 minute')").bind(key).first();
    if (Number(row?.total || 0) >= max) return 'limited';
    await env.JARVIS_DB.prepare("DELETE FROM auth_attempts WHERE ip_hash = ? AND attempted_at < datetime('now', '-1 day')").bind(key).run();
    await env.JARVIS_DB.prepare('INSERT INTO auth_attempts (ip_hash, succeeded) VALUES (?, 1)').bind(key).run();
    return 'ok';
  } catch {
    return 'unavailable';
  }
}

export async function isRateLimited(context, scope, max = 20) {
  return (await getRateLimitStatus(context, scope, max)) !== 'ok';
}
