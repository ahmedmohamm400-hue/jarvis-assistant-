import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest as onSelfImproveRequest, onRequestPost } from '../functions/api/self-improve.js';
import { onRequest as onHealthRequest, onRequestGet } from '../functions/api/health.js';
import { selfImproveQuotaKey } from '../lib/auth.js';
import { createD1Mock } from './d1-mock.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeRequest(body, headers = {}) {
  return new Request('https://jarvis.example/api/self-improve', {
    method: 'POST',
    headers: {
      Origin: 'https://jarvis.example',
      'Content-Type': 'application/json',
      Authorization: 'Bearer test-login-password',
      'CF-Connecting-IP': '203.0.113.77',
      ...headers
    },
    body: JSON.stringify(body)
  });
}

function configuredEnv(db = createD1Mock()) {
  return {
    JARVIS_DB: db,
    JARVIS_LOGIN_PASSWORD: 'test-login-password',
    JARVIS_DISPATCH_TOKEN: 'dispatch-token'
  };
}

test('self-improvement endpoint fails closed when credentials are not configured', async () => {
  const request = new Request('https://jarvis.example/api/self-improve', {
    method: 'POST',
    headers: { Origin: 'https://jarvis.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: 'Improve the command interface' })
  });
  const response = await onRequestPost({ request, env: {} });
  assert.equal(response.status, 503);
});

test('self-improvement endpoint rejects cross-origin requests', async () => {
  const request = new Request('https://jarvis.example/api/self-improve', {
    method: 'POST',
    headers: { Origin: 'https://attacker.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: 'Improve the command interface' })
  });
  const response = await onRequestPost({ request, env: {} });
  assert.equal(response.status, 403);
});

test('self-improvement dispatch quota ignores successful chat logins', async () => {
  const db = createD1Mock();
  const env = {
    ...configuredEnv(db),
    GROQ_API_KEY: 'test-groq-key'
  };
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.groq.com') {
      return new Response(JSON.stringify({
        choices: [{ message: { content: 'Good evening, Sir.' } }],
        usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 }
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(null, { status: 204 });
  };
  const { onRequestPost: chat } = await import('../functions/api/chat.js');
  for (let index = 0; index < 3; index += 1) {
    const chatResponse = await chat({
      request: new Request('https://jarvis.example/api/chat', {
        method: 'POST',
        headers: {
          Origin: 'https://jarvis.example',
          'Content-Type': 'application/json',
          Authorization: 'Bearer test-login-password',
          'CF-Connecting-IP': '203.0.113.77'
        },
        body: JSON.stringify({ message: 'Hello' })
      }),
      env
    });
    assert.equal(chatResponse.status, 200);
  }
  const first = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }),
    env
  });
  assert.equal(first.status, 202);
});

test('self-improvement lockout is independent of the successful dispatch cap', async () => {
  const db = createD1Mock();
  const env = { ...configuredEnv(db), JARVIS_REQUIRE_AUTH: 'true' };
  globalThis.fetch = async () => assert.fail('must not dispatch after failed authentication');
  for (let index = 0; index < 5; index += 1) {
    const failed = await onRequestPost({
      request: makeRequest({ request: 'Improve the command interface' }, { Authorization: 'Bearer wrong-password' }),
      env
    });
    assert.equal(failed.status, 401);
  }
  const locked = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }),
    env
  });
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /Too many failed attempts/);
});

test('self-improvement dispatches with the configured token and times out a hanging GitHub call', async () => {
  const env = configuredEnv();
  let sawToken = '';
  globalThis.fetch = async (_url, options) => {
    sawToken = options.headers.Authorization;
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });
  };
  const response = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }),
    env
  });
  assert.equal(sawToken, 'Bearer dispatch-token');
  assert.equal(response.status, 502);
});

test('self-improvement still returns 202 when the audit write fails after a successful dispatch', async () => {
  const db = createD1Mock();
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = originalPrepare(sql);
    if (String(sql).includes('INSERT INTO tool_audit_events')) {
      return {
        bind() { return this; },
        async run() { throw new Error('d1 audit write failed'); }
      };
    }
    return statement;
  };
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const response = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }),
    env: configuredEnv(db)
  });
  assert.equal(response.status, 202);
  assert.equal((await response.json()).status, 'queued');
});

