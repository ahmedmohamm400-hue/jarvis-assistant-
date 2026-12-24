import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/self-improve.js';
import { onRequestGet } from '../functions/api/health.js';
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

test('self-improvement lockout is independent of the successful dispatch cap', async () => {
  const db = createD1Mock();
  const env = configuredEnv(db);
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

test('health endpoint returns a minimal healthy status', async () => {
  const response = await onRequestGet();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'J.A.R.V.I.S.' });
});
