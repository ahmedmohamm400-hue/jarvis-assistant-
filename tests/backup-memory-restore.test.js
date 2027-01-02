import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  backupHasMemoriesArray,
  planBackupMemorySync,
  REPLACE_SHARED_MEMORIES_CONFIRM
} from "../backup-utils.js";
import { mergeMemoriesByIdOrText } from "../memory-utils.js";
import {
  listMemories,
  mergeMemories,
  replaceMemories,
  upsertMemories
} from "../lib/memory-store.js";
import { onRequestPost } from "../functions/api/memories.js";
import { createD1Mock } from "./d1-mock.js";

const sampleMemory = {
  id: "mem-tea",
  text: "Prefers tea in the morning",
  category: "preferences",
  pinned: false,
  createdAt: 1_767_000_000_000
};

function makeRequest(body) {
  return new Request("https://jarvis.example/api/memories", {
    method: "POST",
    headers: {
      Origin: "https://jarvis.example",
      "Content-Type": "application/json",
      "CF-Connecting-IP": "203.0.113.77"
    },
    body: JSON.stringify(body)
  });
}

test("backup without memories keeps server memories untouched", async () => {
  const db = createD1Mock();
  await upsertMemories(db, sampleMemory);
  const before = await listMemories(db);

  for (const data of [{ notes: [] }, { memories: null }, { memories: "nope" }, { memories: { text: "x" } }]) {
    const plan = planBackupMemorySync(data);
    assert.equal(backupHasMemoriesArray(data), false);
    assert.equal(plan.sync, false);
    assert.equal(plan.replace, false);
    const skipped = await mergeMemories(db, data.memories);
    assert.equal(skipped.merged, false);
    const replaced = await replaceMemories(db, data.memories);
    assert.equal(replaced.replaced, false);
  }

  assert.deepEqual(await listMemories(db), before);
});

test("default merge adds new memories and dedupes by id or normalized text", async () => {
  const db = createD1Mock();
  await upsertMemories(db, [
    sampleMemory,
    { id: "mem-berlin", text: "Lives in Berlin", category: "personal", pinned: false, createdAt: 2 }
  ]);

  const plan = planBackupMemorySync({
    memories: [
      { id: "mem-tea", text: "Prefers tea in the morning", category: "preferences" },
      { id: "mem-new", text: "  prefers   TEA in the morning ", category: "preferences" },
      { id: "mem-work", text: "Works as a designer", category: "work" }
    ]
  });
  assert.equal(plan.sync, true);
  assert.equal(plan.replace, false);

  const merged = await mergeMemories(db, plan.memories);
  assert.equal(merged.merged, true);
  const texts = merged.memories.map((item) => item.text).sort();
  assert.deepEqual(texts, [
    "Lives in Berlin",
    "Prefers tea in the morning",
    "Works as a designer"
  ]);
  assert.equal(merged.memories.some((item) => item.id === "mem-berlin"), true);
  assert.equal(merged.memories.filter((item) => /prefers tea in the morning/i.test(item.text)).length, 1);

  const localMerged = mergeMemoriesByIdOrText(
    [{ id: "mem-tea", text: "Prefers tea in the morning" }],
    [
      { id: "mem-tea", text: "Prefers tea in the morning" },
      { id: "mem-dup", text: "prefers tea in the morning" },
      { id: "mem-work", text: "Works as a designer" }
    ]
  );
  assert.deepEqual(localMerged.map((item) => item.id), ["mem-tea", "mem-work"]);
});

test("explicit replace path requires confirmation", async () => {
  assert.match(REPLACE_SHARED_MEMORIES_CONFIRM, /shared memories synced across all devices will be replaced/i);

  const unconfirmed = planBackupMemorySync({ memories: [sampleMemory] }, { replaceConfirmed: false });
  assert.equal(unconfirmed.sync, true);
  assert.equal(unconfirmed.replace, false);

  const missingConfirm = planBackupMemorySync({ memories: [sampleMemory] });
  assert.equal(missingConfirm.replace, false);

  const confirmed = planBackupMemorySync({ memories: [sampleMemory] }, { replaceConfirmed: true });
  assert.equal(confirmed.replace, true);

  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const importHandler = js.slice(js.indexOf("bind('import-data-file', 'change'"), js.indexOf("bind('clear-data', 'click'"));
  assert.match(importHandler, /window\.confirm\(REPLACE_SHARED_MEMORIES_CONFIRM\)/);
  assert.match(importHandler, /replaceConfirmed: replaceSharedMemories/);
  assert.doesNotMatch(importHandler, /syncRestoredMemories\(Array\.isArray\(values\.memories\) \? values\.memories : \[\]\)/);

  const db = createD1Mock();
  const env = {
    JARVIS_LOGIN_PASSWORD: "test-login-password",
    JARVIS_DB: db
  };
  await upsertMemories(db, [
    sampleMemory,
    { id: "mem-berlin", text: "Lives in Berlin", category: "personal", pinned: false, createdAt: 2 }
  ]);

  const merged = await onRequestPost({
    request: makeRequest({ memories: [{ id: "mem-work", text: "Works as a designer", category: "work" }] }),
    env
  });
  assert.equal(merged.status, 200);
  assert.equal((await merged.json()).memories.length, 3);

  const replaced = await onRequestPost({
    request: makeRequest({
      replace: true,
      memories: [{ id: "mem-only", text: "Restored fact", category: "personal" }]
    }),
    env
  });
  assert.equal(replaced.status, 200);
  const payload = await replaced.json();
  assert.equal(payload.replaced, true);
  assert.deepEqual(payload.memories.map((item) => item.text), ["Restored fact"]);
});