test('health endpoint returns a minimal healthy status', async () => {
  const response = await onRequestGet();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'J.A.R.V.I.S.', authRequired: false });
});

function dispatchSelfImprove(request, env = {}) {
  const handlers = { POST: onRequestPost };
  const handler = handlers[request.method] || onSelfImproveRequest;
  return handler({ request, env });
}

function dispatchHealth(request) {
  const handlers = { GET: onRequestGet };
  const handler = handlers[request.method] || onHealthRequest;
  return handler({ request });
}

test('unsupported self-improvement methods return 405 JSON instead of falling through', async () => {
  for (const method of ['GET', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    const response = await dispatchSelfImprove(new Request('https://jarvis.example/api/self-improve', { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('Allow'), 'POST');
    assert.equal(response.headers.get('Cache-Control'), 'no-store, max-age=0');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(await response.json(), { error: 'Method not allowed.' });
  }
});

test('POST /api/self-improve still uses onRequestPost rather than the 405 fallback', async () => {
  const request = new Request('https://jarvis.example/api/self-improve', {
    method: 'POST',
    headers: { Origin: 'https://jarvis.example', 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: 'Improve the command interface' })
  });
  const response = await dispatchSelfImprove(request);
  assert.equal(response.status, 503);
});

test('self-improvement works without a password when auth is not required', async () => {
  globalThis.fetch = async () => new Response(null, { status: 204 });
  const response = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }, { Authorization: '' }),
    env: configuredEnv()
  });
  assert.equal(response.status, 202);
});

test('self-improvement still requires a password when auth is required', async () => {
  globalThis.fetch = async () => assert.fail('must not dispatch without a password');
  const response = await onRequestPost({
    request: makeRequest({ request: 'Improve the command interface' }, { Authorization: '' }),
    env: { ...configuredEnv(), JARVIS_REQUIRE_AUTH: 'true' }
  });
  assert.equal(response.status, 401);
});

function quotaRows(db, quotaKey) {
  return db.authAttempts.filter((row) => row.ip_hash === quotaKey);
}

test('invalid, short, and oversized self-improvement bodies do not consume the dispatch quota', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const sample = makeRequest({ request: 'Improve the command interface' });
  const quotaKey = await selfImproveQuotaKey(sample);
  globalThis.fetch = async () => new Response(null, { status: 204 });

  const invalidJson = await onRequestPost({
    request: new Request('https://jarvis.example/api/self-improve', {
      method: 'POST',
      headers: {
        Origin: 'https://jarvis.example',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.77'
      },
      body: '{not-json'
    }),
    env
  });
  assert.equal(invalidJson.status, 400);
  assert.match((await invalidJson.json()).error, /Invalid JSON/);

  const tooShort = await onRequestPost({
    request: makeRequest({ request: 'too short' }),
    env
  });
  assert.equal(tooShort.status, 400);
  assert.match((await tooShort.json()).error, /10 to 2000 characters/);

  const tooLong = await onRequestPost({
    request: makeRequest({ request: `Improve ${'x'.repeat(2_000)}` }),
    env
  });
  assert.equal(tooLong.status, 400);

  const oversized = await onRequestPost({
    request: new Request('https://jarvis.example/api/self-improve', {
      method: 'POST',
      headers: {
        Origin: 'https://jarvis.example',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '203.0.113.77'
      },
      body: JSON.stringify({ request: `Improve the command interface ${'y'.repeat(9_000)}` })
    }),
    env
  });
  assert.equal(oversized.status, 413);

  assert.equal(quotaRows(db, quotaKey).length, 0);

  for (let index = 0; index < 3; index += 1) {
    const accepted = await onRequestPost({
      request: makeRequest({ request: 'Improve the command interface' }),
      env
    });
    assert.equal(accepted.status, 202);
  }
  assert.equal(quotaRows(db, quotaKey).length, 3);
});

