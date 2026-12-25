import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {
  clampTtsSpeakingRate,
  mapTtsPitch,
  onRequest,
  onRequestPost,
  TTS_MAX_BODY_BYTES,
  TTS_MAX_CHARS,
  TTS_MONTHLY_CHAR_CAP,
  TTS_PITCH_DEFAULT,
  TTS_PITCH_MAX,
  TTS_PITCH_MIN,
  TTS_SPEAKING_RATE_DEFAULT,
  TTS_SPEAKING_RATE_MAX,
  TTS_SPEAKING_RATE_MIN
} from "../functions/api/tts.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function applySql(db, relativePath) {
  db.exec(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

function createSqliteD1({ ttsUsage = true } = {}) {
  const sqlite = new DatabaseSync(":memory:");
  applySql(sqlite, "../migrations/0001_memory_platform.sql");
  applySql(sqlite, "../migrations/0002_rate_limits.sql");
  if (ttsUsage) applySql(sqlite, "../migrations/0005_tts_usage.sql");
  const statements = [];
  return {
    sqlite,
    statements,
    prepare(sql) {
      statements.push(String(sql));
      const statement = sqlite.prepare(String(sql));
      let bound = [];
      const api = {
        bind(...args) {
          bound = args;
          return api;
        },
        async first() {
          return statement.get(...bound) ?? null;
        },
        async run() {
          statement.run(...bound);
          return { success: true };
        },
        async all() {
          return { results: statement.all(...bound) };
        }
      };
      return api;
    }
  };
}

function makeRequest(body, headers = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return new Request("https://jarvis.example/api/tts", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: "https://jarvis.example",
      ...headers
    },
    body: raw
  });
}

function googleSuccess(audio = "SUQzZmFrZQ==") {
  return new Response(JSON.stringify({ audioContent: audio }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
}

function envWith(db, extras = {}) {
  return {
    GOOGLE_TTS_API_KEY: "test-google-tts-key",
    JARVIS_DB: db,
    ...extras
  };
}

test("cloud voice keeps a browser fallback and hides the key", () => {
  assert.equal(existsSync(new URL("../functions/api/tts.js", import.meta.url)), true);
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(main, /\/api\/tts/);
  assert.doesNotMatch(main, /GOOGLE_TTS_API_KEY/);
  assert.match(main, /SpeechSynthesisUtterance/);
  assert.match(main, /new AbortController\(\)/);
  assert.match(main, /signal: controller\.signal/);
  assert.match(main, /try \{\s+cloudAudioSource\?\.stop\(\);\s+\} catch \{/);
  assert.match(main, /createAnalyser\(\)/);
  assert.match(main, /setAudioLevel\(normalizeRmsAmplitude\(computeRmsAmplitude\(samples\)\)\)/);
  assert.match(main, /audioReactiveMotionAllowed\(\)/);
});

test("rejects cross-origin TTS requests", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }, { Origin: "https://attacker.example" }),
    env: envWith(createSqliteD1())
  });
  assert.equal(response.status, 403);
});

test("returns 503 when the Google TTS key is missing", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: { JARVIS_DB: createSqliteD1() }
  });
  assert.equal(response.status, 503);
});

test("rate limiter blocks excess TTS traffic", async () => {
  globalThis.fetch = async () => googleSuccess();
  const env = envWith(createSqliteD1());
  for (let index = 0; index < 60; index += 1) {
    const allowed = await onRequestPost({
      request: makeRequest({ text: "Hi" }),
      env
    });
    assert.equal(allowed.status, 200);
  }
  const limited = await onRequestPost({
    request: makeRequest({ text: "Hi" }),
    env
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("Retry-After"), "60");
  assert.equal(limited.headers.get("X-TTS-Reason"), null);
  assert.equal(limited.headers.get("X-Content-Type-Options"), "nosniff");
});

test("rejects empty or oversized TTS text", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const env = envWith(createSqliteD1());
  const empty = await onRequestPost({ request: makeRequest({ text: "   " }), env });
  assert.equal(empty.status, 400);
  const tooLong = await onRequestPost({
    request: makeRequest({ text: "a".repeat(TTS_MAX_CHARS + 1) }),
    env
  });
  assert.equal(tooLong.status, 400);
});

test("fails closed when D1 is missing so the free allowance cannot be overrun", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: { GOOGLE_TTS_API_KEY: "test-google-tts-key" }
  });
  assert.equal(response.status, 503);
});

