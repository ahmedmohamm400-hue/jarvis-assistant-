import test from "node:test";
import assert from "node:assert/strict";
import { onRequest, onRequestDelete, onRequestGet, onRequestPost } from "../functions/api/memories.js";
import {
  boundMemoryReadLimit,
  cleanMemoryBatch,
  cleanMemoryInput,
  listMemories,
  MAX_MEMORIES,
  OWNER_ID,
  replaceMemories,
  upsertMemories
} from "../lib/memory-store.js";
import { createD1Mock } from "./d1-mock.js";

function makeRequest(path, { method = "GET", body, headers = {} } = {}) {
  return new Request(`https://jarvis.example${path}`, {
    method,
    headers: {
      Origin: "https://jarvis.example",
      Authorization: "Bearer test-login-password",
      "CF-Connecting-IP": "203.0.113.77",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers
    },
    body: body === undefined ? undefined : (typeof body === "string" ? body : JSON.stringify(body))
  });
}

function envWith(db = createD1Mock()) {
  return {
    JARVIS_LOGIN_PASSWORD: "test-login-password",
    JARVIS_DB: db
  };
}

function dispatchMemories(request, requestEnv = envWith()) {
  const handlers = {
    GET: onRequestGet,
    POST: onRequestPost,
    DELETE: onRequestDelete
  };
  const handler = handlers[request.method] || onRequest;
  return handler({ request, env: requestEnv });
}

const sampleMemory = {
  id: "mem-tea",
  text: "Prefers tea in the morning",
  category: "preferences",
  pinned: false,
  createdAt: 1_767_000_000_000
};

test("memory reads and writes work without a password when auth is not required", async () => {
  const env = envWith();
  const created = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: sampleMemory },
      headers: { Authorization: "" }
    }),
    env
  });
  assert.equal(created.status, 200);
  const listed = await onRequestGet({
    request: makeRequest("/api/memories", { headers: { Authorization: "" } }),
    env
  });
  assert.equal(listed.status, 200);
  const payload = await listed.json();
  assert.equal(payload.memories.length, 1);
  assert.equal(payload.memories[0].text, sampleMemory.text);
  assert.equal(payload.memories[0].category, "preferences");
});

test("memory reads and writes require the chat login password when auth is required", async () => {
  const env = { ...envWith(), JARVIS_REQUIRE_AUTH: "true" };
  const missing = await onRequestGet({
    request: makeRequest("/api/memories", { headers: { Authorization: "" } }),
    env
  });
  assert.equal(missing.status, 401);

  const wrong = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: sampleMemory },
      headers: { Authorization: "Bearer wrong-password" }
    }),
    env
  });
  assert.equal(wrong.status, 401);

  const deleted = await onRequestDelete({
    request: makeRequest("/api/memories?all=1", { method: "DELETE", headers: { Authorization: "" } }),
    env
  });
  assert.equal(deleted.status, 401);
});

test("memory endpoints fail closed without D1, and without the login secret only when auth is required", async () => {
  const missingPasswordOpen = await onRequestGet({
    request: makeRequest("/api/memories"),
    env: { JARVIS_DB: createD1Mock() }
  });
  assert.equal(missingPasswordOpen.status, 200);

  const missingPasswordLocked = await onRequestGet({
    request: makeRequest("/api/memories"),
    env: { JARVIS_DB: createD1Mock(), JARVIS_REQUIRE_AUTH: "true" }
  });
  assert.equal(missingPasswordLocked.status, 503);

  const missingDb = await onRequestGet({
    request: makeRequest("/api/memories"),
    env: { JARVIS_LOGIN_PASSWORD: "test-login-password" }
  });
  assert.equal(missingDb.status, 503);
});

test("GET /api/memories allows a missing Origin header and still rejects mismatched origins", async () => {
  const env = envWith();
  const missing = await onRequestGet({
    request: new Request("https://jarvis.example/api/memories", {
      headers: {
        Authorization: "Bearer test-login-password",
        "CF-Connecting-IP": "203.0.113.77"
      }
    }),
    env
  });
  assert.equal(missing.status, 200);

  const mismatched = await onRequestGet({
    request: makeRequest("/api/memories", { headers: { Origin: "https://attacker.example" } }),
    env
  });
  assert.equal(mismatched.status, 403);
});

