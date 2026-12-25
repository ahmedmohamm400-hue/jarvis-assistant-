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
  if (!db) return false;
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

  const rateStatus = await getRateLimitStatus({ request, env }, 'tts', 60);
  if (rateStatus === 'unavailable') return fail('Voice is unavailable.', 503);
  if (rateStatus !== 'ok') return fail('Voice is busy.', 429);

  let text = '';
  try {
    if (isAuthRequired(env)) {
      const key = await loginLockoutKey(request);
      if (await isAuthLockedOut(env.JARVIS_DB, key)) return fail('Too many attempts.', 429);
      const valid = await isLoginPasswordValid(request, env);
      await recordAuthAttempt(env.JARVIS_DB, key, valid);
      if (!valid) return fail('Authentication failed.', 401);
    }
    const body = await request.json().catch(() => null);
    text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > TTS_MAX_CHARS) return fail('Invalid text.', 400);

    // Missing D1 or a failed reservation must never call Google.
    if (!env.JARVIS_DB) return fail('Monthly voice limit reached.', 429);
    let reserved = false;
    try {
      reserved = await reserveCharacters(env.JARVIS_DB, text.length);
    } catch {
      return fail('Monthly voice limit reached.', 429);
    }
    if (!reserved) return fail('Monthly voice limit reached.', 429);
  } catch {
    return fail('Voice is unavailable.', 503);
  }

  try {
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
    const payload = await response.json();
    const audioContent = typeof payload?.audioContent === 'string' ? payload.audioContent : '';
    if (!audioContent) return fail('Cloud voice failed.', 502);
    const audio = Uint8Array.from(atob(audioContent), (char) => char.charCodeAt(0));
    if (!audio.length) return fail('Cloud voice failed.', 502);
    return new Response(audio, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store' } });
  } catch {
    return fail('Cloud voice failed.', 502);
  }
}
