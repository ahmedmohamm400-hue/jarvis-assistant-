import test from "node:test";
import assert from "node:assert/strict";
import { getSpeechTranscript, isStopSpeechCommand, JARVIS_SPEECH_PITCH, JARVIS_SPEECH_RATE, pickPreferredEnglishVoice, pickPreferredVoice } from "../voice-utils.js";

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

test("prefers a clear English browser voice when one is available", () => {
  const voices = [
    { name: "Deutsch", lang: "de-DE" },
    { name: "US English", lang: "en-US" },
    { name: "British English", lang: "en-GB" }
  ];
  assert.equal(pickPreferredEnglishVoice(voices, "en-GB").name, "British English");
  assert.equal(pickPreferredEnglishVoice([{ name: "US English", lang: "en-US" }], "en-GB").lang, "en-US");
  assert.equal(pickPreferredEnglishVoice([{ name: "Deutsch", lang: "de-DE" }], "en-GB"), null);
  assert.equal(pickPreferredEnglishVoice([], "en-GB"), null);
});

test("prefers a calm British male voice and higher-quality variants of those names", () => {
  const voices = [
    { name: "Google UK English Female", lang: "en-GB" },
    { name: "Daniel", lang: "en-GB" },
    { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB" },
    { name: "Arthur", lang: "en-GB" },
    { name: "Samantha", lang: "en-US" }
  ];
  assert.equal(
    pickPreferredEnglishVoice(voices, "en-GB").name,
    "Microsoft Ryan Online (Natural) - English (United Kingdom)"
  );
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Daniel", lang: "en-GB" },
      { name: "Daniel (Enhanced)", lang: "en-GB" }
    ], "en-GB").name,
    "Daniel (Enhanced)"
  );
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Google UK English Female", lang: "en-GB" },
      { name: "George", lang: "en-GB" }
    ], "en-GB").name,
    "George"
  );
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Oliver", lang: "en-US" },
      { name: "Google UK English Male", lang: "en-GB" }
    ], "en-GB").name,
    "Google UK English Male"
  );
});

test("falls back to another British or English voice when preferred names are absent", () => {
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Google UK English Female", lang: "en-GB" },
      { name: "Google UK English Male", lang: "en-GB" }
    ], "en-GB").name,
    "Google UK English Male"
  );
  assert.equal(pickPreferredEnglishVoice([{ name: "US English", lang: "en-US" }], "en-GB").lang, "en-US");
});

test("selects a voice that matches the chosen non-English language", () => {
  const voices = [
    { name: "Daniel", lang: "en-GB" },
    { name: "Google Deutsch", lang: "de-DE" },
    { name: "Arabic", lang: "ar-SA" }
  ];
  assert.equal(pickPreferredVoice(voices, "de-DE").name, "Google Deutsch");
  assert.equal(pickPreferredVoice(voices, "ar-SA").lang, "ar-SA");
  assert.equal(pickPreferredVoice(voices, "en-GB").name, "Daniel");
  assert.equal(pickPreferredVoice([{ name: "Daniel", lang: "en-GB" }], "so-SO"), null);
});

test("uses a composed speech rate and pitch rather than the browser defaults", () => {
  assert.equal(JARVIS_SPEECH_RATE, 0.94);
  assert.equal(JARVIS_SPEECH_PITCH, 0.92);
  assert.ok(JARVIS_SPEECH_RATE < 1);
  assert.ok(JARVIS_SPEECH_PITCH < 1);
});

test("recognizes direct speech interruption commands without matching ordinary conversation", () => {
  assert.equal(isStopSpeechCommand("Stop."), true);
  assert.equal(isStopSpeechCommand("Hey Jarvis, stop talking please"), true);
  assert.equal(isStopSpeechCommand("That's enough"), true);
  assert.equal(isStopSpeechCommand("Please stop the timer"), false);
  assert.equal(isStopSpeechCommand("I can't stop thinking about it"), false);
  assert.equal(isStopSpeechCommand(""), false);
});
