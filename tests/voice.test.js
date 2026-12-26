import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  chunkSpeechText,
  cleanSpeechText,
  createSpeechSentenceQueue,
  createStreamingSentenceExtractor,
  extractCompletedSentences,
  getSpeechTranscript,
  isStopSpeechCommand,
  looksLikeSpeechEcho,
  shouldAcceptInterimBargeIn,
  speechResultsAreFinal,
  JARVIS_SPEECH_PITCH,
  JARVIS_SPEECH_RATE,
  pickPreferredEnglishVoice,
  pickPreferredVoice,
  rankEnglishSpeechVoices,
  rankSpeechVoices,
  voiceMatchesLanguage,
  SPEECH_CHUNK_MAX,
  SPEECH_CHUNK_MIN,
  speechChunkWatchdogMs
} from "../voice-utils.js";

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

test("ranks matching-language voices for the non-English output dropdown", () => {
  const voices = [
    { name: "Daniel", lang: "en-GB" },
    { name: "Google Deutsch", lang: "de-DE" },
    { name: "Microsoft Hedda Online (Natural) - German (Germany)", lang: "de-DE" },
    { name: "Arabic", lang: "ar-SA" },
    { name: "Bad News", lang: "de-DE" }
  ];
  assert.deepEqual(
    rankSpeechVoices(voices, "de-DE").map((voice) => voice.name),
    ["Microsoft Hedda Online (Natural) - German (Germany)", "Google Deutsch"]
  );
  assert.deepEqual(rankSpeechVoices(voices, "ar-SA").map((voice) => voice.name), ["Arabic"]);
  assert.deepEqual(rankSpeechVoices(voices, "so-SO"), []);
  assert.equal(rankSpeechVoices(voices, "en-GB")[0].lang.startsWith("en"), true);
  assert.equal(voiceMatchesLanguage({ name: "Google Deutsch", lang: "de-DE" }, "de-DE"), true);
  assert.equal(voiceMatchesLanguage({ name: "Daniel", lang: "en-GB" }, "de-DE"), false);
  assert.equal(voiceMatchesLanguage({ name: "Anna", lang: "de-DE" }, "en-GB"), false);
  assert.equal(voiceMatchesLanguage({ name: "Samantha", lang: "en-US" }, "en-GB"), true);
});

test("uses a composed speech rate and pitch rather than the browser defaults", () => {
  assert.equal(JARVIS_SPEECH_RATE, 0.93);
  assert.equal(JARVIS_SPEECH_PITCH, 0.88);
  assert.ok(JARVIS_SPEECH_RATE >= 0.92 && JARVIS_SPEECH_RATE <= 0.95);
  assert.ok(JARVIS_SPEECH_PITCH >= 0.85 && JARVIS_SPEECH_PITCH <= 0.90);
});

test("ranks Google UK English Male and Microsoft Ryan Online (Natural) at the top", () => {
  const voices = [
    { name: "Google UK English Female", lang: "en-GB" },
    { name: "Daniel", lang: "en-GB" },
    { name: "Microsoft Ryan Online (Natural) - English (United Kingdom)", lang: "en-GB" },
    { name: "Google UK English Male", lang: "en-GB" },
    { name: "Samantha", lang: "en-US" }
  ];
  assert.equal(pickPreferredEnglishVoice(voices, "en-GB").name, "Google UK English Male");
  assert.equal(
    pickPreferredEnglishVoice(voices.filter((voice) => voice.name !== "Google UK English Male"), "en-GB").name,
    "Microsoft Ryan Online (Natural) - English (United Kingdom)"
  );
  assert.deepEqual(
    rankEnglishSpeechVoices(voices, "en-GB").slice(0, 2).map((voice) => voice.name),
    ["Google UK English Male", "Microsoft Ryan Online (Natural) - English (United Kingdom)"]
  );
});

test("penalizes Sonia and other known-female en-GB voices when a male or neutral British voice exists", () => {
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Microsoft Sonia Online (Natural) - English (United Kingdom)", lang: "en-GB" },
      { name: "UK English", lang: "en-GB" }
    ], "en-GB").name,
    "UK English"
  );
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Serena", lang: "en-GB" },
      { name: "Kate", lang: "en-GB" },
      { name: "Daniel", lang: "en-GB" }
    ], "en-GB").name,
    "Daniel"
  );
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Microsoft Libby Online (Natural) - English (United Kingdom)", lang: "en-GB" },
      { name: "Arthur", lang: "en-GB" }
    ], "en-GB").name,
    "Arthur"
  );
});

test("never lets a female Online (Natural) voice beat a British male voice", () => {
  assert.equal(
    pickPreferredEnglishVoice([
      { name: "Microsoft Sonia Online (Natural) - English (United Kingdom)", lang: "en-GB", localService: false },
      { name: "British Male", lang: "en-GB" }
    ], "en-GB").name,
    "British Male"
  );
});

