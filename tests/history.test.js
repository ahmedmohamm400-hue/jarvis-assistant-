import test, { afterEach } from "node:test";
import assert from "node:assert/strict";
import { onRequest, onRequestDelete, onRequestGet, onRequestPost } from "../functions/api/history.js";
import { onRequestPost as chat } from "../functions/api/chat.js";
import { onRequestPost as selfImprove } from "../functions/api/self-improve.js";
import { createD1Mock } from "./d1-mock.js";

const originalFetch = globalThis.fetch;

function makeRequest(path, { method = "GET", body, headers = {} } = {}) {
  return new Request(`https://jarvis.example${path}`, {
    method,
    headers: {
      Origin: "https://jarvis.example",
      Authorization: "Bearer test-login-password",
      "CF-Connecting-IP": "203.0.113.55",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
  });
}

function envWith(db = createD1Mock()) {
  return {
    GROQ_API_KEY: "test-groq-key",
    JARVIS_LOGIN_PASSWORD: "test-login-password",
    JARVIS_DB: db
  };
}

function groqSuccess(content = "Good evening, Sir.") {
  return new Response(JSON.stringify({
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
  }), { status: 200, headers: { "Content-Type": "application/json" } });
}

function dispatchHistory(request, requestEnv = envWith()) {
  const handlers = {
    GET: onRequestGet,
    POST: onRequestPost,
    DELETE: onRequestDelete
  };
  const handler = handlers[request.method] || onRequest;
  return handler({ request, env: requestEnv });
}

afterEach(() => { globalThis.fetch = originalFetch; });

test("history reads and writes work without a password when auth is not required", async () => {
  const env = envWith();
  const response = await onRequestGet({
    request: makeRequest("/api/history", { headers: { Authorization: "" } }),
    env
  });
  assert.equal(response.status, 200);
});

test("history reads and writes require the chat login password when auth is required", async () => {
  const env = { ...envWith(), JARVIS_REQUIRE_AUTH: "true" };
  const missing = await onRequestGet({
    request: makeRequest("/api/history", { headers: { Authorization: "" } }),
    env
  });
  assert.equal(missing.status, 401);
  assert.equal(missing.headers.get("Cache-Control"), "no-store, max-age=0");
  assert.equal(missing.headers.get("X-Content-Type-Options"), "nosniff");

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

test("history endpoints fail closed without D1, and without the login secret only when auth is required", async () => {
  const missingPasswordOpen = await onRequestGet({
    request: makeRequest("/api/history"),
    env: { JARVIS_DB: createD1Mock() }
  });
  assert.equal(missingPasswordOpen.status, 200);

  const missingPasswordLocked = await onRequestGet({
    request: makeRequest("/api/history"),
    env: { JARVIS_DB: createD1Mock(), JARVIS_REQUIRE_AUTH: "true" }
  });
  assert.equal(missingPasswordLocked.status, 503);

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

test("GET /api/history allows a missing Origin header and still rejects mismatched origins", async () => {
  const env = envWith();
  const missing = await onRequestGet({
    request: new Request("https://jarvis.example/api/history", {
      headers: {
        Authorization: "Bearer test-login-password",
        "CF-Connecting-IP": "203.0.113.55"
      }
    }),
    env
  });
  assert.equal(missing.status, 200);

  const mismatched = await onRequestGet({
    request: makeRequest("/api/history", { headers: { Origin: "https://attacker.example" } }),
    env
  });
  assert.equal(mismatched.status, 403);
});

test("POST and DELETE /api/history reject a missing Origin header", async () => {
  const env = envWith();
  const missingPost = await onRequestPost({
    request: new Request("https://jarvis.example/api/history", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-login-password",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.55"
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] })
    }),
    env
  });
  assert.equal(missingPost.status, 403);

  const missingDelete = await onRequestDelete({
    request: new Request("https://jarvis.example/api/history", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer test-login-password",
        "CF-Connecting-IP": "203.0.113.55"
      }
    }),
    env
  });
  assert.equal(missingDelete.status, 403);
});

test("history lockout triggers after repeated failed passwords", async () => {
  const db = createD1Mock();
  const env = { ...envWith(db), JARVIS_REQUIRE_AUTH: "true" };
  for (let index = 0; index < 5; index += 1) {
    const failed = await onRequestGet({
      request: makeRequest("/api/history", { headers: { Authorization: "Bearer wrong-password" } }),
      env
    });
    assert.equal(failed.status, 401);
  }
  const locked = await onRequestGet({
    request: makeRequest("/api/history"),
    env
  });
  assert.equal(locked.status, 429);
  assert.match((await locked.json()).error, /Too many failed attempts/);
});

test("failed logins on one endpoint count toward lockout on another", async () => {
  const db = createD1Mock();
  const env = {
    ...envWith(db),
    JARVIS_DISPATCH_TOKEN: "dispatch-token",
    JARVIS_REQUIRE_AUTH: "true"
  };
  globalThis.fetch = async () => assert.fail("must not dispatch or call chat providers after lockout");

  for (let index = 0; index < 3; index += 1) {
    const failedChat = await chat({
      request: makeRequest("/api/chat", {
        method: "POST",
        body: { message: "Hello" },
        headers: { Authorization: "Bearer wrong-password" }
      }),
      env
    });
    assert.equal(failedChat.status, 401);
  }
  for (let index = 0; index < 2; index += 1) {
    const failedHistory = await onRequestGet({
      request: makeRequest("/api/history", { headers: { Authorization: "Bearer wrong-password" } }),
      env
    });
    assert.equal(failedHistory.status, 401);
  }

  const lockedHistory = await onRequestGet({ request: makeRequest("/api/history"), env });
  assert.equal(lockedHistory.status, 429);

  const lockedChat = await chat({
    request: makeRequest("/api/chat", { method: "POST", body: { message: "Hello" } }),
    env
  });
  assert.equal(lockedChat.status, 429);

  const lockedSelfImprove = await selfImprove({
    request: new Request("https://jarvis.example/api/self-improve", {
      method: "POST",
      headers: {
        Origin: "https://jarvis.example",
        "Content-Type": "application/json",
        Authorization: "Bearer test-login-password",
        "CF-Connecting-IP": "203.0.113.55"
      },
      body: JSON.stringify({ request: "Improve the command interface" })
    }),
    env
  });
  assert.equal(lockedSelfImprove.status, 429);
  assert.equal(db.authAttempts.filter((row) => row.succeeded === 0 && String(row.ip_hash).startsWith("login:")).length, 5);
});

