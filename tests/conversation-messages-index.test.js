import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrationName = "0003_conversation_messages_index.sql";
const migrationUrl = new URL(migrationName, migrationsDir);
const indexName = "messages_conversation_owner_created";

function migrationSql() {
  return readFileSync(migrationUrl, "utf8");
}

function applySqlFiles(db, files) {
  for (const file of files) {
    db.exec(readFileSync(new URL(file, migrationsDir), "utf8"));
  }
}

test("conversation messages index migration follows the sequential naming convention", () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  assert.equal(existsSync(migrationUrl), true);
  assert.ok(files.includes("0001_memory_platform.sql"));
  assert.ok(files.includes("0002_rate_limits.sql"));
  assert.ok(files.includes(migrationName));
  files.forEach((name, index) => {
    assert.match(name, /^\d{4}_[a-z0-9_]+\.sql$/);
    assert.equal(name.slice(0, 4), String(index + 1).padStart(4, "0"));
  });
});

test("conversation messages index migration is idempotent and defines the composite index", () => {
  const sql = migrationSql();
  assert.match(sql, /CREATE INDEX IF NOT EXISTS\s+messages_conversation_owner_created/i);
  assert.match(
    sql,
    /ON conversation_messages\s*\(\s*conversation_id\s*,\s*owner_id\s*,\s*created_at\s+DESC\s*\)/i
  );
  assert.doesNotMatch(sql, /DROP\s+(TABLE|INDEX)/i);
});

test("conversation messages index migration applies cleanly and can be re-run", () => {
  const db = new DatabaseSync(":memory:");
  applySqlFiles(db, [
    "0001_memory_platform.sql",
    "0002_rate_limits.sql",
    migrationName,
    migrationName
  ]);

  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(indexName);
  assert.ok(stored?.sql);
  assert.match(stored.sql, /conversation_messages/);
  assert.match(stored.sql, /conversation_id/);
  assert.match(stored.sql, /owner_id/);
  assert.match(stored.sql, /created_at DESC/);

  const columns = db.prepare(`PRAGMA index_xinfo(${indexName})`).all()
    .filter((column) => column.key === 1)
    .map((column) => ({ name: column.name, desc: column.desc }));
  assert.deepEqual(columns, [
    { name: "conversation_id", desc: 0 },
    { name: "owner_id", desc: 0 },
    { name: "created_at", desc: 1 }
  ]);

  db.prepare(
    "INSERT INTO conversations (id, owner_id, title) VALUES (?, ?, ?)"
  ).run("primary-default", "primary", "J.A.R.V.I.S. conversation");
  db.prepare(
    `INSERT INTO conversation_messages
      (id, conversation_id, owner_id, client_message_id, role, content)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run("msg-1", "primary-default", "primary", "turn:1:user", "user", "Status report.");

  const listed = db.prepare(
    `SELECT id FROM conversation_messages
     WHERE conversation_id = ? AND owner_id = ?
     ORDER BY created_at DESC, rowid DESC
     LIMIT ?`
  ).all("primary-default", "primary", 100);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].id, "msg-1");
});