test("enforces the atomic 900k characters-per-month cap", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const db = createSqliteD1();
  db.sqlite.prepare("INSERT INTO tts_usage (month, chars) VALUES (strftime('%Y-%m', 'now'), ?)").run(TTS_MONTHLY_CHAR_CAP);
  const response = await onRequestPost({
    request: makeRequest({ text: "Hi" }),
    env: envWith(db)
  });
  assert.equal(response.status, 429);
  assert.equal(response.headers.get("X-TTS-Reason"), "quota");
  assert.equal(response.headers.get("Retry-After"), null);
  const row = db.sqlite.prepare("SELECT chars FROM tts_usage WHERE month = strftime('%Y-%m', 'now')").get();
  assert.equal(row.chars, TTS_MONTHLY_CHAR_CAP);
});

test("returns 502 when Google TTS fails so the browser can fall back", async () => {
  globalThis.fetch = async () => new Response("nope", { status: 500 });
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(createSqliteD1())
  });
  assert.equal(response.status, 502);
});

test("synthesizes Neural2-B audio under the monthly free-tier cap", async () => {
  let googleCalls = 0;
  globalThis.fetch = async (url, options) => {
    googleCalls += 1;
    assert.equal(String(url), "https://texttospeech.googleapis.com/v1/text:synthesize");
    assert.equal(options.headers["X-Goog-Api-Key"], "test-google-tts-key");
    const payload = JSON.parse(options.body);
    assert.equal(payload.voice.name, "en-GB-Neural2-B");
    assert.equal(payload.input.text, "Good evening.");
    assert.equal(payload.audioConfig.speakingRate, TTS_SPEAKING_RATE_DEFAULT);
    assert.equal(payload.audioConfig.pitch, TTS_PITCH_DEFAULT);
    return googleSuccess();
  };
  const db = createSqliteD1();
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(db)
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  const audio = new Uint8Array(await response.arrayBuffer());
  assert.ok(audio.length > 0);
  assert.equal(googleCalls, 1);
  const row = db.sqlite.prepare("SELECT chars FROM tts_usage WHERE month = strftime('%Y-%m', 'now')").get();
  assert.equal(row.chars, "Good evening.".length);
});

test("returns 405 for non-POST TTS requests so they do not fall through to index.html", async () => {
  const response = onRequest();
  assert.equal(response.status, 405);
  assert.equal(response.headers.get("Allow"), "POST");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  const getResponse = onRequest({ request: new Request("https://jarvis.example/api/tts", { method: "GET" }) });
  assert.equal(getResponse.status, 405);
});

test("adds nosniff to TTS error responses", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }, { Origin: "https://attacker.example" }),
    env: envWith(createSqliteD1())
  });
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("rejects missing or non-JSON TTS content types before synthesis", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const env = envWith(createSqliteD1());
  const missing = await onRequestPost({
    request: new Request("https://jarvis.example/api/tts", {
      method: "POST",
      headers: { Origin: "https://jarvis.example" },
      body: JSON.stringify({ text: "Good evening." })
    }),
    env
  });
  assert.equal(missing.status, 415);
  assert.equal(missing.headers.get("X-Content-Type-Options"), "nosniff");
  const wrongType = await onRequestPost({
    request: makeRequest({ text: "Good evening." }, { "Content-Type": "text/plain" }),
    env
  });
  assert.equal(wrongType.status, 415);
});

test("rejects oversized TTS bodies before JSON.parse", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const env = envWith(createSqliteD1());
  const oversized = "x".repeat(TTS_MAX_BODY_BYTES + 1);
  const declared = await onRequestPost({
    request: makeRequest(oversized, { "Content-Length": String(oversized.length) }),
    env
  });
  assert.equal(declared.status, 413);
  const actual = await onRequestPost({
    request: makeRequest({ text: "Good evening.", pad: oversized }),
    env
  });
  assert.equal(actual.status, 413);
  assert.equal(actual.headers.get("X-Content-Type-Options"), "nosniff");
});

test("reserves monthly characters with a direct upsert and skips CREATE TABLE when tts_usage exists", async () => {
  globalThis.fetch = async () => googleSuccess();
  const db = createSqliteD1();
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(db)
  });
  assert.equal(response.status, 200);
  const usageStatements = db.statements.filter((sql) => sql.includes("tts_usage"));
  assert.equal(usageStatements.some((sql) => /CREATE TABLE/i.test(sql)), false);
  assert.equal(usageStatements.filter((sql) => /INSERT INTO tts_usage/i.test(sql)).length, 1);
  assert.match(usageStatements[0], /ON CONFLICT\(month\) DO UPDATE SET chars = chars \+ excluded\.chars/);
  assert.match(usageStatements[0], /RETURNING chars/);
});

