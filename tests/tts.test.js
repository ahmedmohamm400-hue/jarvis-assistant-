import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

test("spoken replies no longer depend on the ElevenLabs Pages Function", () => {
  assert.equal(existsSync(new URL("../functions/api/tts.js", import.meta.url)), false);
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.doesNotMatch(main, /\/api\/tts/);
  assert.doesNotMatch(main, /ELEVENLABS_API_KEY|elevenlabs\.io/);
  assert.match(main, /speechSynthesis/);
  assert.match(main, /SpeechSynthesisUtterance/);
});
