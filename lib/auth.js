async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function constantTimeEqual(left, right) {
  const [a, b] = await Promise.all([sha256(left), sha256(right)]);
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return mismatch === 0;
}

export function readBearerPassword(request) {
  const authorization = request.headers.get('Authorization') || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
}

export async function isLoginPasswordValid(request, env) {
  const expected = typeof env?.JARVIS_LOGIN_PASSWORD === 'string' ? env.JARVIS_LOGIN_PASSWORD : '';
  const supplied = readBearerPassword(request);
  if (!expected || supplied.length === 0 || supplied.length > 512) return false;
  return constantTimeEqual(supplied, expected);
}
