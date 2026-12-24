import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequest as onSelfImproveRequest, onRequestPost } from '../functions/api/self-improve.js';
import { onRequest as onHealthRequest, onRequestGet } from '../functions/api/health.js';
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