test("creates tts_usage with a non-negative check only after SQLite reports a missing table", async () => {
  globalThis.fetch = async () => googleSuccess();
  const db = createSqliteD1({ ttsUsage: false });
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(db)
  });
  assert.equal(response.status, 200);
  const usageStatements = db.statements.filter((sql) => sql.includes("tts_usage"));
  assert.equal(usageStatements.some((sql) => /INSERT INTO tts_usage/i.test(sql)), true);
  assert.equal(usageStatements.some((sql) => /CREATE TABLE IF NOT EXISTS tts_usage/i.test(sql)), true);
  assert.equal(usageStatements.some((sql) => /CHECK \(chars >= 0\)/.test(sql)), true);
  const created = usageStatements.findIndex((sql) => /CREATE TABLE IF NOT EXISTS tts_usage/i.test(sql));
  const firstInsert = usageStatements.findIndex((sql) => /INSERT INTO tts_usage/i.test(sql));
  assert.ok(firstInsert >= 0 && created > firstInsert);
  const row = db.sqlite.prepare("SELECT chars FROM tts_usage WHERE month = strftime('%Y-%m', 'now')").get();
  assert.equal(row.chars, "Good evening.".length);
});

test("does not treat unrelated D1 errors as a missing tts_usage table", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");
  const db = createSqliteD1();
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (String(sql).includes("INSERT INTO tts_usage")) {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error("D1_ERROR: database is locked");
        }
      };
    }
    return originalPrepare(sql);
  };
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(db)
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("X-TTS-Reason"), null);
  assert.equal(db.statements.some((sql) => /CREATE TABLE IF NOT EXISTS tts_usage/i.test(sql)), false);
});

test("returns 503 without a quota header when reserveCharacters throws, and 429 with quota only when the monthly cap is exhausted", async () => {
  globalThis.fetch = async () => assert.fail("must not call Google");

  const transientDb = createSqliteD1();
  const originalPrepare = transientDb.prepare.bind(transientDb);
  transientDb.prepare = (sql) => {
    if (String(sql).includes("INSERT INTO tts_usage")) {
      return {
        bind() {
          return this;
        },
        async first() {
          throw new Error("D1_ERROR: database is locked");
        }
      };
    }
    return originalPrepare(sql);
  };
  const transient = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(transientDb)
  });
  assert.equal(transient.status, 503);
  assert.equal(transient.headers.get("X-TTS-Reason"), null);

  const exhaustedDb = createSqliteD1();
  exhaustedDb.sqlite.prepare("INSERT INTO tts_usage (month, chars) VALUES (strftime('%Y-%m', 'now'), ?)").run(TTS_MONTHLY_CHAR_CAP);
  const exhausted = await onRequestPost({
    request: makeRequest({ text: "Hi" }),
    env: envWith(exhaustedDb)
  });
  assert.equal(exhausted.status, 429);
  assert.equal(exhausted.headers.get("X-TTS-Reason"), "quota");
});

async function speakingRateFor(body) {
  let speakingRate = null;
  globalThis.fetch = async (_url, options) => {
    speakingRate = JSON.parse(options.body).audioConfig.speakingRate;
    return googleSuccess();
  };
  const response = await onRequestPost({
    request: makeRequest(body),
    env: envWith(createSqliteD1())
  });
  assert.equal(response.status, 200);
  return speakingRate;
}

test("clamps optional Cloud TTS speakingRate into the free Neural2 range", () => {
  assert.equal(TTS_SPEAKING_RATE_DEFAULT, 0.95);
  assert.equal(TTS_SPEAKING_RATE_MIN, 0.7);
  assert.equal(TTS_SPEAKING_RATE_MAX, 1.2);
  assert.equal(clampTtsSpeakingRate(1.05), 1.05);
  assert.equal(clampTtsSpeakingRate(0.7), 0.7);
  assert.equal(clampTtsSpeakingRate(1.2), 1.2);
  assert.equal(clampTtsSpeakingRate(0.5), 0.7);
  assert.equal(clampTtsSpeakingRate(1.5), 1.2);
  assert.equal(clampTtsSpeakingRate(undefined), 0.95);
  assert.equal(clampTtsSpeakingRate(null), 0.95);
  assert.equal(clampTtsSpeakingRate("fast"), 0.95);
  assert.equal(clampTtsSpeakingRate(Number.NaN), 0.95);
});

test("passes a valid Cloud TTS rate through as audioConfig.speakingRate", async () => {
  assert.equal(await speakingRateFor({ text: "Good evening.", rate: 1.05 }), 1.05);
});

test("clamps out-of-range Cloud TTS rates before calling Google", async () => {
  assert.equal(await speakingRateFor({ text: "Good evening.", rate: 0.5 }), 0.7);
  assert.equal(await speakingRateFor({ text: "Good evening.", rate: 1.5 }), 1.2);
});

