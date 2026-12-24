import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isAuthRequired } from "../lib/auth.js";
import { onRequestGet as healthGet } from "../functions/api/health.js";
import { onRequestPost as chatPost } from "../functions/api/chat.js";
import { onRequestDelete, onRequestGet as historyGet, onRequestPost as historyPost } from "../functions/api/history.js";
import { onRequestDelete as memoriesDelete, onRequestGet as memoriesGet, onRequestPost as memoriesPost } from "../functions/api/memories.js";
import { onRequestPost as selfImprovePost } from "../functions/api/self-improve.js";
import { createD1Mock } from "./d1-mock.js";

const PREVIEW_HOST = "preview.jarvis-assistant-e9l.pages.dev";
const PRODUCTION_HOST = "jarvis-assistant-e9l.pages.dev";
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function requestFor(url, { method = "GET", body, headers = {}, origin } = {}) {
  const resolvedOrigin = origin === undefined ? new URL(url).origin : origin;
  return new Request(url, {
    method,
    headers: {
      ...(resolvedOrigin ? { Origin: resolvedOrigin } : {}),
      "CF-Connecting-IP": "203.0.113.90",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
  });
}

function envWith({ requireAuth = "", password = "test-login-password", db = createD1Mock() } = {}) {
  return {
    GROQ_API_KEY: "test-groq-key",
    JARVIS_LOGIN_PASSWORD: password,
    JARVIS_REQUIRE_AUTH: requireAuth,
    JARVIS_DISPATCH_TOKEN: "dispatch-token",
    JARVIS_DB: db
  };
}

function groqSuccess(content = "Good evening, Sir.") {
  return new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

test("isAuthRequired is opt-in and stays off unless JARVIS_REQUIRE_AUTH is true", () => {
  assert.equal(isAuthRequired({}), false);
  assert.equal(isAuthRequired({ JARVIS_REQUIRE_AUTH: "" }), false);
  assert.equal(isAuthRequired({ JARVIS_REQUIRE_AUTH: "false" }), false);
  assert.equal(isAuthRequired({ JARVIS_REQUIRE_AUTH: " TRUE " }), true);
  assert.equal(isAuthRequired({ JARVIS_REQUIRE_AUTH: "true" }), true);
});

test("health reports authRequired false by default on production and preview", async () => {
  for (const host of [PREVIEW_HOST, PRODUCTION_HOST]) {
    const response = await healthGet({
      request: requestFor(`https://${host}/api/health`),
      env: envWith()
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok", service: "J.A.R.V.I.S.", authRequired: false });
  }

  const locked = await healthGet({
    request: requestFor(`https://${PRODUCTION_HOST}/api/health`),
    env: envWith({ requireAuth: "true" })
  });
  assert.deepEqual(await locked.json(), { status: "ok", service: "J.A.R.V.I.S.", authRequired: true });
});

test("production and preview chat, history, memories, and self-improve work without a password by default", async () => {
  const db = createD1Mock();
  const env = envWith({ db, password: "" });
  globalThis.fetch = async (url) => {
    if (new URL(String(url)).hostname === "api.groq.com") return groqSuccess("Open reply, Sir.");
    return new Response(null, { status: 204 });
  };

  for (const host of [PREVIEW_HOST, PRODUCTION_HOST]) {
    const chat = await chatPost({
      request: requestFor(`https://${host}/api/chat`, { method: "POST", body: { message: "Hello" } }),
      env
    });
    assert.equal(chat.status, 200);

    const history = await historyGet({
      request: requestFor(`https://${host}/api/history`),
      env
    });
    assert.equal(history.status, 200);

    const imported = await historyPost({
      request: requestFor(`https://${host}/api/history`, {
        method: "POST",
        body: { messages: [{ role: "user", content: "Local note" }] }
      }),
      env
    });
    assert.equal(imported.status, 200);

    const cleared = await onRequestDelete({
      request: requestFor(`https://${host}/api/history`, { method: "DELETE" }),
      env
    });
    assert.equal(cleared.status, 200);

    const memories = await memoriesGet({
      request: requestFor(`https://${host}/api/memories`),
      env
    });
    assert.equal(memories.status, 200);

    const savedMemory = await memoriesPost({
      request: requestFor(`https://${host}/api/memories`, {
        method: "POST",
        body: { memory: { id: "preview-memory", text: "Prefers concise answers", category: "preferences" } }
      }),
      env
    });
    assert.equal(savedMemory.status, 200);

    const clearedMemories = await memoriesDelete({
      request: requestFor(`https://${host}/api/memories?all=1`, { method: "DELETE" }),
      env
    });
    assert.equal(clearedMemories.status, 200);

    const lab = await selfImprovePost({
      request: requestFor(`https://${host}/api/self-improve`, {
        method: "POST",
        body: { request: "Improve the command interface" }
      }),
      env
    });
    assert.equal(lab.status, 202);
  }
});

test("open endpoints still reject missing or bad Origin and fail closed without D1", async () => {
  const env = envWith({ password: "" });
  globalThis.fetch = async () => groqSuccess();

  const missingChatOrigin = await chatPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/chat`, { method: "POST", body: { message: "Hello" }, origin: "" }),
    env
  });
  assert.equal(missingChatOrigin.status, 403);

  const badChatOrigin = await chatPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/chat`, {
      method: "POST",
      body: { message: "Hello" },
      origin: "https://attacker.example"
    }),
    env
  });
  assert.equal(badChatOrigin.status, 403);

  const missingHistoryOrigin = await historyPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/history`, {
      method: "POST",
      body: { messages: [{ role: "user", content: "Hello" }] },
      origin: ""
    }),
    env
  });
  assert.equal(missingHistoryOrigin.status, 403);

  const missingMemoriesOrigin = await memoriesPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/memories`, {
      method: "POST",
      body: { memory: { text: "Prefers concise answers" } },
      origin: ""
    }),
    env
  });
  assert.equal(missingMemoriesOrigin.status, 403);

  const missingDb = await chatPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/chat`, { method: "POST", body: { message: "Hello" } }),
    env: { ...env, JARVIS_DB: undefined }
  });
  assert.equal(missingDb.status, 503);
});

test("JARVIS_REQUIRE_AUTH restores fail-closed password checks", async () => {
  const env = envWith({ requireAuth: "true" });
  globalThis.fetch = async () => assert.fail("must not call any external service");

  const missingChatPassword = await chatPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/chat`, { method: "POST", body: { message: "Hello" } }),
    env
  });
  assert.equal(missingChatPassword.status, 401);

  const missingHistoryPassword = await historyGet({
    request: requestFor(`https://${PRODUCTION_HOST}/api/history`),
    env
  });
  assert.equal(missingHistoryPassword.status, 401);

  const missingMemoriesPassword = await memoriesGet({
    request: requestFor(`https://${PRODUCTION_HOST}/api/memories`),
    env
  });
  assert.equal(missingMemoriesPassword.status, 401);

  const unsetPassword = await chatPost({
    request: requestFor(`https://${PRODUCTION_HOST}/api/chat`, { method: "POST", body: { message: "Hello" } }),
    env: envWith({ requireAuth: "true", password: "" })
  });
  assert.equal(unsetPassword.status, 503);
});

test("lab recovers from a 401 by revealing the password fields and asking the user to retry", () => {
  const labJs = readFileSync(new URL("../public/lab.js", import.meta.url), "utf8");
  const labHtml = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");
  assert.match(labHtml, /id="password-fields"[^>]*hidden/);
  assert.match(labJs, /if \(response\.status === 401\)/);
  assert.match(labJs, /labAuthRequired = true/);
  assert.match(labJs, /passwordFields\.hidden = false/);
  assert.match(labJs, /passwordInput\.required = true/);
  assert.match(labJs, /passwordInput\.focus\(\)/);
  assert.match(labJs, /Authentication failed\. Enter the master password and try again\./);
  assert.doesNotMatch(labJs, /\.style\b/);
  assert.doesNotMatch(labHtml, /style=/);
});