test("excludes macOS novelty voices from ranking", () => {
  const voices = [
    { name: "Bad News", lang: "en-US" },
    { name: "Zarvox", lang: "en-US" },
    { name: "Bubbles", lang: "en-US" },
    { name: "Whisper", lang: "en-US" },
    { name: "Fred", lang: "en-US" },
    { name: "Daniel", lang: "en-GB" }
  ];
  assert.equal(pickPreferredEnglishVoice(voices, "en-GB").name, "Daniel");
  assert.equal(pickPreferredEnglishVoice(voices.filter((voice) => voice.name !== "Daniel"), "en-GB"), null);
  assert.deepEqual(rankEnglishSpeechVoices(voices, "en-GB").map((voice) => voice.name), ["Daniel"]);
});

test("chunks speech on sentence boundaries around 180 to 220 characters", () => {
  const first = "All systems are online and the workshop is ready for your next instruction this evening, Sir.";
  const second = "I have checked the local dashboard, reminders, saved notes, and finance records before we continue.";
  const third = "Please tell me which task you would like to review first, and I will prepare a concise briefing.";
  const chunks = chunkSpeechText(`${first} ${second} ${third}`);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= SPEECH_CHUNK_MAX);
    assert.ok(chunk.length > 0);
  }
  assert.equal(chunks.join(" "), `${first} ${second} ${third}`);
  assert.ok(chunks[0].length >= SPEECH_CHUNK_MIN && chunks[0].length <= SPEECH_CHUNK_MAX);
});

test("falls back cleanly when a single sentence is longer than the chunk limit", () => {
  const sentence = "This deliberately long sentence keeps going with ordinary words so the chunker must wrap at a clean word boundary without dropping any of the original vocabulary from the spoken reply that Jarvis is about to read aloud for you.";
  const chunks = chunkSpeechText(sentence);
  assert.ok(sentence.length > SPEECH_CHUNK_MAX);
  assert.ok(chunks.length >= 2);
  for (const chunk of chunks) assert.ok(chunk.length <= SPEECH_CHUNK_MAX);
  assert.equal(chunks.join(" "), sentence);
  assert.equal(chunks.join(" ").split(" ").length, sentence.split(" ").length);
});

test("cleans markdown, emoji, citations, underscores, and spoken forms before playback", () => {
  const cleaned = cleanSpeechText(`
# Status
- Check **J.A.R.V.I.S.** _systems_ and \`voice\` output.
> Quoted note
| Item | Cost |
| --- | --- |
| Cable | €5 |
See the briefing [1] for details, e.g. power & cooling at 98% 🔧
`);
  assert.equal(cleaned.includes("#"), false);
  assert.equal(cleaned.includes("**"), false);
  assert.equal(cleaned.includes("`"), false);
  assert.equal(cleaned.includes("[1]"), false);
  assert.equal(cleaned.includes("🔧"), false);
  assert.match(cleaned, /Jarvis/);
  assert.equal(cleaned.includes("J.A.R.V.I.S."), false);
  assert.match(cleaned, /systems/);
  assert.equal(cleaned.includes("_"), false);
  assert.match(cleaned, /5 euros/);
  assert.match(cleaned, /for example/);
  assert.match(cleaned, /power and cooling/);
  assert.match(cleaned, /98 percent/);
  assert.equal(cleaned.includes("|"), false);
});

test("unwraps mailto links and pauses after markdown headings", () => {
  const cleaned = cleanSpeechText(`
# Status
Mail [ops](mailto:ops@example.com) or mailto:alerts@example.com
## Already done.
Ready when you are.
`);
  assert.equal(cleaned.includes("mailto:"), false);
  assert.equal(cleaned.includes("#"), false);
  assert.match(cleaned, /Status\./);
  assert.match(cleaned, /ops/);
  assert.equal(cleaned.includes("ops@example.com"), false);
  assert.equal(cleaned.includes("alerts@example.com"), false);
  assert.match(cleaned, /Already done\./);
  assert.equal(cleaned.includes("Already done.."), false);
});

test("truncates overly long speech at a clean sentence boundary", () => {
  const text = `${"Ready. ".repeat(20)}This trailing sentence should be removed when the limit is reached. Extra words follow.`;
  const cleaned = cleanSpeechText(text, 80);
  assert.ok(cleaned.length <= 80);
  assert.match(cleaned, /Ready\.$/);
  assert.equal(cleaned.includes("trailing"), false);
});

test("speech watchdog leaves enough time for a 220-character chunk at slow rates", () => {
  const chunk = "A".repeat(SPEECH_CHUNK_MAX);
  assert.equal(chunk.length, 220);
  assert.ok(speechChunkWatchdogMs(chunk, 0.7) > 35_000);
  assert.ok(speechChunkWatchdogMs(chunk, 0.93) > 25_000);
  assert.ok(speechChunkWatchdogMs(chunk, 0.7) >= 32_000);
  assert.ok(speechChunkWatchdogMs(chunk, 0.93) >= 25_000);
  assert.ok(speechChunkWatchdogMs(chunk, 0.7) < 60_000);
  assert.ok(speechChunkWatchdogMs(chunk, 0.93) < 60_000);
});

