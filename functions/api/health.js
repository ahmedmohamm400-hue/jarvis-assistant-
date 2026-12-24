import { isAuthRequired } from '../../lib/auth.js';

export async function onRequestGet({ env = {} } = {}) {
  return new Response(JSON.stringify({ status: 'ok', service: 'J.A.R.V.I.S.', authRequired: isAuthRequired(env) }), {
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
