import { isAuthLockedOut, isAuthRequired, isLoginPasswordValid, loginLockoutKey, recordAuthAttempt } from '../../lib/auth.js';
import { getRateLimitStatus } from '../../lib/rate-limit.js';

export const TTS_MONTHLY_CHAR_CAP = 900_000;
export const TTS_MAX_CHARS = 600;
const VOICE = 'en-GB-Neural2-B';

function fail(error, status) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

// Counts characters before calling Google, so the free allowance cannot be overrun.
async function reserveCharacters(db, count) {
  await db.prepare('CREATE TABLE IF NOT EXISTS tts_usage (month TEXT PRIMARY KEY, chars INTEGER NOT NULL)').run();
  const row = await db.prepare(
    `INSERT INTO tts_usage (month, chars) VALUES (strftime('%Y-%m', 'now'), ?)
     ON CONFLICT(month) DO UPDATE SET chars = chars + excluded.chars
     WHERE tts_usage.chars + excluded.chars <= ?
     RETURNING chars`
  ).bind(count, TTS_MONTHLY_CHAR_CAP).first();
  return Boolean(row);
}

export async function onRequestPost({ request, env = {} }) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return fail('Forbidden.', 403);
  if (!env.GOOGLE_TTS_API_KEY) return fail('Cloud voice is not configured.', 503);
  if ((await getRateLimitStatus({ request, env }, 'tts', 60)) !== 'ok') return fail('Voice is busy.', 429);
  try {
    if (isAuthRequired(env)) {
      const key = await loginLockoutKey(request);
      if (await isAuthLockedOut(env.JARVIS_DB, key)) return fail('Too many attempts.', 429);
      const valid = await isLoginPasswordValid(request, env);
      await recordAuthAttempt(env.JARVIS_DB, key, valid);
      if (!valid) return fail('Authentication failed.', 401);
    }
    const body = await request.json().catch(() => null);
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > TTS_MAX_CHARS) return fail('Invalid text.', 400);
    if (!(await reserveCharacters(env.JARVIS_DB, text.length))) return fail('Monthly voice limit reached.', 429);

    const response = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_TTS_API_KEY },
      body: JSON.stringify({
        input: { text },
        voice: { languageCode: 'en-GB', name: VOICE },
        audioConfig: { audioEncoding: 'MP3', speakingRate: 0.95, pitch: -2 }
      }),
      signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) return fail('Cloud voice failed.', 502);
    const { audioContent } = await response.json();
    const audio = Uint8Array.from(atob(audioContent), (char) => char.charCodeAt(0));
    return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
  } catch {
    return fail('Cloud voice failed.', 502);
  }
}
