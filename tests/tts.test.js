import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

test("cloud voice keeps a browser fallback and hides the key", () => {
  assert.equal(existsSync(new URL("../functions/api/tts.js", import.meta.url)), true);
  const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(main, /\/api\/tts/);
  assert.doesNotMatch(main, /GOOGLE_TTS_API_KEY/);
  assert.match(main, /SpeechSynthesisUtterance/);
});
