import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { isOpenPreviewEnabled } from "../lib/auth.js";
import { onRequestGet as healthGet } from "../functions/api/health.js";
import { onRequestPost as chatPost } from "../functions/api/chat.js";
import { onRequestDelete, onRequestGet as historyGet, onRequestPost as historyPost } from "../functions/api/history.js";
import { onRequestPost as selfImprovePost } from "../functions/api/self-improve.js";
import { createD1Mock } from "./d1-mock.js";

const PREVIEW_HOST = "preview.jarvis-assistant-e9l.pages.dev";
const PRODUCTION_HOST = "jarvis-assistant-e9l.pages.dev";
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function previewUrl(path) {
  return `https://${PREVIEW_HOST}${path}`;
}

function productionUrl(path) {
  return `https://${PRODUCTION_HOST}${path}`;
}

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

function envWith({ hostFlag = "true", password = "test-login-password", db = createD1Mock() } = {}) {
  return {
    GROQ_API_KEY: "test-groq-key",
    JARVIS_LOGIN_PASSWORD: password,
    JARVIS_ALLOW_OPEN_PREVIEW: hostFlag,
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

test("isOpenPreviewEnabled requires the preview flag and exact preview hostname", () => {
  const previewRequest = requestFor(previewUrl("/api/health"));
  const productionRequest = requestFor(productionUrl("/api/health"));

  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "true" }, previewRequest), true);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: " TRUE " }, previewRequest), true);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "true" }, productionRequest), false);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "false" }, previewRequest), false);
  assert.equal(isOpenPreviewEnabled({}, previewRequest), false);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "true" }, requestFor("https://preview.jarvis-assistant-e9l.pages.dev.attacker.example/api/health")), false);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "true" }, requestFor("https://not-preview.jarvis-assistant-e9l.pages.dev/api/health")), false);
  assert.equal(isOpenPreviewEnabled({ JARVIS_ALLOW_OPEN_PREVIEW: "true" }, { url: "not-a-url" }), false);
});

test("open preview health reports authRequired false only on the preview host with the flag", async () => {
  const open = await healthGet({
    request: requestFor(previewUrl("/api/health")),
    env: envWith()
  });
  assert.equal(open.status, 200);
  assert.deepEqual(await open.json(), { status: "ok", service: "J.A.R.V.I.S.", authRequired: false });

  const production = await healthGet({
    request: requestFor(productionUrl("/api/health")),
    env: envWith()
  });
  assert.equal(production.status, 200);
  assert.deepEqual(await production.json(), { status: "ok", service: "J.A.R.V.I.S.", authRequired: true });

  const previewWithoutFlag = await healthGet({
    request: requestFor(previewUrl("/api/health")),
    env: envWith({ hostFlag: "" })
  });
  assert.equal(previewWithoutFlag.status, 200);
  assert.deepEqual(await previewWithoutFlag.json(), { status: "ok", service: "J.A.R.V.I.S.", authRequired: true });
});

