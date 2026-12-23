import test from "node:test";
import assert from "node:assert/strict";
import { onRequestPost } from "../functions/api/tts.js";

const makeRequest = (body, headers = {}) => new Request("https://jarvis.example/api/tts", {
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body
});

test("speech endpoint rejects cross-origin requests", async () => {
  const response = await onRequestPost({
    request: makeRequest(JSON.stringify({ text: "Hello" }), { Origin: "https://attacker.example" }),
    env: { ELEVENLABS_API_KEY: "test" }
  });
  assert.equal(response.status, 403);
});

test("speech endpoint rejects malformed and empty requests", async () => {
  const malformed = await onRequestPost({ request: makeRequest("{"), env: { ELEVENLABS_API_KEY: "test" } });
  assert.equal(malformed.status, 400);
  const empty = await onRequestPost({ request: makeRequest(JSON.stringify({ text: " " })), env: { ELEVENLABS_API_KEY: "test" } });
  assert.equal(empty.status, 400);
});

test("speech endpoint requires a server-side ElevenLabs key", async () => {
  const response = await onRequestPost({ request: makeRequest(JSON.stringify({ text: "Good evening, Sir." })), env: {} });
  assert.equal(response.status, 503);
});

test("speech endpoint returns audio and keeps credentials server-side", async (context) => {
  const originalFetch = globalThis.fetch;
  let outbound;
  globalThis.fetch = async (url, options) => {
    outbound = { url: String(url), options };
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  context.after(() => { globalThis.fetch = originalFetch; });

  const response = await onRequestPost({
    request: makeRequest(JSON.stringify({ text: "Good evening, Sir." }), { Origin: "https://jarvis.example" }),
    env: { ELEVENLABS_API_KEY: "server-only-test-key" }
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "audio/mpeg");
  assert.deepEqual([...new Uint8Array(await response.arrayBuffer())], [1, 2, 3]);
  assert.match(outbound.url, /JBFqnCBsd6RMkjVDRZzb/);
  assert.equal(outbound.options.headers["xi-api-key"], "server-only-test-key");
  assert.equal(JSON.parse(outbound.options.body).model_id, "eleven_turbo_v2_5");
});

test("speech endpoint uses the configured ElevenLabs voice ID", async (context) => {
  const originalFetch = globalThis.fetch;
  let outboundUrl = "";
  globalThis.fetch = async (url) => {
    outboundUrl = String(url);
    return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "Content-Type": "audio/mpeg" } });
  };
  context.after(() => { globalThis.fetch = originalFetch; });

  const response = await onRequestPost({
    request: makeRequest(JSON.stringify({ text: "Hello" })),
    env: { ELEVENLABS_API_KEY: "server-only-test-key", ELEVENLABS_VOICE_ID: "jarvis_custom_voice" }
  });
  assert.equal(response.status, 200);
  assert.match(outboundUrl, /jarvis_custom_voice/);
});

test("speech endpoint rejects malformed voice IDs and non-audio provider responses", async (context) => {
  const invalidVoice = await onRequestPost({
    request: makeRequest(JSON.stringify({ text: "Hello" })),
    env: { ELEVENLABS_API_KEY: "server-only-test-key", ELEVENLABS_VOICE_ID: "invalid/voice" }
  });
  assert.equal(invalidVoice.status, 500);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "not audio" }), {
    status: 200,
    headers: { "Content-Type": "application/json" }
  });
  context.after(() => { globalThis.fetch = originalFetch; });
  const invalidAudio = await onRequestPost({
    request: makeRequest(JSON.stringify({ text: "Hello" })),
    env: { ELEVENLABS_API_KEY: "server-only-test-key" }
  });
  assert.equal(invalidAudio.status, 502);
});
