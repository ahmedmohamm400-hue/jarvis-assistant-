import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { onRequestPost, TTS_MAX_CHARS, TTS_MONTHLY_CHAR_CAP } from "../functions/api/tts.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function applySql(db, relativePath) {
  db.exec(readFileSync(new URL(relativePath, import.meta.url), "utf8"));
}

function createSqliteD1() {
  const sqlite = new DatabaseSync(":memory:");
  applySql(sqlite, "../migrations/0001_memory_platform.sql");
  applySql(sqlite, "../migrations/0002_rate_limits.sql");
  applySql(sqlite, "../migrations/0005_tts_usage.sql");
  return {
    sqlite,
    prepare(sql) {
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
    return googleSuccess();
  };
  const db = createSqliteD1();
  const response = await onRequestPost({
    request: makeRequest({ text: "Good evening." }),
    env: envWith(db)
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  const audio = new Uint8Array(await response.arrayBuffer());
  assert.ok(audio.length > 0);
  assert.equal(googleCalls, 1);
  const row = db.sqlite.prepare("SELECT chars FROM tts_usage WHERE month = strftime('%Y-%m', 'now')").get();
  assert.equal(row.chars, "Good evening.".length);
});
