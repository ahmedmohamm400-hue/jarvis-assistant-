import test from "node:test";
import assert from "node:assert/strict";
import { getSpeechTranscript } from "../voice-utils.js";

test("combines all speech result segments into one command", () => {
  const results = [
    [{ transcript: "Jarvis, " }],
    [{ transcript: "what is the weather " }],
    [{ transcript: "in Oldenburg?" }]
  ];
  assert.equal(getSpeechTranscript(results), "Jarvis, what is the weather in Oldenburg?");
});

test("preserves earlier segments when only later results change", () => {
  const results = [
    [{ transcript: "Please " }],
    [{ transcript: "create a reminder " }],
    [{ transcript: "for tomorrow." }]
  ];
  assert.equal(getSpeechTranscript(results), "Please create a reminder for tomorrow.");
});

test("handles interim and empty speech results safely", () => {
  assert.equal(getSpeechTranscript([[{ transcript: "  hello " }], [], [{ transcript: " there  " }]]), "hello there");
  assert.equal(getSpeechTranscript([]), "");
  assert.equal(getSpeechTranscript(null), "");
});