test('expired self-improvement quota rows are pruned even when auth is off', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const request = makeRequest({ request: 'Improve the command interface' });
  const quotaKey = await selfImproveQuotaKey(request);
  const expiredAt = new Date(Date.now() - 30 * 60 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  db.authAttempts.push({
    rowid: 1,
    ip_hash: quotaKey,
    succeeded: 1,
    attempted_at: expiredAt
  });
  globalThis.fetch = async () => new Response(null, { status: 204 });

  const response = await onRequestPost({ request, env });
  assert.equal(response.status, 202);
  assert.equal(db.authAttempts.some((row) => row.ip_hash === quotaKey && row.attempted_at === expiredAt), false);
  assert.equal(quotaRows(db, quotaKey).length, 1);
});

const GLOBAL_DISPATCH_KEY = 'self-improve-global:daily';

function requestFromIp(ip) {
  return makeRequest(
    { request: 'Improve the command interface' },
    { Authorization: '', 'CF-Connecting-IP': ip }
  );
}

test('self-improvement allows 10 global daily dispatches and rejects the 11th from a fresh IP', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  let githubDispatches = 0;
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.github.com') githubDispatches += 1;
    return new Response(null, { status: 204 });
  };

  for (let index = 1; index <= 10; index += 1) {
    const accepted = await onRequestPost({
      request: requestFromIp(`203.0.113.${index}`),
      env
    });
    assert.equal(accepted.status, 202);
  }
  assert.equal(githubDispatches, 10);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 10);

  const blocked = await onRequestPost({
    request: requestFromIp('203.0.113.11'),
    env
  });
  assert.equal(blocked.status, 429);
  const oldest = quotaRows(db, GLOBAL_DISPATCH_KEY).map((row) => row.attempted_at).sort()[0];
  const expectedRetryAfter = Math.max(1, Math.ceil((Date.parse(`${oldest.replace(' ', 'T')}Z`) + 86_400_000 - Date.now()) / 1000));
  const retryAfter = Number(blocked.headers.get('Retry-After'));
  assert.equal(Number.isFinite(retryAfter), true);
  assert.ok(Math.abs(retryAfter - expectedRetryAfter) <= 2);
  assert.match((await blocked.json()).error, /10 requests per 24 hours/);
  assert.equal(githubDispatches, 10);
});

test('atomic global daily reservation rejects the 11th dispatch using the oldest in-window attempted_at', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const oldestAt = new Date(Date.now() - 2 * 60 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  for (let index = 1; index <= 10; index += 1) {
    db.authAttempts.push({
      rowid: index,
      ip_hash: GLOBAL_DISPATCH_KEY,
      succeeded: 1,
      attempted_at: index === 1
        ? oldestAt
        : new Date(Date.now() - (90 - index) * 60_000).toISOString().slice(0, 19).replace('T', ' ')
    });
  }
  let githubDispatches = 0;
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.github.com') githubDispatches += 1;
    return new Response(null, { status: 204 });
  };

  const blocked = await onRequestPost({
    request: requestFromIp('203.0.113.61'),
    env
  });
  assert.equal(blocked.status, 429);
  const expectedRetryAfter = Math.max(1, Math.ceil((Date.parse(`${oldestAt.replace(' ', 'T')}Z`) + 86_400_000 - Date.now()) / 1000));
  const retryAfter = Number(blocked.headers.get('Retry-After'));
  assert.ok(Math.abs(retryAfter - expectedRetryAfter) <= 2);
  assert.ok(retryAfter < 86_400);
  assert.equal(githubDispatches, 0);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 10);
});

test('global daily cap rejection happens before recording per-IP quota', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const attemptedAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
  for (let index = 1; index <= 10; index += 1) {
    db.authAttempts.push({
      rowid: index,
      ip_hash: GLOBAL_DISPATCH_KEY,
      succeeded: 1,
      attempted_at: attemptedAt
    });
  }
  const request = requestFromIp('192.0.2.88');
  const quotaKey = await selfImproveQuotaKey(request);
  globalThis.fetch = async () => assert.fail('must not dispatch after the global daily cap');

  const blocked = await onRequestPost({ request, env });
  assert.equal(blocked.status, 429);
  assert.equal(quotaRows(db, quotaKey).length, 0);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 10);
});

