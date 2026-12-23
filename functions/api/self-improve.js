const REPO_OWNER = 'ahmedmohamm400-hue';
const REPO_NAME = 'jarvis-assistant-';
const WORKFLOW_FILE = 'self-improve.yml';
const MAX_REQUEST_CHARS = 2_000;

const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' }
});

async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([sha256(left), sha256(right)]);
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

async function recordAttempt(db, ipHash, succeeded) {
  await db.prepare('INSERT INTO auth_attempts (ip_hash, succeeded) VALUES (?, ?)').bind(ipHash, succeeded ? 1 : 0).run();
}

export async function onRequestPost({ request, env = {} }) {
  try {
    const origin = request.headers.get('Origin');
    if (origin) {
      try {
        if (new URL(origin).origin !== new URL(request.url).origin) return json({ error: 'Same-origin requests only.' }, 403);
      } catch {
        return json({ error: 'Same-origin requests only.' }, 403);
      }
    } else {
      return json({ error: 'Same-origin requests only.' }, 403);
    }
    if (!(request.headers.get('Content-Type') || '').toLowerCase().includes('application/json')) return json({ error: 'JSON is required.' }, 415);
    if (!env.JARVIS_DB || !env.JARVIS_LOGIN_PASSWORD || !env.JARVIS_DISPATCH_TOKEN) {
      return json({ error: 'Autonomous development is not configured. Required server-side credentials or the memory database are missing.' }, 503);
    }

    const ipHash = await sha256(request.headers.get('CF-Connecting-IP') || 'unknown-client');
    await env.JARVIS_DB.prepare("DELETE FROM auth_attempts WHERE attempted_at < datetime('now', '-1 day')").run();
    const recent = await env.JARVIS_DB.prepare("SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND attempted_at >= datetime('now', '-10 minutes')").bind(ipHash).first();
    if (Number(recent?.total || 0) >= 3) return json({ error: 'Self-improvement is limited to three requests per 10 minutes.' }, 429);
    const attempts = await env.JARVIS_DB.prepare("SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND succeeded = 0 AND attempted_at >= datetime('now', '-15 minutes')").bind(ipHash).first();
    if (Number(attempts?.total || 0) >= 5) return json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);

    const authorization = request.headers.get('Authorization') || '';
    const suppliedPassword = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
    const passwordValid = suppliedPassword.length > 0 && suppliedPassword.length <= 512
      && await constantTimeEqual(suppliedPassword, env.JARVIS_LOGIN_PASSWORD);
    await recordAttempt(env.JARVIS_DB, ipHash, passwordValid);
    if (!passwordValid) return json({ error: 'Authentication failed.' }, 401);

    const declaredLength = Number(request.headers.get('Content-Length'));
    if (Number.isFinite(declaredLength) && declaredLength > 8_192) return json({ error: 'Request is too large.' }, 413);
    const rawBody = await request.text();
    if (new TextEncoder().encode(rawBody).byteLength > 8_192) return json({ error: 'Request is too large.' }, 413);
    let body;
    try { body = JSON.parse(rawBody); } catch { return json({ error: 'Invalid JSON request.' }, 400); }
    const improvementRequest = typeof body?.request === 'string' ? body.request.trim() : '';
    if (improvementRequest.length < 10 || improvementRequest.length > MAX_REQUEST_CHARS) {
      return json({ error: `Describe the improvement in 10 to ${MAX_REQUEST_CHARS} characters.` }, 400);
    }

    const dispatch = await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.JARVIS_DISPATCH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'JARVIS-Self-Improvement'
      },
      body: JSON.stringify({ ref: 'main', inputs: { request: improvementRequest } })
    });
    if (dispatch.status !== 204) return json({ error: 'GitHub could not start the self-improvement workflow. Check the GitHub token permissions and workflow configuration.' }, 502);

    await env.JARVIS_DB.prepare(`INSERT INTO tool_audit_events (id, tool_name, action, approval_status, request_summary, result_summary, executed_at)
      VALUES (?, 'self-improvement', 'workflow_dispatch', 'executed', ?, 'GitHub Actions workflow queued', CURRENT_TIMESTAMP)`)
      .bind(crypto.randomUUID(), `Autonomous code change request (${improvementRequest.length} characters)`).run();

    return json({ status: 'queued', message: 'The self-improvement workflow has been queued.', workflow_url: `https://github.com/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}` }, 202);
  } catch (error) {
    return json({ error: 'The self-improvement request could not be processed.' }, 500);
  }
}