test("recognizes direct speech interruption commands without matching ordinary conversation", () => {
  assert.equal(isStopSpeechCommand("Stop."), true);
  assert.equal(isStopSpeechCommand("Hey Jarvis, stop talking please"), true);
  assert.equal(isStopSpeechCommand("That's enough"), true);
  assert.equal(isStopSpeechCommand("Please stop the timer"), false);
  assert.equal(isStopSpeechCommand("I can't stop thinking about it"), false);
  assert.equal(isStopSpeechCommand("Hold on"), true);
  assert.equal(isStopSpeechCommand("Cancel."), true);
  assert.equal(isStopSpeechCommand(""), false);
});

test("filters short spoken phrases as speaker echo against the active sentence", () => {
  const spoken = "Right away, Sir. Indeed, all systems are ready.";
  assert.equal(looksLikeSpeechEcho("Sir", spoken), true);
  assert.equal(looksLikeSpeechEcho("Indeed", spoken), true);
  assert.equal(looksLikeSpeechEcho("Right away", spoken), true);
  assert.equal(looksLikeSpeechEcho("Right away, Sir.", spoken), true);
  assert.equal(looksLikeSpeechEcho("What is the weather", spoken), false);
  assert.equal(looksLikeSpeechEcho("Sir", ""), false);
});

test("accepts interim barge-in only for stop commands or a real phrase", () => {
  assert.equal(shouldAcceptInterimBargeIn("stop"), true);
  assert.equal(shouldAcceptInterimBargeIn("hold on"), true);
  assert.equal(shouldAcceptInterimBargeIn("what time"), true);
  assert.equal(shouldAcceptInterimBargeIn("uh"), false);
  assert.equal(shouldAcceptInterimBargeIn("a"), false);
  assert.equal(speechResultsAreFinal([{ isFinal: false }, { isFinal: true }]), true);
  assert.equal(speechResultsAreFinal([{ isFinal: false }]), false);
});

test("extracts completed sentences incrementally from streamed tokens", () => {
  let buffer = "";
  const spoken = [];
  for (const token of ["Good evening", ", Sir. ", "All systems ", "are ready. ", "Standing by"]) {
    buffer += token;
    const extracted = extractCompletedSentences(buffer);
    spoken.push(...extracted.sentences);
    buffer = extracted.remainder;
  }
  assert.deepEqual(spoken, ["Good evening, Sir.", "All systems are ready."]);
  assert.equal(buffer, "Standing by");
  const flushed = extractCompletedSentences(buffer, { flush: true });
  assert.deepEqual(flushed.sentences, ["Standing by"]);
  assert.equal(flushed.remainder, "");
});

test("does not split streamed sentences on abbreviations, acronyms, or decimals", () => {
  const extracted = extractCompletedSentences(
    "Dr. Banner met Mr. Stark at 3.14. J.A.R.V.I.S. is online in the U.S. Ask if ready? Yes!\nNext line",
    { flush: true }
  );
  assert.deepEqual(extracted.sentences, [
    "Dr. Banner met Mr. Stark at 3.14.",
    "J.A.R.V.I.S. is online in the U.S. Ask if ready?",
    "Yes!",
    "Next line"
  ]);
});

test("flushes a trailing streamed sentence that never received a final boundary", () => {
  const pending = extractCompletedSentences("One moment, Sir");
  assert.deepEqual(pending.sentences, []);
  assert.equal(pending.remainder, "One moment, Sir");
  const flushed = extractCompletedSentences("One moment, Sir", { flush: true });
  assert.deepEqual(flushed.sentences, ["One moment, Sir"]);
});

function collectStreamedSpeech(chunks, { flush = true } = {}) {
  const extractor = createStreamingSentenceExtractor();
  const spoken = [];
  for (const chunk of chunks) spoken.push(...extractor.push(chunk).sentences);
  if (flush) spoken.push(...extractor.push("", { flush: true }).sentences);
  return spoken;
}

test("streamed TTS omits fenced code blocks while keeping surrounding speech", () => {
  const spoken = collectStreamedSpeech([
    "Here is an example, Sir.\n```js\nconst secret = 'do-not-speak';\nconsole.log(secret);\n```\nThat is the snippet."
  ]);
  assert.deepEqual(spoken, ["Here is an example, Sir.", "That is the snippet."]);
  assert.equal(spoken.join(" ").includes("secret"), false);
  assert.equal(spoken.join(" ").includes("console.log"), false);
  assert.equal(spoken.join(" ").includes("```"), false);
});

test("streamed TTS handles fences split across chunk boundaries and language tags", () => {
  const spoken = collectStreamedSpeech([
    "Please review this, Sir.\n``",
    "`js\nconst answer = 42;\n",
    "console.log(answer);\n``",
    "`\nReady when you are."
  ]);
  assert.deepEqual(spoken, ["Please review this, Sir.", "Ready when you are."]);
  assert.equal(spoken.join(" ").includes("answer"), false);
  assert.equal(spoken.join(" ").includes("42"), false);
});