test('a non-204 GitHub dispatch rolls back reserved global and per-IP quota so a retry succeeds', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const requestIp = '198.51.100.80';
  const quotaKey = await selfImproveQuotaKey(requestFromIp(requestIp));
  let githubStatus = 500;
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.github.com') {
      return new Response(null, { status: githubStatus });
    }
    return new Response(null, { status: 204 });
  };

  const failed = await onRequestPost({
    request: requestFromIp(requestIp),
    env
  });
  assert.equal(failed.status, 502);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 0);
  assert.equal(quotaRows(db, quotaKey).length, 0);

  githubStatus = 204;
  const retry = await onRequestPost({
    request: requestFromIp(requestIp),
    env
  });
  assert.equal(retry.status, 202);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 1);
  assert.equal(quotaRows(db, quotaKey).length, 1);
});

test('a thrown GitHub dispatch error rolls back reserved global and per-IP quota so a retry succeeds', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const requestIp = '198.51.100.81';
  const quotaKey = await selfImproveQuotaKey(requestFromIp(requestIp));
  let shouldThrow = true;
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.github.com' && shouldThrow) {
      throw new Error('github unavailable');
    }
    return new Response(null, { status: 204 });
  };

  const failed = await onRequestPost({
    request: requestFromIp(requestIp),
    env
  });
  assert.equal(failed.status, 502);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 0);
  assert.equal(quotaRows(db, quotaKey).length, 0);

  shouldThrow = false;
  const retry = await onRequestPost({
    request: requestFromIp(requestIp),
    env
  });
  assert.equal(retry.status, 202);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 1);
  assert.equal(quotaRows(db, quotaKey).length, 1);
});

test('invalid and short self-improvement requests do not consume the global daily cap', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  globalThis.fetch = async () => new Response(null, { status: 204 });

  const invalidJson = await onRequestPost({
    request: new Request('https://jarvis.example/api/self-improve', {
      method: 'POST',
      headers: {
        Origin: 'https://jarvis.example',
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.10'
      },
      body: '{not-json'
    }),
    env
  });
  assert.equal(invalidJson.status, 400);

  const tooShort = await onRequestPost({
    request: makeRequest({ request: 'too short' }, { Authorization: '', 'CF-Connecting-IP': '198.51.100.11' }),
    env
  });
  assert.equal(tooShort.status, 400);

  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 0);

  const accepted = await onRequestPost({
    request: requestFromIp('198.51.100.12'),
    env
  });
  assert.equal(accepted.status, 202);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 1);
});

test('expired global self-improvement quota rows are pruned and do not block new dispatches', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
  const expiredAt = new Date(Date.now() - 30 * 60 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
  for (let index = 1; index <= 10; index += 1) {
    db.authAttempts.push({
      rowid: index,
      ip_hash: GLOBAL_DISPATCH_KEY,
      succeeded: 1,
      attempted_at: expiredAt
    });
  }
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === 'api.github.com') return new Response(null, { status: 204 });
    return new Response(null, { status: 204 });
  };

  const response = await onRequestPost({
    request: requestFromIp('192.0.2.40'),
    env
  });
  assert.equal(response.status, 202);
  assert.equal(db.authAttempts.some((row) => row.ip_hash === GLOBAL_DISPATCH_KEY && row.attempted_at === expiredAt), false);
  assert.equal(quotaRows(db, GLOBAL_DISPATCH_KEY).length, 1);
});

test('unsupported health methods return 405 JSON instead of falling through', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
    const response = await dispatchHealth(new Request('https://jarvis.example/api/health', { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('Content-Type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('Allow'), 'GET');
    assert.equal(response.headers.get('Cache-Control'), 'no-store, max-age=0');
    assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.deepEqual(await response.json(), { error: 'Method not allowed.' });
  }
});

test('GET /api/health still uses onRequestGet rather than the 405 fallback', async () => {
  const response = await dispatchHealth(new Request('https://jarvis.example/api/health', { method: 'GET' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'J.A.R.V.I.S.', authRequired: false });
});
