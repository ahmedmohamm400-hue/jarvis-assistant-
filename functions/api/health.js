import { isOpenPreviewEnabled } from '../../lib/auth.js';

export async function onRequestGet({ request, env = {} } = {}) {
  const authRequired = !(request && isOpenPreviewEnabled(env, request));
  return new Response(JSON.stringify({ status: 'ok', service: 'J.A.R.V.I.S.', authRequired }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' }
  });
}

export function onRequest() {
  return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Allow: 'GET',
      'Cache-Control': 'no-store, max-age=0',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
