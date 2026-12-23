import test from "node:test";
import assert from "node:assert/strict";
import { getRateLimitStatus, isRateLimited } from "../lib/rate-limit.js";

function createDb({ fail = false, count = 0 } = {}) {
  return {
    prepare() {
      return {
        bind() { return this; },
        async first() {
          if (fail) throw new Error("d1 unavailable");
          return { total: count };
        },
        async run() {
          if (fail) throw new Error("d1 unavailable");
          return { success: true };
        }
      };
    }
  };
}

const request = new Request("https://jarvis.example/api/chat", {
  headers: { "CF-Connecting-IP": "203.0.113.10" }
});

test("rate limiter fails closed when the D1 binding is missing", async () => {
  assert.equal(await getRateLimitStatus({ request, env: {} }, "chat"), "unavailable");
  assert.equal(await isRateLimited({ request, env: {} }, "chat"), true);
});

test("rate limiter fails closed when D1 throws", async () => {
  const env = { JARVIS_DB: createDb({ fail: true }) };
  assert.equal(await getRateLimitStatus({ request, env }, "chat"), "unavailable");
  assert.equal(await isRateLimited({ request, env }, "chat"), true);
});

test("rate limiter allows requests under the limit and blocks excess traffic", async () => {
  assert.equal(await getRateLimitStatus({ request, env: { JARVIS_DB: createDb({ count: 0 }) } }, "chat"), "ok");
  assert.equal(await getRateLimitStatus({ request, env: { JARVIS_DB: createDb({ count: 20 }) } }, "chat"), "limited");
});
