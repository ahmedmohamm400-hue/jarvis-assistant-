import { isAuthLockedOut, isAuthRequired, isLoginPasswordValid, loginLockoutKey, pruneExpiredAuthAttempts, recordAuthAttempt } from '../../lib/auth.js';
import { getRateLimitStatus } from '../../lib/rate-limit.js';

export const TTS_MONTHLY_CHAR_CAP = 900_000;
export const TTS_MAX_CHARS = 600;
export const TTS_MAX_BODY_BYTES = 4_096;
export const TTS_SPEAKING_RATE_DEFAULT = 0.95;
export const TTS_SPEAKING_RATE_MIN = 0.70;
export const TTS_SPEAKING_RATE_MAX = 1.20;
export const TTS_PITCH_DEFAULT = -2;
export const TTS_PITCH_MIN = -6;
export const TTS_PITCH_MAX = 4;
export const TTS_PITCH_INPUT_DEFAULT = 0.88;
export const TTS_PITCH_INPUT_MIN = 0.6;
export const TTS_PITCH_INPUT_MAX = 1.2;
const TTS_PITCH_SEMITONES_PER_UNIT = 12;
const VOICE = 'en-GB-Neural2-B';
const TTS_USAGE_TABLE_SQL = 'CREATE TABLE IF NOT EXISTS tts_usage (month TEXT PRIMARY KEY, chars INTEGER NOT NULL CHECK (chars >= 0))';
const TTS_USAGE_UPSERT_SQL = `INSERT INTO tts_usage (month, chars) VALUES (strftime('%Y-%m', 'now'), ?)
     ON CONFLICT(month) DO UPDATE SET chars = chars + excluded.chars
     WHERE tts_usage.chars + excluded.chars <= ?
     RETURNING chars`;

function fail(error, status, extraHeaders = {}) {
  return new Response(JSON.stringify({ error }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export function onRequest() {
  return new Response(JSON.stringify({ error: 'Method not allowed.' }), {
    status: 405,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      Allow: 'POST',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export function clampTtsSpeakingRate(value) {
  if (value === undefined || value === null || value === '') return TTS_SPEAKING_RATE_DEFAULT;
  const rate = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(rate)) return TTS_SPEAKING_RATE_DEFAULT;
  return Math.min(TTS_SPEAKING_RATE_MAX, Math.max(TTS_SPEAKING_RATE_MIN, rate));
}

export function mapTtsPitch(value) {
  if (value === undefined || value === null || value === '') return TTS_PITCH_DEFAULT;
  const pitch = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(pitch)) return TTS_PITCH_DEFAULT;
  const mapped = TTS_PITCH_DEFAULT + (pitch - TTS_PITCH_INPUT_DEFAULT) * TTS_PITCH_SEMITONES_PER_UNIT;
  const clamped = Math.min(TTS_PITCH_MAX, Math.max(TTS_PITCH_MIN, mapped));
  return Math.round(clamped * 100) / 100;
}

function isMissingTableError(error) {
  const text = `${error?.message || ''} ${error?.cause?.message || ''} ${error || ''}`;
  return /no such table/i.test(text);
}

async function upsertReservedCharacters(db, count) {
  return db.prepare(TTS_USAGE_UPSERT_SQL).bind(count, TTS_MONTHLY_CHAR_CAP).first();
}

// Counts characters before calling Google, so the free allowance cannot be overrun.
async function reserveCharacters(db, count) {
  if (!db) return false;
  try {
    const row = await upsertReservedCharacters(db, count);
    return Boolean(row);
  } catch (error) {
    if (!isMissingTableError(error)) throw error;
    await db.prepare(TTS_USAGE_TABLE_SQL).run();
    const row = await upsertReservedCharacters(db, count);
    return Boolean(row);
  }
}

async function readJsonBody(request) {
  const contentType = request.headers.get('Content-Type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return { error: fail('Please send the request as JSON.', 415) };
  }
  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > TTS_MAX_BODY_BYTES) {
    return { error: fail('The request is too large.', 413) };
  }
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > TTS_MAX_BODY_BYTES) {
    return { error: fail('The request is too large.', 413) };
  }
  try {
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { error: fail('Invalid text.', 400) };
    }
    return { body };
  } catch {
    return { error: fail('Invalid text.', 400) };
  }
}

export async function onRequestPost({ request, env = {} }) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) return fail('Forbidden.', 403);
  if (!env.GOOGLE_TTS_API_KEY) return fail('Cloud voice is not configured.', 503);

  const parsed = await readJsonBody(request);
  if (parsed.error) return parsed.error;

  const rateStatus = await getRateLimitStatus({ request, env }, 'tts', 60);
  if (rateStatus === 'unavailable') return fail('Voice is unavailable.', 503);
  if (rateStatus !== 'ok') return fail('Voice is busy.', 429, { 'Retry-After': '60' });

  let text = '';
  let speakingRate = TTS_SPEAKING_RATE_DEFAULT;
  let pitch = TTS_PITCH_DEFAULT;
  try {
    if (isAuthRequired(env)) {
      const key = await loginLockoutKey(request);
      await pruneExpiredAuthAttempts(env.JARVIS_DB, key);
      if (await isAuthLockedOut(env.JARVIS_DB, key)) return fail('Too many attempts.', 429);
      const valid = await isLoginPasswordValid(request, env);
      await recordAuthAttempt(env.JARVIS_DB, key, valid);
      if (!valid) return fail('Authentication failed.', 401);
    }
    text = typeof parsed.body?.text === 'string' ? parsed.body.text.trim() : '';
    if (!text || text.length > TTS_MAX_CHARS) return fail('Invalid text.', 400);
    speakingRate = clampTtsSpeakingRate(parsed.body?.rate);
    pitch = mapTtsPitch(parsed.body?.pitch);

    // Missing D1 or a failed reservation must never call Google.
    if (!env.JARVIS_DB) return fail('Monthly voice limit reached.', 429, { 'X-TTS-Reason': 'quota' });
    let reserved = false;
    try {
      reserved = await reserveCharacters(env.JARVIS_DB, text.length);
    } catch {
      return fail('Voice is unavailable.', 503);
    }
    if (!reserved) return fail('Monthly voice limit reached.', 429, { 'X-TTS-Reason': 'quota' });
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
        audioConfig: { audioEncoding: 'MP3', speakingRate, pitch }
      }),
      signal: AbortSignal.timeout(8_000)
    });
    if (!response.ok) return fail('Cloud voice failed.', 502);
    const payload = await response.json();
    const audioContent = typeof payload?.audioContent === 'string' ? payload.audioContent : '';
    if (!audioContent) return fail('Cloud voice failed.', 502);
    const audio = Uint8Array.from(atob(audioContent), (char) => char.charCodeAt(0));
    if (!audio.length) return fail('Cloud voice failed.', 502);
    return new Response(audio, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff'
      }
    });
  } catch {
    return fail('Cloud voice failed.', 502);
  }
}
