import test from "node:test";
import assert from "node:assert/strict";
import {
  AUTH_ATTEMPT_PRUNE_LIMIT,
  loginLockoutKey,
  pruneExpiredAuthAttempts,
  pruneExpiredAuthAttemptsGlobally,
  selfImproveQuotaKey
} from "../lib/auth.js";
import { pruneExpiredRateLimits, RATE_LIMIT_PRUNE_LIMIT } from "../lib/rate-limit.js";
import { createD1Mock } from "./d1-mock.js";

function hoursAgo(hours) {
  return new Date(Date.now() - hours * 60 * 60_000).toISOString().slice(0, 19).replace("T", " ");
}

test("login lockout and self-improve quota keys stay distinct", async () => {
  const request = new Request("https://jarvis.example/api/chat", {
    headers: { "CF-Connecting-IP": "203.0.113.10" }
  });
  const loginKey = await loginLockoutKey(request);
  const quotaKey = await selfImproveQuotaKey(request);
  assert.match(loginKey, /^login:[0-9a-f]{64}$/);
  assert.match(quotaKey, /^self-improve:[0-9a-f]{64}$/);
  assert.notEqual(loginKey, quotaKey);
});

test("auth pruning removes expired attempts for the current key and a bounded global batch", async () => {
  const db = createD1Mock();
  const expired = hoursAgo(30);
  const recent = hoursAgo(1);
  db.authAttempts.push(
    { rowid: 1, ip_hash: "login:aaa", succeeded: 0, attempted_at: expired },
    { rowid: 2, ip_hash: "login:aaa", succeeded: 0, attempted_at: recent },
    { rowid: 3, ip_hash: "login:bbb", succeeded: 0, attempted_at: expired }
  );
  await pruneExpiredAuthAttempts(db, "login:aaa");
  assert.deepEqual(db.authAttempts.map((row) => row.rowid), [2]);
});

test("global auth pruning deletes a bounded batch of attempts older than one day", async () => {
  const db = createD1Mock();
  const expired = hoursAgo(30);
  for (let index = 1; index <= AUTH_ATTEMPT_PRUNE_LIMIT + 5; index += 1) {
    db.authAttempts.push({
      rowid: index,
      ip_hash: `login:${index}`,
      succeeded: 0,
      attempted_at: expired
    });
  }
  db.authAttempts.push({
    rowid: 1000,
    ip_hash: "login:fresh",
    succeeded: 1,
    attempted_at: hoursAgo(1)
  });
  await pruneExpiredAuthAttemptsGlobally(db);
  assert.equal(db.authAttempts.filter((row) => row.attempted_at === expired).length, 5);
  assert.equal(db.authAttempts.some((row) => row.ip_hash === "login:fresh"), true);
  assert.equal(db.authAttempts.length, 6);
});

test("global rate-limit pruning deletes a bounded batch of rows older than one hour", async () => {
  const db = createD1Mock();
  for (let index = 1; index <= RATE_LIMIT_PRUNE_LIMIT + 3; index += 1) {
    db.rateLimits.set(`chat:${index}`, {
      window_id: "2026-12-23T00:00",
      request_count: 1,
      updated_at: hoursAgo(2)
    });
  }
  db.rateLimits.set("chat:fresh", {
    window_id: "2026-12-24T21:00",
    request_count: 2,
    updated_at: hoursAgo(0)
  });
  await pruneExpiredRateLimits(db);
  assert.equal(db.rateLimits.size, 4);
  assert.equal(db.rateLimits.has("chat:fresh"), true);
});