test("defaults missing or invalid Cloud TTS rates to 0.95", async () => {
  assert.equal(await speakingRateFor({ text: "Good evening." }), 0.95);
  assert.equal(await speakingRateFor({ text: "Good evening.", rate: "fast" }), 0.95);
  assert.equal(await speakingRateFor({ text: "Good evening.", rate: null }), 0.95);
});

test("dashboard sends the Voice Speed slider value as Cloud TTS rate", () => {
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const fetchCloud = main.slice(main.indexOf("async function fetchCloudTtsAudio("), main.indexOf("function canPrefetchCloudChunk("));
  assert.match(fetchCloud, /JSON\.stringify\(\{ text: chunk, rate: speechRate, pitch: speechPitch \}\)/);
});

test("does not permanently disable cloud voice on transient 503 TTS errors", () => {
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const failure = main.slice(main.indexOf("function handleCloudTtsFailure("), main.indexOf("function startCloudAudioAnalyser("));
  assert.doesNotMatch(failure, /response\.status === 503/);
  assert.doesNotMatch(failure, /if \(response\.status === 503\) cloudVoiceOff = true/);
  assert.match(failure, /response\.headers\.get\('X-TTS-Reason'\) === 'quota'/);
  assert.match(failure, /cloudVoiceOff = true/);
});

async function pitchFor(body) {
  let pitch = null;
  globalThis.fetch = async (_url, options) => {
    pitch = JSON.parse(options.body).audioConfig.pitch;
    return googleSuccess();
  };
  const response = await onRequestPost({
    request: makeRequest(body),
    env: envWith(createSqliteD1())
  });
  assert.equal(response.status, 200);
  return pitch;
}

test("maps Cloud TTS pitch around -2.0 at the default 0.88 slider value", () => {
  assert.equal(TTS_PITCH_DEFAULT, -2);
  assert.equal(TTS_PITCH_MIN, -6);
  assert.equal(TTS_PITCH_MAX, 4);
  assert.equal(mapTtsPitch(0.88), -2);
  assert.equal(mapTtsPitch(0.6), -5.36);
  assert.equal(mapTtsPitch(1.2), 1.84);
});

test("clamps mapped Cloud TTS pitch to [-6, 4]", () => {
  assert.equal(mapTtsPitch(0), TTS_PITCH_MIN);
  assert.equal(mapTtsPitch(0.1), TTS_PITCH_MIN);
  assert.equal(mapTtsPitch(2), TTS_PITCH_MAX);
  assert.equal(mapTtsPitch(9), TTS_PITCH_MAX);
  assert.ok(mapTtsPitch(0.6) >= TTS_PITCH_MIN && mapTtsPitch(0.6) <= TTS_PITCH_MAX);
  assert.ok(mapTtsPitch(1.2) >= TTS_PITCH_MIN && mapTtsPitch(1.2) <= TTS_PITCH_MAX);
});

test("defaults missing or invalid Cloud TTS pitch to -2.0", async () => {
  assert.equal(mapTtsPitch(undefined), -2);
  assert.equal(mapTtsPitch(null), -2);
  assert.equal(mapTtsPitch(""), -2);
  assert.equal(mapTtsPitch("high"), -2);
  assert.equal(mapTtsPitch(Number.NaN), -2);
  assert.equal(await pitchFor({ text: "Good evening." }), -2);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: "high" }), -2);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: null }), -2);
});

test("passes a mapped Cloud TTS pitch through as audioConfig.pitch", async () => {
  assert.equal(await pitchFor({ text: "Good evening.", pitch: 0.88 }), -2);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: 0.6 }), -5.36);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: 1.2 }), 1.84);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: 0 }), -6);
  assert.equal(await pitchFor({ text: "Good evening.", pitch: 2 }), 4);
});

test("dashboard sends the Voice Pitch slider, invalidates prefetch, and catches resume rejections", () => {
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const fetchCloud = main.slice(main.indexOf("async function fetchCloudTtsAudio("), main.indexOf("function canPrefetchCloudChunk("));
  assert.match(fetchCloud, /pitch: speechPitch/);
  const rateHandler = main.slice(main.indexOf("const voiceRateInput = $('voice-rate');"), main.indexOf("const voicePitchInput = $('voice-pitch');"));
  const pitchHandler = main.slice(main.indexOf("const voicePitchInput = $('voice-pitch');"), main.indexOf("bind('preview-voice'"));
  assert.match(rateHandler, /abortCloudPrefetch\(\)/);
  assert.match(pitchHandler, /abortCloudPrefetch\(\)/);
  assert.match(main, /cloudAudioContext\.resume\(\)\.catch\(\(\) => \{\}\)/);
});