test("streamed TTS holds a trailing incomplete fence instead of speaking backticks", () => {
  const extractor = createStreamingSentenceExtractor();
  const first = extractor.push("Standing by, Sir.\n``");
  assert.deepEqual(first.sentences, ["Standing by, Sir."]);
  const second = extractor.push("`python\nprint('hidden')\n```\nAll done.");
  const flushed = extractor.push("", { flush: true });
  assert.deepEqual([...second.sentences, ...flushed.sentences], ["All done."]);
});

test("streamed TTS drops an unclosed fenced block on flush", () => {
  const spoken = collectStreamedSpeech([
    "I will not read this aloud.\n```\nstill inside the fence.\nAnd another line."
  ]);
  assert.deepEqual(spoken, ["I will not read this aloud."]);
});

test("streamed TTS still extracts ordinary sentences when no fence is present", () => {
  const spoken = collectStreamedSpeech(["Good evening, Sir. ", "All systems are ready."]);
  assert.deepEqual(spoken, ["Good evening, Sir.", "All systems are ready."]);
});

test("barge-in cancels the pending speech sentence queue", () => {
  const queue = createSpeechSentenceQueue();
  assert.equal(queue.enqueue("Good evening, Sir."), true);
  assert.equal(queue.enqueue("All systems are ready."), true);
  assert.equal(queue.size, 2);
  queue.cancel();
  assert.equal(queue.size, 0);
  assert.equal(queue.cancelled, true);
  assert.equal(queue.enqueue("This must not play."), false);
  assert.deepEqual(queue.snapshot(), []);
  queue.reset();
  assert.equal(queue.enqueue("Listening again, Sir."), true);
  assert.equal(queue.dequeue(), "Listening again, Sir.");
});