test("POST and DELETE /api/memories reject a missing Origin header", async () => {
  const env = envWith();
  const missingPost = await onRequestPost({
    request: new Request("https://jarvis.example/api/memories", {
      method: "POST",
      headers: {
        Authorization: "Bearer test-login-password",
        "Content-Type": "application/json",
        "CF-Connecting-IP": "203.0.113.77"
      },
      body: JSON.stringify({ memory: sampleMemory })
    }),
    env
  });
  assert.equal(missingPost.status, 403);

  const missingDelete = await onRequestDelete({
    request: new Request("https://jarvis.example/api/memories?all=1", {
      method: "DELETE",
      headers: {
        Authorization: "Bearer test-login-password",
        "CF-Connecting-IP": "203.0.113.77"
      }
    }),
    env
  });
  assert.equal(missingDelete.status, 403);
});

test("memory rate limiter refuses requests when D1 is failing", async () => {
  const response = await onRequestGet({
    request: makeRequest("/api/memories"),
    env: envWith(createD1Mock({ fail: true }))
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /temporarily unavailable/);
});

test("memory rate limiter blocks excess traffic", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  for (let index = 0; index < 20; index += 1) {
    const response = await onRequestGet({ request: makeRequest("/api/memories"), env });
    assert.equal(response.status, 200);
  }
  const limited = await onRequestGet({ request: makeRequest("/api/memories"), env });
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /Too many requests/);
});

test("POST /api/memories upserts one memory and a bounded import batch through db.batch", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  const created = await onRequestPost({
    request: makeRequest("/api/memories", { method: "POST", body: { memory: sampleMemory } }),
    env
  });
  assert.equal(created.status, 200);
  assert.equal(db.batchCalls, 1);
  assert.equal(db.memories[0].owner_id, OWNER_ID);

  const updated = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: { ...sampleMemory, text: "Prefers tea in the morning", pinned: true } }
    }),
    env
  });
  assert.equal(updated.status, 200);
  const updatedPayload = await updated.json();
  assert.equal(updatedPayload.memories[0].pinned, true);

  const imported = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        importLocal: true,
        memories: [
          { id: "mem-local", text: "Lives in Berlin", category: "personal", pinned: false, createdAt: 2 }
        ]
      }
    }),
    env
  });
  const importedPayload = await imported.json();
  assert.equal(importedPayload.imported, false);
  assert.equal(importedPayload.memories.length, 1);
});

test("local memories import once into an empty vault and stay isolated to the primary owner", async () => {
  const db = createD1Mock();
  db.memories.push({
    id: "other-owner",
    owner_id: "someone-else",
    category: "knowledge",
    content: "Should stay hidden",
    canonical_hash: "abc",
    metadata_json: "{}",
    pinned: 0,
    created_at: "2026-12-24T00:00:00.000Z",
    updated_at: "2026-12-24 00:00:00",
    deleted_at: null,
    rowid: 99
  });
  const env = envWith(db);
  const first = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        importLocal: true,
        memories: [
          { id: "mem-1", text: "My name is Ahmed", category: "personal" },
          { id: "mem-2", text: "Works as a designer", category: "work" }
        ]
      }
    }),
    env
  });
  assert.equal(first.status, 200);
  const firstPayload = await first.json();
  assert.equal(firstPayload.imported, true);
  assert.equal(firstPayload.memories.length, 2);
  assert.equal(firstPayload.memories.every((item) => item.id !== "other-owner"), true);

  const listed = await onRequestGet({ request: makeRequest("/api/memories"), env });
  const listedPayload = await listed.json();
  assert.deepEqual(listedPayload.memories.map((item) => item.text).sort(), [
    "My name is Ahmed",
    "Works as a designer"
  ]);
  assert.equal(db.memories.some((item) => item.owner_id === "someone-else"), true);
});

