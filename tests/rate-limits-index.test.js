import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const migrationsDir = new URL("../migrations/", import.meta.url);
const migrationName = "0004_rate_limits_index.sql";
const migrationUrl = new URL(migrationName, migrationsDir);
const indexName = "rate_limits_updated_at";

function applySqlFiles(db, files) {
  for (const file of files) {
    db.exec(readFileSync(new URL(file, migrationsDir), "utf8"));
  }
}

test("rate limits index migration follows the sequential naming convention", () => {
  const files = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  assert.equal(existsSync(migrationUrl), true);
  assert.ok(files.includes("0001_memory_platform.sql"));
  assert.ok(files.includes("0002_rate_limits.sql"));
  assert.ok(files.includes("0003_conversation_messages_index.sql"));
  assert.ok(files.includes(migrationName));
  files.forEach((name, index) => {
    assert.match(name, /^\d{4}_[a-z0-9_]+\.sql$/);
    assert.equal(name.slice(0, 4), String(index + 1).padStart(4, "0"));
  });
});

test("rate limits index migration is idempotent and indexes updated_at", () => {
  const sql = readFileSync(migrationUrl, "utf8");
  assert.match(sql, /CREATE INDEX IF NOT EXISTS\s+rate_limits_updated_at\s+ON\s+rate_limits\s*\(\s*updated_at\s*\)/i);
  assert.doesNotMatch(sql, /DROP\s+(TABLE|INDEX)/i);

  const baseSchema = readFileSync(new URL("0002_rate_limits.sql", migrationsDir), "utf8");
  assert.match(baseSchema, /CREATE INDEX IF NOT EXISTS\s+rate_limits_updated_at\s+ON\s+rate_limits\s*\(\s*updated_at\s*\)/i);
});

test("rate limits index migration applies cleanly and can be re-run", () => {
  const db = new DatabaseSync(":memory:");
  applySqlFiles(db, [
    "0001_memory_platform.sql",
    "0002_rate_limits.sql",
    "0003_conversation_messages_index.sql",
    migrationName,
    migrationName
  ]);

  const stored = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").get(indexName);
  assert.ok(stored?.sql);
  assert.match(stored.sql, /rate_limits/);
  assert.match(stored.sql, /updated_at/);

  const columns = db.prepare(`PRAGMA index_xinfo(${indexName})`).all()
    .filter((column) => column.key === 1)
    .map((column) => column.name);
  assert.deepEqual(columns, ["updated_at"]);

  db.prepare(
    "INSERT INTO rate_limits (rate_key, window_id, request_count, updated_at) VALUES (?, ?, ?, ?)"
  ).run("chat:abc", "2026-12-24T22:00", 1, "2026-12-24 22:00:00");

  const expired = db.prepare(
    "SELECT rate_key FROM rate_limits WHERE updated_at < datetime('now', '-1 hour')"
  ).all();
  assert.equal(Array.isArray(expired), true);
});