test("open preview chat and history work without a password and keep Origin, rate-limit, and D1 fail-closed", async () => {
  const db = createD1Mock();
  const env = envWith({ db, password: "" });
  globalThis.fetch = async () => groqSuccess("Preview reply, Sir.");

  const chat = await chatPost({
    request: requestFor(previewUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env
  });
  assert.equal(chat.status, 200);
  assert.equal((await chat.json()).reply, "Preview reply, Sir.");

  const history = await historyGet({
    request: requestFor(previewUrl("/api/history")),
    env
  });
  assert.equal(history.status, 200);
  assert.deepEqual((await history.json()).messages.map((item) => item.content), ["Hello", "Preview reply, Sir."]);

  const imported = await historyPost({
    request: requestFor(previewUrl("/api/history"), {
      method: "POST",
      body: { messages: [{ role: "user", content: "Local note" }] }
    }),
    env
  });
  assert.equal(imported.status, 200);

  const cleared = await onRequestDelete({
    request: requestFor(previewUrl("/api/history"), { method: "DELETE" }),
    env
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await cleared.json()).messages, []);

  const missingChatOrigin = await chatPost({
    request: requestFor(previewUrl("/api/chat"), { method: "POST", body: { message: "Hello" }, origin: "" }),
    env
  });
  assert.equal(missingChatOrigin.status, 403);

  const badChatOrigin = await chatPost({
    request: requestFor(previewUrl("/api/chat"), {
      method: "POST",
      body: { message: "Hello" },
      origin: "https://attacker.example"
    }),
    env
  });
  assert.equal(badChatOrigin.status, 403);

  const missingHistoryOrigin = await historyPost({
    request: requestFor(previewUrl("/api/history"), {
      method: "POST",
      body: { messages: [{ role: "user", content: "Hello" }] },
      origin: ""
    }),
    env
  });
  assert.equal(missingHistoryOrigin.status, 403);

  const badHistoryOrigin = await historyGet({
    request: requestFor(previewUrl("/api/history"), { origin: "https://attacker.example" }),
    env
  });
  assert.equal(badHistoryOrigin.status, 403);

  const missingDb = await chatPost({
    request: requestFor(previewUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env: { ...env, JARVIS_DB: undefined }
  });
  assert.equal(missingDb.status, 503);

  const missingHistoryDb = await historyGet({
    request: requestFor(previewUrl("/api/history")),
    env: { ...env, JARVIS_DB: undefined }
  });
  assert.equal(missingHistoryDb.status, 503);
});

test("production stays password-protected even when JARVIS_ALLOW_OPEN_PREVIEW is true", async () => {
  const env = envWith();
  globalThis.fetch = async () => assert.fail("must not call any external service");

  const health = await healthGet({
    request: requestFor(productionUrl("/api/health")),
    env
  });
  assert.equal((await health.json()).authRequired, true);

  const missingChatPassword = await chatPost({
    request: requestFor(productionUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env
  });
  assert.equal(missingChatPassword.status, 401);

  const missingHistoryPassword = await historyGet({
    request: requestFor(productionUrl("/api/history")),
    env
  });
  assert.equal(missingHistoryPassword.status, 401);

  const unsetPassword = await chatPost({
    request: requestFor(productionUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env: envWith({ password: "" })
  });
  assert.equal(unsetPassword.status, 503);

  const unsetHistoryPassword = await historyGet({
    request: requestFor(productionUrl("/api/history")),
    env: envWith({ password: "" })
  });
  assert.equal(unsetHistoryPassword.status, 503);
});

test("preview without JARVIS_ALLOW_OPEN_PREVIEW stays fail-closed", async () => {
  const env = envWith({ hostFlag: "" });
  globalThis.fetch = async () => assert.fail("must not call any external service");

  const health = await healthGet({
    request: requestFor(previewUrl("/api/health")),
    env
  });
  assert.equal((await health.json()).authRequired, true);

  const missingChatPassword = await chatPost({
    request: requestFor(previewUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env
  });
  assert.equal(missingChatPassword.status, 401);

  const missingHistoryPassword = await historyGet({
    request: requestFor(previewUrl("/api/history")),
    env
  });
  assert.equal(missingHistoryPassword.status, 401);

  const unsetPassword = await chatPost({
    request: requestFor(previewUrl("/api/chat"), { method: "POST", body: { message: "Hello" } }),
    env: envWith({ hostFlag: "", password: "" })
  });
  assert.equal(unsetPassword.status, 503);
});

test("open preview does not bypass the self-improve password", async () => {
  globalThis.fetch = async () => assert.fail("must not dispatch without a password");
  const response = await selfImprovePost({
    request: requestFor(previewUrl("/api/self-improve"), {
      method: "POST",
      body: { request: "Improve the command interface" }
    }),
    env: envWith()
  });
  assert.equal(response.status, 401);
  assert.equal((await response.json()).error, "Authentication failed.");
});