test("history rate limiter refuses requests when D1 is failing", async () => {
  const response = await onRequestGet({
    request: makeRequest("/api/history"),
    env: envWith(createD1Mock({ fail: true }))
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /temporarily unavailable/);
});

test("history rate limiter blocks excess traffic", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  for (let index = 0; index < 20; index += 1) {
    const response = await onRequestGet({ request: makeRequest("/api/history"), env });
    assert.equal(response.status, 200);
  }
  const limited = await onRequestGet({ request: makeRequest("/api/history"), env });
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /Too many requests/);
});

test("a successful chat turn saves the user message and assistant reply", async () => {
  const db = createD1Mock();
  globalThis.fetch = async () => groqSuccess();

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
  const db = createD1Mock();
  globalThis.fetch = async () => new Response("nope", { status: 500 });
  const chatResponse = await chat({
    request: makeRequest("/api/chat", { method: "POST", body: { message: "Hello" } }),
    env: { JARVIS_LOGIN_PASSWORD: "test-login-password", JARVIS_DB: db }
  });
  assert.equal(chatResponse.status, 503);
  const historyResponse = await onRequestGet({ request: makeRequest("/api/history"), env: envWith(db) });
  assert.deepEqual((await historyResponse.json()).messages, []);
});

test("chat still returns a reply when D1 history persistence fails", async () => {
  const db = createD1Mock({ failHistoryWrites: true });
  globalThis.fetch = async () => groqSuccess("History write failed, but chat continues.");
  const chatResponse = await chat({
    request: makeRequest("/api/chat", { method: "POST", body: { message: "Are you there?" } }),
    env: envWith(db)
  });
  assert.equal(chatResponse.status, 200);
  assert.equal((await chatResponse.json()).reply, "History write failed, but chat continues.");
});

test("local history is imported once and later imports do not duplicate it", async () => {
  const db = createD1Mock();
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

test("history import rejects oversized bodies and non-JSON requests", async () => {
  const env = envWith();
  const wrongType = await onRequestPost({
    request: makeRequest("/api/history", {
      method: "POST",
      body: { messages: [{ role: "user", content: "Hello" }] },
      headers: { "Content-Type": "text/plain" }
    }),
    env
  });
  assert.equal(wrongType.status, 415);

  const large = await onRequestPost({
    request: makeRequest("/api/history", {
      method: "POST",
      body: { messages: [{ role: "user", content: "x".repeat(25_000) }] }
    }),
    env
  });
  assert.equal(large.status, 413);
});

test("history reads honour a bounded limit query", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  await onRequestPost({
    request: makeRequest("/api/history", {
      method: "POST",
      body: {
        messages: [
          { role: "user", content: "One" },
          { role: "assistant", content: "Two" },
          { role: "user", content: "Three" },
          { role: "assistant", content: "Four" }
        ]
      }
    }),
    env
  });
  const limited = await onRequestGet({
    request: makeRequest("/api/history?limit=2"),
    env
  });
  const payload = await limited.json();
  assert.equal(payload.messages.length, 2);
  assert.deepEqual(payload.messages.map((item) => item.content), ["Three", "Four"]);

  const unbounded = await onRequestGet({
    request: makeRequest("/api/history?limit=9999"),
    env
  });
  assert.equal((await unbounded.json()).messages.length, 4);
});

test("saved history can be cleared only after authentication", async () => {
  const db = createD1Mock();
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

test("history hides unexpected D1 error details", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (String(sql).includes("conversation_messages") && String(sql).includes("SELECT id, role, content")) {
      return {
        bind() { return this; },
        async all() { throw new Error("secret d1 stack detail"); }
      };
    }
    return originalPrepare(sql);
  };
  const response = await onRequestGet({ request: makeRequest("/api/history"), env });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(payload.error, "The server could not complete the request.");
  assert.doesNotMatch(payload.error, /secret d1 stack detail/);
});

test("unsupported history methods return 405 JSON instead of falling through", async () => {
  for (const method of ["PUT", "PATCH", "HEAD", "OPTIONS"]) {
    const response = await dispatchHistory(new Request("https://jarvis.example/api/history", { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Content-Type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("Allow"), "GET, POST, DELETE");
    assert.equal(response.headers.get("Cache-Control"), "no-store, max-age=0");
    assert.equal(response.headers.get("X-Content-Type-Options"), "nosniff");
    assert.deepEqual(await response.json(), { error: "Method not allowed." });
  }
});

test("GET /api/history still uses onRequestGet rather than the 405 fallback", async () => {
  const response = await dispatchHistory(makeRequest("/api/history", { headers: { Authorization: "" } }));
  assert.equal(response.status, 200);
});
