import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/self-improve.js';
import { onRequestGet } from '../functions/api/health.js';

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

test('health endpoint returns a minimal healthy status', async () => {
  const response = await onRequestGet();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok', service: 'J.A.R.V.I.S.' });
});
