import test from "node:test";
import assert from "node:assert/strict";
import { getSpeechTranscript, isStopSpeechCommand } from "../voice-utils.js";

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

test("recognizes direct speech interruption commands without matching ordinary conversation", () => {
  assert.equal(isStopSpeechCommand("Stop."), true);
  assert.equal(isStopSpeechCommand("Hey Jarvis, stop talking please"), true);
  assert.equal(isStopSpeechCommand("That's enough"), true);
  assert.equal(isStopSpeechCommand("Please stop the timer"), false);
  assert.equal(isStopSpeechCommand("I can't stop thinking about it"), false);
  assert.equal(isStopSpeechCommand(""), false);
});
