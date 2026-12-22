export async function onRequestGet() {
  return new Response(JSON.stringify({ status: 'ok', service: 'J.A.R.V.I.S.' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store, max-age=0', 'X-Content-Type-Options': 'nosniff' }
  });
}
