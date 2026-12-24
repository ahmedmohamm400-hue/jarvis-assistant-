import test from "node:test";
import assert from "node:assert/strict";
import {
  getRateLimitStatus,
  isRateLimited,
  pruneExpiredRateLimits,
  RATE_LIMIT_PRUNE_SAMPLE_RATE,
  shouldSampleRateLimitPrune
} from "../lib/rate-limit.js";
import { createD1Mock } from "./d1-mock.js";

const request = new Request("https://jarvis.example/api/chat", {
  headers: { "CF-Connecting-IP": "203.0.113.10" }
});

test("rate limiter fails closed when the D1 binding is missing", async () => {
  assert.equal(await getRateLimitStatus({ request, env: {} }, "chat"), "unavailable");
  assert.equal(await isRateLimited({ request, env: {} }, "chat"), true);
});

test("rate limiter fails closed when D1 throws", async () => {
  const env = { JARVIS_DB: createD1Mock({ fail: true }) };
  assert.equal(await getRateLimitStatus({ request, env }, "chat"), "unavailable");
  assert.equal(await isRateLimited({ request, env }, "chat"), true);
});

test("rate limiter allows requests under the limit and blocks excess traffic", async () => {
  const db = createD1Mock();
  const env = { JARVIS_DB: db };
  for (let index = 0; index < 20; index += 1) {
    assert.equal(await getRateLimitStatus({ request, env }, "chat"), "ok");
  }
  assert.equal(await getRateLimitStatus({ request, env }, "chat"), "limited");
});

test("rate limiter counts concurrent requests atomically", async () => {
  const db = createD1Mock();
  const env = { JARVIS_DB: db };
  const results = await Promise.all(Array.from({ length: 25 }, () => getRateLimitStatus({ request, env }, "chat", 20)));
  assert.equal(results.filter((status) => status === "ok").length, 20);
  assert.equal(results.filter((status) => status === "limited").length, 5);
  assert.equal(db.authAttempts.length, 0);
});

test("rate limiter prunes expired rows without dropping the current window", async () => {
  const db = createD1Mock();
  db.rateLimits.set("chat:stale", {
    window_id: "2020-01-01T00:00",
    request_count: 4,
    updated_at: "2020-01-01 00:00:00"
  });
  const env = { JARVIS_DB: db };
  assert.equal(await getRateLimitStatus({ request, env, random: () => 0 }, "chat"), "ok");
  assert.equal(db.rateLimits.has("chat:stale"), false);
  assert.equal(db.rateLimits.size, 1);
  await pruneExpiredRateLimits(db);
  assert.equal(db.rateLimits.size, 1);
});

test("rate limiter still allows a request when expiry pruning throws", async () => {
  const db = createD1Mock({ failPrune: true });
  const env = { JARVIS_DB: db };
  assert.equal(await getRateLimitStatus({ request, env, random: () => 0 }, "chat"), "ok");
  assert.equal(db.rateLimits.size, 1);
});

test("rate limiter samples global expiry pruning instead of running it on every request", async () => {
  assert.equal(RATE_LIMIT_PRUNE_SAMPLE_RATE, 0.1);
  assert.equal(shouldSampleRateLimitPrune(() => 0.09), true);
  assert.equal(shouldSampleRateLimitPrune(() => 0.1), false);
  assert.equal(shouldSampleRateLimitPrune(() => 0.99), false);

  const db = createD1Mock();
  db.rateLimits.set("chat:stale", {
    window_id: "2020-01-01T00:00",
    request_count: 4,
    updated_at: "2020-01-01 00:00:00"
  });
  const env = { JARVIS_DB: db };
  assert.equal(await getRateLimitStatus({ request, env, random: () => 0.99 }, "chat"), "ok");
  assert.equal(db.rateLimits.has("chat:stale"), true);
  assert.equal(await getRateLimitStatus({ request, env, random: () => 0 }, "chat"), "ok");
  assert.equal(db.rateLimits.has("chat:stale"), false);
});