test("DELETE /api/memories removes one memory or clears the primary vault", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        memories: [
          { id: "keep-me", text: "Keep this fact", category: "general" },
          { id: "drop-me", text: "Drop this fact", category: "general" }
        ]
      }
    }),
    env
  });

  const removed = await onRequestDelete({
    request: makeRequest("/api/memories?id=drop-me", { method: "DELETE" }),
    env
  });
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).memories.map((item) => item.id), ["keep-me"]);

  const bodyDelete = await onRequestDelete({
    request: makeRequest("/api/memories", { method: "DELETE", body: { id: "keep-me" } }),
    env
  });
  assert.equal(bodyDelete.status, 200);
  assert.deepEqual((await bodyDelete.json()).memories, []);

  await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: { id: "again", text: "Temporary fact", category: "general" } }
    }),
    env
  });
  const cleared = await onRequestDelete({
    request: makeRequest("/api/memories", { method: "DELETE", body: { clearAll: true } }),
    env
  });
  assert.equal(cleared.status, 200);
  assert.deepEqual((await cleared.json()).memories, []);
  assert.equal(db.memories.filter((item) => item.owner_id === OWNER_ID).length, 0);
  const listed = await onRequestGet({ request: makeRequest("/api/memories"), env });
  assert.deepEqual((await listed.json()).memories, []);
});

test("memory writes reject invalid, oversized, and over-cap payloads", async () => {
  const env = envWith();
  const wrongType = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: sampleMemory },
      headers: { "Content-Type": "text/plain" }
    }),
    env
  });
  assert.equal(wrongType.status, 415);

  const empty = await onRequestPost({
    request: makeRequest("/api/memories", { method: "POST", body: { memory: { text: "   " } } }),
    env
  });
  assert.equal(empty.status, 400);

  const large = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { memory: { text: "x".repeat(100_000) } }
    }),
    env
  });
  assert.equal(large.status, 413);

  const missingDeleteTarget = await onRequestDelete({
    request: makeRequest("/api/memories", { method: "DELETE" }),
    env
  });
  assert.equal(missingDeleteTarget.status, 400);
});

test("memory reads honour a bounded limit query and hide unexpected D1 details", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        memories: [
          { id: "one", text: "First fact", category: "general" },
          { id: "two", text: "Second fact", category: "general" },
          { id: "three", text: "Third fact", category: "general" }
        ]
      }
    }),
    env
  });
  const limited = await onRequestGet({ request: makeRequest("/api/memories?limit=2"), env });
  assert.equal((await limited.json()).memories.length, 2);

  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    if (String(sql).includes("FROM memories") && String(sql).includes("ORDER BY")) {
      return {
        bind() { return this; },
        async all() { throw new Error("secret d1 stack detail"); }
      };
    }
    return originalPrepare(sql);
  };
  const response = await onRequestGet({ request: makeRequest("/api/memories"), env });
  const payload = await response.json();
  assert.equal(response.status, 500);
  assert.equal(payload.error, "The server could not complete the request.");
  assert.doesNotMatch(payload.error, /secret d1 stack detail/);
});

test("unsupported memory methods return 405 JSON instead of falling through", async () => {
  for (const method of ["PUT", "PATCH", "HEAD", "OPTIONS"]) {
    const response = await dispatchMemories(new Request("https://jarvis.example/api/memories", { method }));
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("Allow"), "GET, POST, DELETE");
    assert.deepEqual(await response.json(), { error: "Method not allowed." });
  }
});

test("memory store sanitises input, bounds reads, and writes through db.batch", async () => {
  assert.equal(cleanMemoryInput({ text: "  Keep this  ", category: "nope" }).category, "general");
  assert.equal(cleanMemoryBatch([{ text: "One" }, { text: "one" }, { text: "" }]).length, 1);
  assert.equal(boundMemoryReadLimit("2"), 2);
  assert.equal(boundMemoryReadLimit(9999), MAX_MEMORIES);

  const db = createD1Mock();
  const saved = await upsertMemories(db, sampleMemory);
  assert.equal(saved.memories.length, 1);
  assert.equal(db.batchCalls, 1);
  assert.equal((await listMemories(db))[0].id, sampleMemory.id);
});

