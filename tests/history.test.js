import test from "node:test";
import assert from "node:assert/strict";
import { onRequestDelete, onRequestGet, onRequestPost } from "../functions/api/history.js";
import { onRequestPost as chat } from "../functions/api/chat.js";
import { createMemoryDb } from "./memory-db.js";

const originalFetch = globalThis.fetch;

function makeRequest(path, { method = "GET", body, headers = {} } = {}) {
  return new Request(`https://jarvis.example${path}`, {
    method,
    headers: {
      Origin: "https://jarvis.example",
      Authorization: "Bearer test-login-password",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
  });
}

function envWith(db = createMemoryDb()) {
  return {
    GROQ_API_KEY: "test-groq-key",
    JARVIS_LOGIN_PASSWORD: "test-login-password",
    JARVIS_DB: db
  };
}

test.afterEach(() => { globalThis.fetch = originalFetch; });

test("history reads and writes require the chat login password", async () => {
  const env = envWith();
  const missing = await onRequestGet({
    request: makeRequest("/api/history", { headers: { Authorization: "" } }),
    env
  });
  assert.equal(missing.status, 401);

  const wrong = await onRequestPost({
    request: makeRequest("/api/history", {
      method: "POST",
      body: { messages: [{ role: "user", content: "Hello" }] },
      headers: { Authorization: "Bearer wrong-password" }
    }),
    env
  });
  assert.equal(wrong.status, 401);

  const deleted = await onRequestDelete({
    request: makeRequest("/api/history", { method: "DELETE", headers: { Authorization: "" } }),
    env
  });
  assert.equal(deleted.status, 401);
});

test("history endpoints fail closed without the login secret or D1", async () => {
  const missingPassword = await onRequestGet({
    request: makeRequest("/api/history"),
    env: { JARVIS_DB: createMemoryDb() }
  });
  assert.equal(missingPassword.status, 503);

  const missingDb = await onRequestGet({
    request: makeRequest("/api/history"),
    env: { JARVIS_LOGIN_PASSWORD: "test-login-password" }
  });
  assert.equal(missingDb.status, 503);
});

test("history rejects cross-origin reads", async () => {
  const response = await onRequestGet({
    request: makeRequest("/api/history", { headers: { Origin: "https://attacker.example" } }),
    env: envWith()
  });
  assert.equal(response.status, 403);
});

test("a successful chat turn saves the user message and assistant reply", async () => {
  const db = createMemoryDb();
  globalThis.fetch = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "Good evening, Sir." } }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
  }), { status: 200, headers: { "Content-Type": "application/json" } });

  const chatResponse = await chat({
    request: makeRequest("/api/chat", { method: "POST", body: { message: "Are you there?" } }),
    env: envWith(db)
  });
  assert.equal(chatResponse.status, 200);

  const historyResponse = await onRequestGet({ request: makeRequest("/api/history"), env: envWith(db) });
  assert.equal(historyResponse.status, 200);
  const payload = await historyResponse.json();
  assert.deepEqual(payload.messages.map((item) => ({ role: item.role, content: item.content })), [
    { role: "user", content: "Are you there?" },
    { role: "assistant", content: "Good evening, Sir." }
  ]);
});

test("failed chat turns are not stored", async () => {
  const db = createMemoryDb();
  globalThis.fetch = async () => new Response("nope", { status: 500 });
  const chatResponse = await chat({
    request: makeRequest("/api/chat", { method: "POST", body: { message: "Hello" } }),
    env: { JARVIS_LOGIN_PASSWORD: "test-login-password", JARVIS_DB: db }
  });
  assert.equal(chatResponse.status, 503);
  const historyResponse = await onRequestGet({ request: makeRequest("/api/history"), env: envWith(db) });
  assert.deepEqual((await historyResponse.json()).messages, []);
});

test("local history is imported once and later imports do not duplicate it", async () => {
  const db = createMemoryDb();
  const env = envWith(db);
  const local = {
    messages: [
      { role: "user", content: "Remember the briefing." },
      { role: "assistant", content: "I have the briefing, Sir." }
    ]
  };

  const first = await onRequestPost({
    request: makeRequest("/api/history", { method: "POST", body: local }),
    env
  });
  assert.equal(first.status, 200);
  const firstPayload = await first.json();
  assert.equal(firstPayload.imported, true);
  assert.equal(firstPayload.messages.length, 2);

  const second = await onRequestPost({
    request: makeRequest("/api/history", { method: "POST", body: local }),
    env
  });
  const secondPayload = await second.json();
  assert.equal(secondPayload.imported, false);
  assert.equal(secondPayload.messages.length, 2);
  assert.equal(db.messages.length, 2);
});

test("saved history can be cleared only after authentication", async () => {
  const db = createMemoryDb();
  const env = envWith(db);
  await onRequestPost({
    request: makeRequest("/api/history", {
      method: "POST",
      body: { messages: [{ role: "user", content: "Hello" }, { role: "assistant", content: "Good evening." }] }
    }),
    env
  });
  const cleared = await onRequestDelete({
    request: makeRequest("/api/history", { method: "DELETE" }),
    env
  });
  assert.equal(cleared.status, 200);
  const historyResponse = await onRequestGet({ request: makeRequest("/api/history"), env });
  assert.deepEqual((await historyResponse.json()).messages, []);
});
