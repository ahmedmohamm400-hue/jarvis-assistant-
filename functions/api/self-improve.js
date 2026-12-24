import {
  isAuthLockedOut,
  isAuthRequired,
  isLoginPasswordValid,
  loginLockoutKey,
  pruneExpiredAuthAttempts,
  recordAuthAttempt,
  selfImproveQuotaKey
} from '../../lib/auth.js';
import { getRateLimitStatus } from '../../lib/rate-limit.js';

const REPO_OWNER = 'ahmedmohamm400-hue';
const REPO_NAME = 'jarvis-assistant-';
const WORKFLOW_FILE = 'self-improve.yml';
const MAX_REQUEST_CHARS = 2_000;
const DISPATCH_TIMEOUT_MS = 15_000;
const DISPATCH_CAP = 3;
const GLOBAL_DISPATCH_CAP = 10;
const GLOBAL_DISPATCH_KEY = 'self-improve-global:daily';
const GLOBAL_DISPATCH_RETRY_AFTER_SECONDS = 86_400;

const json = (payload, status = 200, extraHeaders = {}) => new Response(JSON.stringify(payload), {
  status,
  headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, max-age=0',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders
  }
});

export function onRequest() {
  return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Allow: 'POST',
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

async function countRecentSuccessfulAuth(db, ipHash) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND succeeded = 1 AND attempted_at >= datetime('now', '-10 minutes')"
  ).bind(ipHash).first();
  return Number(row?.total || 0);
}

async function countRecentGlobalDispatches(db) {
  const row = await db.prepare(
    "SELECT COUNT(*) AS total FROM auth_attempts WHERE ip_hash = ? AND succeeded = 1 AND attempted_at >= datetime('now', '-1 day')"
  ).bind(GLOBAL_DISPATCH_KEY).first();
  return Number(row?.total || 0);
}

async function dispatchWorkflow(token, improvementRequest) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISPATCH_TIMEOUT_MS);
  try {
    return await fetch(`https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'JARVIS-Self-Improvement'
      },
      body: JSON.stringify({ ref: 'main', inputs: { request: improvementRequest } }),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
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
    if (!env.JARVIS_DB || !env.JARVIS_DISPATCH_TOKEN || (isAuthRequired(env) && !env.JARVIS_LOGIN_PASSWORD)) {
      return json({ error: 'Autonomous development is not configured. Required server-side credentials or the memory database are missing.' }, 503);
    }

    const rateStatus = await getRateLimitStatus({ request, env }, 'self-improve', 10);
    if (rateStatus === 'unavailable') {
      return json({ error: 'Request protection is temporarily unavailable. Please try again later.' }, 503);
    }
    if (rateStatus === 'limited') return json({ error: 'Too many requests. Please wait a minute.' }, 429);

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

    const ipHash = await loginLockoutKey(request);
    const quotaKey = await selfImproveQuotaKey(request);
    if (isAuthRequired(env)) {
      try {
        await pruneExpiredAuthAttempts(env.JARVIS_DB, ipHash);
        if (await isAuthLockedOut(env.JARVIS_DB, ipHash)) {
          return json({ error: 'Too many failed attempts. Try again in 15 minutes.' }, 429);
        }
      } catch {
        return json({ error: 'Request protection is temporarily unavailable. Please try again later.' }, 503);
      }

      const passwordValid = await isLoginPasswordValid(request, env);
      try {
        await recordAuthAttempt(env.JARVIS_DB, ipHash, passwordValid);
      } catch {
        return json({ error: 'Request protection is temporarily unavailable. Please try again later.' }, 503);
      }
      if (!passwordValid) return json({ error: 'Authentication failed.' }, 401);
    }

    try {
      await pruneExpiredAuthAttempts(env.JARVIS_DB, quotaKey);
      await recordAuthAttempt(env.JARVIS_DB, quotaKey, true);
      if (await countRecentSuccessfulAuth(env.JARVIS_DB, quotaKey) > DISPATCH_CAP) {
        return json({ error: 'Self-improvement is limited to three requests per 10 minutes.' }, 429);
      }
    } catch {
      return json({ error: 'Request protection is temporarily unavailable. Please try again later.' }, 503);
    }

    try {
      await pruneExpiredAuthAttempts(env.JARVIS_DB, GLOBAL_DISPATCH_KEY);
      if (await countRecentGlobalDispatches(env.JARVIS_DB) >= GLOBAL_DISPATCH_CAP) {
        return json(
          { error: 'Self-improvement is limited to 10 requests per 24 hours across all clients.' },
          429,
          { 'Retry-After': String(GLOBAL_DISPATCH_RETRY_AFTER_SECONDS) }
        );
      }
      await recordAuthAttempt(env.JARVIS_DB, GLOBAL_DISPATCH_KEY, true);
    } catch {
      return json({ error: 'Request protection is temporarily unavailable. Please try again later.' }, 503);
    }

    let dispatch;
    try {
      dispatch = await dispatchWorkflow(env.JARVIS_DISPATCH_TOKEN, improvementRequest);
    } catch {
      return json({ error: 'GitHub could not start the self-improvement workflow. Check the GitHub token permissions and workflow configuration.' }, 502);
    }
    if (dispatch.status !== 204) return json({ error: 'GitHub could not start the self-improvement workflow. Check the GitHub token permissions and workflow configuration.' }, 502);

    try {
      await env.JARVIS_DB.prepare(`INSERT INTO tool_audit_events (id, tool_name, action, approval_status, request_summary, result_summary, executed_at)
        VALUES (?, 'self-improvement', 'workflow_dispatch', 'executed', ?, 'GitHub Actions workflow queued', CURRENT_TIMESTAMP)`)
        .bind(crypto.randomUUID(), `Autonomous code change request (${improvementRequest.length} characters)`).run();
    } catch (error) {
      console.error('J.A.R.V.I.S. could not record the self-improvement audit event.', error);
    }

    return json({ status: 'queued', message: 'The self-improvement workflow has been queued.', workflow_url: `https://github.com/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_FILE}` }, 202);
  } catch (error) {
    return json({ error: 'The self-improvement request could not be processed.' }, 500);
  }
}
