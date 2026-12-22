import test from "node:test";
import assert from "node:assert/strict";
import { commandPrompts } from "../commands.js";

test("command library contains exactly 100 unique, runnable presets", () => {
  assert.equal(commandPrompts.length, 100);
  assert.equal(new Set(commandPrompts.map((item) => item.title)).size, 100);
  assert.ok(commandPrompts.every((item) => item.category && item.title && item.prompt.length > 30));
});

test("command library spans ten categories with ten commands each", () => {
  const counts = Object.groupBy(commandPrompts, (item) => item.category);
  assert.equal(Object.keys(counts).length, 10);
  for (const items of Object.values(counts)) assert.equal(items.length, 10);
});