test("POST /api/memories with replace atomically clears and inserts in one D1 batch", async () => {
  const db = createD1Mock();
  const env = envWith(db);
  await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        memories: [
          { id: "old-1", text: "Old fact one", category: "general" },
          { id: "old-2", text: "Old fact two", category: "work" }
        ]
      }
    }),
    env
  });
  db.memories.push({
    id: "other-owner",
    owner_id: "someone-else",
    category: "knowledge",
    content: "Should stay hidden",
    canonical_hash: "abc",
    metadata_json: "{}",
    pinned: 0,
    created_at: "2026-12-24T00:00:00.000Z",
    updated_at: "2026-12-24 00:00:00",
    deleted_at: null,
    rowid: 99
  });
  const beforeBatch = db.batchCalls;
  const replaced = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: {
        replace: true,
        memories: [
          { id: "new-1", text: "Restored fact", category: "personal", pinned: true, createdAt: 3 }
        ]
      }
    }),
    env
  });
  assert.equal(replaced.status, 200);
  const payload = await replaced.json();
  assert.equal(payload.replaced, true);
  assert.deepEqual(payload.memories.map((item) => item.text), ["Restored fact"]);
  assert.equal(payload.memories[0].pinned, true);
  assert.equal(db.batchCalls, beforeBatch + 1);
  assert.equal(db.memories.filter((item) => item.owner_id === OWNER_ID).map((item) => item.id).join(","), "new-1");
  assert.equal(db.memories.some((item) => item.owner_id === "someone-else"), true);

  const emptied = await onRequestPost({
    request: makeRequest("/api/memories", {
      method: "POST",
      body: { replace: true, memories: [] }
    }),
    env
  });
  assert.equal(emptied.status, 200);
  assert.deepEqual((await emptied.json()).memories, []);
});

test("replaceMemories writes the clear and inserts through a single db.batch", async () => {
  const db = createD1Mock();
  await upsertMemories(db, sampleMemory);
  const before = db.batchCalls;
  const replaced = await replaceMemories(db, [
    { id: "mem-berlin", text: "Lives in Berlin", category: "personal", pinned: false, createdAt: 2 }
  ]);
  assert.equal(replaced.replaced, true);
  assert.equal(db.batchCalls, before + 1);
  assert.deepEqual(replaced.memories.map((item) => item.text), ["Lives in Berlin"]);
});

test("upsertMemories loads existing active rows with a single SELECT", async () => {
  const db = createD1Mock();
  await upsertMemories(db, [
    sampleMemory,
    { id: "mem-berlin", text: "Lives in Berlin", category: "personal", pinned: false, createdAt: 2 }
  ]);

  const statements = [];
  const originalPrepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    statements.push(String(sql));
    return originalPrepare(sql);
  };

  const saved = await upsertMemories(db, [
    { ...sampleMemory, pinned: true },
    { id: "mem-berlin", text: "Lives in Berlin", category: "personal", pinned: true, createdAt: 2 },
    { id: "mem-work", text: "Works as a designer", category: "work", pinned: false, createdAt: 3 }
  ]);
  assert.equal(saved.memories.length, 3);

  const memoryReads = statements.filter((sql) => sql.includes("FROM memories") && sql.trimStart().startsWith("SELECT"));
  const indexReads = memoryReads.filter((sql) => sql.includes("SELECT id, canonical_hash FROM memories"));
  const perRowReads = memoryReads.filter((sql) => sql.includes("WHERE id = ?") || sql.includes("canonical_hash = ?"));
  const countReads = memoryReads.filter((sql) => sql.includes("COUNT(*) AS total FROM memories"));
  assert.equal(indexReads.length, 1);
  assert.match(indexReads[0], /owner_id = \? AND deleted_at IS NULL/);
  assert.match(indexReads[0], /LIMIT \?/);
  assert.equal(perRowReads.length, 0);
  assert.equal(countReads.length, 0);
  assert.equal(memoryReads.filter((sql) => sql.includes("ORDER BY")).length, 1);
});