const mainJs = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const indexHtml = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("cloud playback resumes AudioContext and confirms it is running before calling /api/tts", () => {
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  const resumeAt = player.indexOf("await resumeCloudAudioContext()");
  const fetchAt = player.indexOf("fetchCloudTtsAudio(chunk, controller)");
  const prefetchAt = player.indexOf("takePrefetchedCloudAudio(chunk, generation)");
  assert.ok(resumeAt >= 0, "playCloudChunk must resume the cloud AudioContext");
  assert.ok(fetchAt > resumeAt, "the /api/tts fetch must happen after the running-state check");
  assert.ok(prefetchAt > resumeAt, "prefetched audio must also wait until AudioContext is running");
  assert.match(mainJs, /async function resumeCloudAudioContext\(\) \{[\s\S]*Promise\.race\([\s\S]*context\.resume\(\)[\s\S]*CLOUD_AUDIO_RESUME_TIMEOUT_MS[\s\S]*window\.clearTimeout\(resumeTimer\)[\s\S]*return context\.state === 'running';/);
  assert.match(mainJs, /const CLOUD_AUDIO_RESUME_TIMEOUT_MS = 700;/);
  assert.match(player, /if \(!\(await resumeCloudAudioContext\(\)\)\) return null;/);
});

test("cloud audio initializes without speechSynthesis and playback works when either engine is available", () => {
  const unlock = mainJs.slice(mainJs.indexOf("function unlockSpeechAudio("), mainJs.indexOf("function refreshSpeechVoices("));
  assert.match(unlock, /ensureCloudAudioContext\(\)/);
  assert.match(unlock, /if \(!speechSynthesisAvailable\(\)\) return Promise\.resolve\(Boolean\(cloudAudioContext\)\);/);
  assert.doesNotMatch(unlock, /if \(!speechSynthesisAvailable\(\)\) return Promise\.resolve\(false\);/);
  assert.match(mainJs, /function speechPlaybackAvailable\(\) \{\s+return speechSynthesisAvailable\(\) \|\| cloudAudioSupported\(\);/);
  const playSpeech = mainJs.slice(mainJs.indexOf("async function playSpeech("), mainJs.indexOf("function setChatBusy("));
  assert.match(playSpeech, /if \(!speechPlaybackAvailable\(\)\)/);
  assert.doesNotMatch(playSpeech, /if \(!speechSynthesisAvailable\(\)\) \{\s+setAssistantMode\('error', 'BROWSER VOICE UNAVAILABLE'\)/);
  const pump = mainJs.slice(mainJs.indexOf("async function pumpStreamingSpeech("), mainJs.indexOf("function enqueueStreamingSpeech("));
  assert.match(pump, /if \(!speechPlaybackAvailable\(\)\)/);
  assert.match(mainJs, /if \(!speechSynthesisAvailable\(\)\) return \{ played: false, error: 'unavailable' \};/);
});

test("monthly cloud quota turns cloud voice off while per-minute limits use a short cooldown", () => {
  const failure = mainJs.slice(mainJs.indexOf("function handleCloudTtsFailure("), mainJs.indexOf("function startCloudAudioAnalyser("));
  assert.match(failure, /response\.headers\.get\('X-TTS-Reason'\) === 'quota'/);
  assert.match(failure, /cloudVoiceOff = true/);
  assert.doesNotMatch(failure, /response\.status === 503/);
  assert.match(failure, /applyCloudRateLimitCooldown\(response\)/);
  assert.match(mainJs, /function applyCloudRateLimitCooldown\(response\) \{[\s\S]*Retry-After[\s\S]*cloudVoiceCooldownUntil = Date\.now\(\)/);
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  assert.match(player, /cloudVoiceCooldownActive\(\)/);
  assert.match(mainJs, /if \(!response\.ok\) \{\s+handleCloudTtsFailure\(response\);/);
});

test("prefetches at most one next cloud chunk and aborts that prefetch on cancel", () => {
  const prefetch = mainJs.slice(mainJs.indexOf("function prefetchCloudChunk("), mainJs.indexOf("async function takePrefetchedCloudAudio("));
  assert.match(prefetch, /if \(!next \|\| cloudPrefetch \|\| generation !== speechGeneration \|\| !canPrefetchCloudChunk\(\)\) return;/);
  assert.match(mainJs, /function canPrefetchCloudChunk\(\) \{[\s\S]*cloudAudioContext\?\.state === 'running'/);
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  assert.match(player, /source\.start\(\);\s+prefetchCloudChunk\(nextChunk, generation\);/);
  assert.match(player, /takePrefetchedCloudAudio\(chunk, generation\)/);
  const stop = mainJs.slice(mainJs.indexOf("function stopCloudPlayback("), mainJs.indexOf("function cloudTtsHeaders("));
  assert.match(stop, /abortCloudPrefetch\(\)/);
  assert.match(mainJs, /function abortCloudPrefetch\(generation\) \{[\s\S]*cloudPrefetch\.controller\.abort\(\)/);
  assert.match(mainJs, /playSpeechChunk\(chunks\[index\], generation, null, chunks\[index \+ 1\] \|\| ''\)/);
  assert.match(mainJs, /playSpeechChunk\(chunks\[index\], generation, null, nextQueuedCloudChunk\(chunks, index\)\)/);
  const enqueue = mainJs.slice(mainJs.indexOf("function enqueueStreamingSpeech("), mainJs.indexOf("function streamingSpeechIsIdle("));
  assert.match(enqueue, /if \(cloudAudioSource && !cloudPrefetch && canPrefetchCloudChunk\(\)\) \{\s+const queued = peekCoalescedQueuedSpeech\(\) \|\| spoken;\s+prefetchCloudChunk\(chunkSpeechText\(queued\)\[0\], speechGeneration\);/);
});

test("HUD readout shows Neural2-B for cloud playback and the browser voice on fallback", () => {
  assert.match(indexHtml, /id="voice-readout"/);
  assert.match(mainJs, /const CLOUD_VOICE_READOUT = 'NEURAL2-B \(CLOUD\)'/);
  const readout = mainJs.slice(mainJs.indexOf("function updateVoiceReadout("), mainJs.indexOf("function syncVoiceControls("));
  assert.match(readout, /if \(cloudVoiceHudActive && !cloudVoiceOff && !cloudVoiceCooldownActive\(\) && !cloudVoiceUsesBrowserSelection\(\) && english\) \{\s+setText\('voice-readout', `VOICE · \$\{CLOUD_VOICE_READOUT\}`\);/);
  assert.match(readout, /resolved\?\.name \|\| \(english \? \(voiceName \|\| 'AUTO'\) : 'AUTO'\)/);
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  assert.match(player, /cloudVoiceHudActive = true;\s+updateVoiceReadout\(\);/);
  const chunkPlayer = mainJs.slice(mainJs.indexOf("async function playSpeechChunk("), mainJs.indexOf("async function playSpeech("));
  assert.match(chunkPlayer, /cloudVoiceHudActive = false;\s+updateVoiceReadout\(resolvedVoice\);/);
});

test("cloud Neural2-B playback starts without waiting for browser voiceschanged", () => {
  const playSpeech = mainJs.slice(mainJs.indexOf("async function playSpeech("), mainJs.indexOf("function setChatBusy("));
  const pump = mainJs.slice(mainJs.indexOf("async function pumpStreamingSpeech("), mainJs.indexOf("function enqueueStreamingSpeech("));
  const chunkPlayer = mainJs.slice(mainJs.indexOf("async function playSpeechChunk("), mainJs.indexOf("async function playSpeech("));
  assert.doesNotMatch(playSpeech, /await loadSpeechVoices\(\)/);
  assert.doesNotMatch(pump, /await loadSpeechVoices\(\)/);
  const cloudAt = chunkPlayer.indexOf("await playCloudChunk(");
  const voicesAt = chunkPlayer.indexOf("await loadSpeechVoices()");
  assert.ok(cloudAt >= 0, "playSpeechChunk must try cloud playback first");
  assert.ok(voicesAt > cloudAt, "browser voices must load only after cloud playback falls back");
});

test("reduced-motion and cloud chunk cleanup stop the analyser and disconnect audio nodes", () => {
  const motion = mainJs.slice(mainJs.indexOf("function handleReducedMotionChange("), mainJs.indexOf("const currency"));
  assert.match(motion, /stopCloudAudioAnalyser\(\)/);
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  const finish = player.slice(player.indexOf("const finish = (played, error = '') => {"), player.indexOf("source.onended"));
  assert.match(finish, /stopCloudAudioAnalyser\(\)/);
  assert.match(finish, /source\.disconnect\(\)/);
  assert.match(finish, /analyser\?\.disconnect\(\)/);
});

function createTimerHarness() {
  const timers = new Map();
  let nextId = 1;
  return {
    timers,
    setTimeout(callback, ms) {
      const id = nextId;
      nextId += 1;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fire(ms) {
      const due = [...timers.entries()].filter(([, timer]) => timer.ms === ms);
      for (const [id, timer] of due) {
        timers.delete(id);
        timer.callback();
      }
      return due.length;
    }
  };
}

test("hanging AudioContext.resume times out, clears the timer, and falls back to browser speech", async () => {
  const resumeStart = mainJs.indexOf("function ensureCloudAudioContext(");
  const resumeEnd = mainJs.indexOf("function abortCloudPrefetch(");
  const speakStart = mainJs.indexOf("function speechSynthesisBusy(");
  const speakEnd = mainJs.indexOf("function waitForSpeechPause(");
  const chunkStart = mainJs.indexOf("async function playSpeechChunk(");
  const chunkEnd = mainJs.indexOf("async function playSpeech(");
  assert.ok(resumeStart >= 0 && resumeEnd > resumeStart);
  assert.ok(speakStart >= 0 && speakEnd > speakStart);
  assert.ok(chunkStart >= 0 && chunkEnd > chunkStart);

  const clock = createTimerHarness();
  const spoken = [];
  let resumeCalls = 0;
  let cloudFetchCalls = 0;
  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  class HangingAudioContext {
    constructor() {
      this.state = "suspended";
    }
    resume() {
      resumeCalls += 1;
      return new Promise(() => {});
    }
  }
  const window = {
    AudioContext: HangingAudioContext,
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      speaking: false,
      pending: false,
      paused: false,
      speak(utterance) {
        spoken.push(utterance);
        this.speaking = true;
      },
      resume() {},
      cancel() {
        this.speaking = false;
        this.pending = false;
      }
    },
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout
  };
  const context = {
    window,
    SpeechSynthesisUtterance: FakeUtterance,
    CLOUD_AUDIO_RESUME_TIMEOUT_MS: 700,
    cloudAudioContext: null,
    cloudFetchCalls: 0,
    voiceName: "",
    activeSpeechUtterance: null,
    speechGeneration: 1,
    voiceLanguage: "en-GB",
    speechRate: 0.93,
    speechPitch: 0.88,
    speechSynthesisAvailable: () => true,
    cloudVoiceHudActive: false,
    updateVoiceReadout() {},
    attachSpeechBoundaryPulse() {},
    resetSpeechBoundaryPulse() {},
    setAssistantMode() {},
    scheduleSpeechInterruptionListener() {},
    speechChunkWatchdogMs,
    loadSpeechVoices: async () => [],
    resolveSpeechVoice: () => ({ name: "Daniel", lang: "en-GB" })
  };
  vm.runInNewContext(
    `${mainJs.slice(resumeStart, resumeEnd)}
     async function playCloudChunk() {
       if (!(await resumeCloudAudioContext())) return null;
       cloudFetchCalls += 1;
       return { played: true, error: "" };
     }
     ${mainJs.slice(speakStart, speakEnd)}
     ${mainJs.slice(chunkStart, chunkEnd)}
     this.resumeCloudAudioContext = resumeCloudAudioContext;
     this.playSpeechChunk = playSpeechChunk;
     this.readContextState = () => cloudAudioContext?.state || null;`,
    context
  );

  const playback = context.playSpeechChunk("Good evening, Sir.", 1, { name: "Daniel", lang: "en-GB" });
  for (let attempt = 0; attempt < 20 && resumeCalls === 0; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(resumeCalls, 1, "cloud playback must attempt AudioContext.resume()");
  assert.equal(context.cloudFetchCalls, 0, "a hanging resume must not reach /api/tts");
  assert.equal(spoken.length, 0, "browser fallback must wait until resume times out");
  assert.equal(clock.fire(700), 1, "the 700 ms resume timeout must be armed");
  for (let attempt = 0; attempt < 20 && spoken.length === 0; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(context.cloudFetchCalls, 0, "timed-out resume must skip Cloud TTS");
  assert.equal(spoken.length, 1, "playSpeechChunk must fall back to browser speech after the resume timeout");
  assert.equal([...clock.timers.values()].some((timer) => timer.ms === 700), false, "the resume timeout must be cleared after it fires");
  spoken[0].onend();
  const outcome = await playback;
  assert.equal(outcome.played, true);
});

test("a settled AudioContext.resume clears the timeout instead of falling back", async () => {
  const resumeStart = mainJs.indexOf("function ensureCloudAudioContext(");
  const resumeEnd = mainJs.indexOf("function abortCloudPrefetch(");
  const clock = createTimerHarness();
  let resumeCalls = 0;
  class SettlingAudioContext {
    constructor() {
      this.state = "suspended";
    }
    resume() {
      resumeCalls += 1;
      this.state = "running";
      return Promise.resolve();
    }
  }
  const context = {
    window: {
      AudioContext: SettlingAudioContext,
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout
    },
    CLOUD_AUDIO_RESUME_TIMEOUT_MS: 700,
    cloudAudioContext: null,
    voiceName: ""
  };
  vm.runInNewContext(
    `${mainJs.slice(resumeStart, resumeEnd)}
     this.resumeCloudAudioContext = resumeCloudAudioContext;`,
    context
  );
  const resumed = await context.resumeCloudAudioContext();
  assert.equal(resumeCalls, 1);
  assert.equal(resumed, true);
  assert.equal(clock.timers.size, 0, "a settled resume must clear the timeout");
});

test("explicit #voice-output selection skips Cloud TTS, prefetch, and the Neural2-B HUD", async () => {
  assert.match(mainJs, /function cloudVoiceUsesBrowserSelection\(\) \{[\s\S]*voiceMatchesLanguage\(selected, voiceLanguage\)/);
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  assert.match(player, /cloudVoiceUsesBrowserSelection\(\)/);
  assert.match(mainJs, /function canPrefetchCloudChunk\(\) \{[\s\S]*!cloudVoiceUsesBrowserSelection\(\)/);

  const helperStart = mainJs.indexOf("function cloudVoiceUsesBrowserSelection(");
  const helperEnd = mainJs.indexOf("async function resumeCloudAudioContext(");
  const prefetchStart = mainJs.indexOf("function canPrefetchCloudChunk(");
  const prefetchEnd = mainJs.indexOf("function prefetchCloudChunk(");
  const playStart = mainJs.indexOf("async function playCloudChunk(");
  const playEnd = mainJs.indexOf("function unlockSpeechAudio(");
  const readoutStart = mainJs.indexOf("function updateVoiceReadout(");
  const readoutEnd = mainJs.indexOf("function syncVoiceControls(");
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  assert.ok(prefetchStart >= 0 && prefetchEnd > prefetchStart);
  assert.ok(playStart >= 0 && playEnd > playStart);
  assert.ok(readoutStart >= 0 && readoutEnd > readoutStart);

  const readout = { text: "" };
  let resumeCalls = 0;
  let fetchCalls = 0;
  const context = {
    voiceName: "Daniel",
    voiceLanguage: "en-GB",
    cloudVoiceOff: false,
    cloudVoiceHudActive: true,
    cloudAudioContext: { state: "running" },
    cachedSpeechVoices: [{ name: "Daniel", lang: "en-GB" }],
    voiceMatchesLanguage,
    CLOUD_VOICE_READOUT: "NEURAL2-B (CLOUD)",
    cloudVoiceCooldownActive: () => false,
    resumeCloudAudioContext: async () => {
      resumeCalls += 1;
      return true;
    },
    AbortController,
    cloudTtsAbort: null,
    takePrefetchedCloudAudio: async () => {
      fetchCalls += 1;
      return undefined;
    },
    fetchCloudTtsAudio: async () => {
      fetchCalls += 1;
      return null;
    },
    resolveSpeechVoice: (voices) => (Array.isArray(voices) ? voices[0] : null),
    speechGeneration: 1,
    linkCloudPrefetchAbort() {},
    setText(id, value) {
      if (id === "voice-readout") readout.text = value;
    }
  };
  vm.runInNewContext(
    `${mainJs.slice(helperStart, helperEnd)}
     ${mainJs.slice(prefetchStart, prefetchEnd)}
     ${mainJs.slice(playStart, playEnd)}
     ${mainJs.slice(readoutStart, readoutEnd)}
     this.playCloudChunk = playCloudChunk;
     this.canPrefetchCloudChunk = canPrefetchCloudChunk;
     this.updateVoiceReadout = updateVoiceReadout;
     this.cloudVoiceUsesBrowserSelection = cloudVoiceUsesBrowserSelection;`,
    context
  );

  assert.equal(context.canPrefetchCloudChunk(), false, "explicit voiceName must skip Cloud prefetch");
  assert.equal(await context.playCloudChunk("Good evening, Sir.", 1), null, "explicit voiceName must skip Cloud TTS");
  assert.equal(resumeCalls, 0);
  assert.equal(fetchCalls, 0);
  context.updateVoiceReadout({ name: "Daniel", lang: "en-GB" });
  assert.equal(readout.text, "VOICE · Daniel");

  context.voiceName = "";
  context.cloudVoiceHudActive = true;
  assert.equal(context.canPrefetchCloudChunk(), true, "Auto must keep Cloud prefetch eligible");
  assert.equal(await context.playCloudChunk("Good evening, Sir.", 1), null);
  assert.equal(resumeCalls, 1, "Auto must still resume AudioContext for Cloud Neural2-B");
  assert.equal(fetchCalls, 2, "Auto must still prefetch/fetch Cloud Neural2-B audio");
  context.updateVoiceReadout();
  assert.equal(readout.text, "VOICE · NEURAL2-B (CLOUD)");
});

test("stale or language-mismatched voiceName still allows Cloud Neural2-B TTS", async () => {
  const helperStart = mainJs.indexOf("function cloudVoiceUsesBrowserSelection(");
  const helperEnd = mainJs.indexOf("async function resumeCloudAudioContext(");
  const prefetchStart = mainJs.indexOf("function canPrefetchCloudChunk(");
  const prefetchEnd = mainJs.indexOf("function prefetchCloudChunk(");
  const playStart = mainJs.indexOf("async function playCloudChunk(");
  const playEnd = mainJs.indexOf("function unlockSpeechAudio(");
  const readoutStart = mainJs.indexOf("function updateVoiceReadout(");
  const readoutEnd = mainJs.indexOf("function syncVoiceControls(");
  assert.ok(helperStart >= 0 && helperEnd > helperStart);

  const readout = { text: "" };
  let resumeCalls = 0;
  let fetchCalls = 0;
  const context = {
    voiceName: "Imported Missing Voice",
    voiceLanguage: "en-GB",
    cloudVoiceOff: false,
    cloudVoiceHudActive: true,
    cloudAudioContext: { state: "running" },
    cachedSpeechVoices: [
      { name: "Daniel", lang: "en-GB" },
      { name: "Anna", lang: "de-DE" }
    ],
    voiceMatchesLanguage,
    CLOUD_VOICE_READOUT: "NEURAL2-B (CLOUD)",
    cloudVoiceCooldownActive: () => false,
    resumeCloudAudioContext: async () => {
      resumeCalls += 1;
      return true;
    },
    AbortController,
    cloudTtsAbort: null,
    takePrefetchedCloudAudio: async () => {
      fetchCalls += 1;
      return undefined;
    },
    fetchCloudTtsAudio: async () => {
      fetchCalls += 1;
      return null;
    },
    resolveSpeechVoice: () => ({ name: "Daniel", lang: "en-GB" }),
    speechGeneration: 1,
    linkCloudPrefetchAbort() {},
    setText(id, value) {
      if (id === "voice-readout") readout.text = value;
    }
  };
  vm.runInNewContext(
    `${mainJs.slice(helperStart, helperEnd)}
     ${mainJs.slice(prefetchStart, prefetchEnd)}
     ${mainJs.slice(playStart, playEnd)}
     ${mainJs.slice(readoutStart, readoutEnd)}
     this.playCloudChunk = playCloudChunk;
     this.canPrefetchCloudChunk = canPrefetchCloudChunk;
     this.updateVoiceReadout = updateVoiceReadout;
     this.cloudVoiceUsesBrowserSelection = cloudVoiceUsesBrowserSelection;`,
    context
  );

  assert.equal(context.cloudVoiceUsesBrowserSelection(), false, "missing imported voiceName must not count as a browser override");
  assert.equal(context.canPrefetchCloudChunk(), true, "stale voiceName must keep Cloud prefetch eligible");
  assert.equal(await context.playCloudChunk("Good evening, Sir.", 1), null);
  assert.equal(resumeCalls, 1, "stale voiceName must still resume AudioContext for Cloud Neural2-B");
  assert.equal(fetchCalls, 2, "stale voiceName must still prefetch/fetch Cloud Neural2-B audio");
  context.updateVoiceReadout();
  assert.equal(readout.text, "VOICE · NEURAL2-B (CLOUD)");

  context.voiceName = "Anna";
  context.voiceLanguage = "en-GB";
  context.cloudVoiceHudActive = true;
  resumeCalls = 0;
  fetchCalls = 0;
  assert.equal(context.cloudVoiceUsesBrowserSelection(), false, "language-mismatched voiceName must not count as a browser override");
  assert.equal(context.canPrefetchCloudChunk(), true, "language-mismatched voiceName must keep Cloud prefetch eligible");
  assert.equal(await context.playCloudChunk("Good evening, Sir.", 1), null);
  assert.equal(resumeCalls, 1, "language-mismatched voiceName must still use Cloud Neural2-B");
  assert.equal(fetchCalls, 2);
  context.updateVoiceReadout();
  assert.equal(readout.text, "VOICE · NEURAL2-B (CLOUD)");
});

test("voice-output and voice-language changes abort Cloud prefetch", () => {
  const languageHandler = mainJs.slice(
    mainJs.indexOf("const voiceLanguageSelect = $('voice-language');"),
    mainJs.indexOf("const voiceOutputSelect = $('voice-output');")
  );
  const outputHandler = mainJs.slice(
    mainJs.indexOf("const voiceOutputSelect = $('voice-output');"),
    mainJs.indexOf("const voiceRateInput = $('voice-rate');")
  );
  assert.match(languageHandler, /abortCloudPrefetch\(\)/);
  assert.match(outputHandler, /abortCloudPrefetch\(\)/);
});
