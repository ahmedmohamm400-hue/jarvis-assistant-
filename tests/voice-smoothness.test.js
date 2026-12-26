import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import {
  chunkSpeechText,
  coalesceSpeechAfterFirstChunk,
  coalesceSpeechSegments,
  createSpeechSentenceQueue,
  extractCompletedSentences,
  SPEECH_CHUNK_MAX,
  SPEECH_RECOGNITION_RETRY_DELAYS_MS,
  speechRecognitionRetryDelayMs
} from "../voice-utils.js";

const mainJs = readFileSync(new URL("../main.js", import.meta.url), "utf8");

test("numbered lists do not split TTS after 1. 2. or 10.", () => {
  const listed = extractCompletedSentences("1. First item. 2. Second item.", { flush: true });
  assert.deepEqual(listed.sentences, ["1. First item.", "2. Second item."]);
  assert.equal(listed.sentences.some((sentence) => sentence === "1." || sentence === "2."), false);

  const tens = extractCompletedSentences("10. Tenth item. 11. Eleventh item.", { flush: true });
  assert.deepEqual(tens.sentences, ["10. Tenth item.", "11. Eleventh item."]);

  const pending = extractCompletedSentences("1. First item");
  assert.deepEqual(pending.sentences, []);
  assert.equal(pending.remainder, "1. First item");

  const chunks = chunkSpeechText("1. First item. 2. Second item.");
  assert.equal(chunks.some((chunk) => chunk === "1." || chunk === "2."), false);
  assert.match(chunks.join(" "), /1\. First item/);
  assert.match(chunks.join(" "), /2\. Second item/);
});

test("abbreviations and decimals still stay intact while ordinary sentences split", () => {
  const extracted = extractCompletedSentences(
    "Dr. Banner met Mr. Stark at 3.14. Ready when you are.",
    { flush: true }
  );
  assert.deepEqual(extracted.sentences, [
    "Dr. Banner met Mr. Stark at 3.14.",
    "Ready when you are."
  ]);
});

test("short sentences coalesce after the first chunk up to about 220 characters", () => {
  const first = "Yes.";
  const second = "All systems are online.";
  const third = "Standing by, Sir.";
  const fourth = "This later sentence is deliberately long enough that it cannot fit into the previous coalesced cloud chunk without crossing the two hundred and twenty character spoken playback budget used by Cloud TTS.";
  const coalesced = coalesceSpeechAfterFirstChunk([first, second, third, fourth]);
  assert.equal(coalesced[0], first);
  assert.equal(coalesced[1], `${second} ${third}`);
  assert.ok(coalesced[1].length <= SPEECH_CHUNK_MAX);
  assert.equal(coalesced[2], fourth);
  assert.deepEqual(coalesceSpeechSegments([second, third]), [`${second} ${third}`]);
  assert.ok(coalesceSpeechAfterFirstChunk(["Only one."]).length === 1);
});

test("speech recognition errors back off from 500ms to 8s and then stop", () => {
  assert.deepEqual([...SPEECH_RECOGNITION_RETRY_DELAYS_MS], [500, 1_000, 2_000, 4_000, 8_000]);
  assert.equal(speechRecognitionRetryDelayMs(1), 500);
  assert.equal(speechRecognitionRetryDelayMs(2), 1_000);
  assert.equal(speechRecognitionRetryDelayMs(3), 2_000);
  assert.equal(speechRecognitionRetryDelayMs(4), 4_000);
  assert.equal(speechRecognitionRetryDelayMs(5), 8_000);
  assert.equal(speechRecognitionRetryDelayMs(6), null);
  assert.equal(speechRecognitionRetryDelayMs(0), 500);
});

function loadPumpHarness({ playSpeechChunk, queue }) {
  const helperStart = mainJs.indexOf("function coalesceQueuedSpeechUnit(");
  const helperEnd = mainJs.indexOf("async function playSpeechChunk(");
  const pumpStart = mainJs.indexOf("async function pumpStreamingSpeech(");
  const pumpEnd = mainJs.indexOf("function enqueueStreamingSpeech(");
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  assert.ok(pumpStart >= 0 && pumpEnd > pumpStart);

  const context = {
    streamingSpeechPump: false,
    speechGeneration: 1,
    speechSentenceQueue: queue,
    speechPlaybackAvailable: () => true,
    ensureCloudAudioContext() {},
    updateVoiceReadout() {},
    chunkSpeechText,
    coalesceSpeechSegments,
    SPEECH_CHUNK_MAX,
    playSpeechChunk,
    waitForSpeechPause: async () => true,
    SPEECH_CHUNK_PAUSE_MS: 0,
    notifyStreamingSpeechWaiters() {},
    chatStreamActive: false,
    speechOutputActive: true,
    stopSpeechInterruptionListener() {},
    updateVoiceButton() {},
    setChatBusy() {},
    chatPending: false,
    setAssistantMode() {},
    console
  };
  vm.runInNewContext(
    `${mainJs.slice(helperStart, helperEnd)}
     ${mainJs.slice(pumpStart, pumpEnd)}
     this.pumpStreamingSpeech = pumpStreamingSpeech;
     this.coalesceQueuedSpeechUnit = coalesceQueuedSpeechUnit;`,
    context
  );
  return context;
}

test("streaming playback starts the first short sentence immediately, then coalesces the rest", async () => {
  const queue = createSpeechSentenceQueue();
  const played = [];
  const context = loadPumpHarness({
    queue,
    playSpeechChunk: async (chunk) => {
      played.push(chunk);
      return { played: true };
    }
  });
  queue.enqueue("Yes.");
  queue.enqueue("All systems are online.");
  queue.enqueue("Standing by, Sir.");
  await context.pumpStreamingSpeech();
  assert.deepEqual(played, ["Yes.", "All systems are online. Standing by, Sir."]);
});

test("a cancelled older streaming pump does not clear the newer generation queue or pump flag", async () => {
  const queue = createSpeechSentenceQueue();
  let releaseFirst;
  const played = [];
  const context = loadPumpHarness({
    queue,
    playSpeechChunk: (chunk, generation) => {
      played.push({ chunk, generation });
      if (generation === 1) {
        return new Promise((resolve) => {
          releaseFirst = resolve;
        });
      }
      return new Promise(() => {});
    }
  });

  queue.enqueue("Older reply is still speaking.");
  const stalePump = context.pumpStreamingSpeech();
  for (let attempt = 0; attempt < 20 && typeof releaseFirst !== "function"; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(typeof releaseFirst, "function");
  assert.equal(context.streamingSpeechPump, true);

  context.speechGeneration = 2;
  context.streamingSpeechPump = false;
  queue.reset();
  queue.enqueue("Newer reply must stay queued.");
  const newerPump = context.pumpStreamingSpeech();
  assert.equal(context.streamingSpeechPump, true);

  releaseFirst({ played: false, error: "canceled" });
  await stalePump;
  assert.equal(context.streamingSpeechPump, true, "stale pump cleanup must not reset the newer pump");
  assert.equal(queue.cancelled, false, "stale pump must not cancel the newer generation queue");
  void newerPump;
  assert.equal(played.some((entry) => entry.generation === 2 && entry.chunk === "Newer reply must stay queued."), true);
});

test("voice mode keeps typed input separate, pauses listening while typing, and backs off errors", () => {
  const start = mainJs.slice(mainJs.indexOf("function startVoiceRecognition("), mainJs.indexOf("bind('mic-button', 'click'"));
  assert.match(start, /liveVoiceTranscript = transcript/);
  assert.doesNotMatch(start, /messageInput\.value = transcript/);
  assert.doesNotMatch(start, /if \(messageInput\) messageInput\.value = ''/);
  assert.match(start, /const transcript = liveVoiceTranscript\.trim\(\)/);
  assert.match(start, /speechRecognitionRetryDelayMs\(voiceRecognitionFailures\)/);
  assert.match(mainJs, /function pauseVoiceRecognitionForTyping\(/);
  assert.match(mainJs, /function handleVoiceTypingActivity\(/);
  assert.match(mainJs, /bind\('message', 'input'/);
  assert.match(mainJs, /if \(!voiceSessionActive \|\| recognition \|\| chatPending \|\| voiceUserTyping\) return;/);
  assert.match(mainJs, /scheduleVoiceRestart\(delay\)/);
});

test("cloud playback arms a stall watchdog and recovers from AudioContext state changes", () => {
  const player = mainJs.slice(mainJs.indexOf("async function playCloudChunk("), mainJs.indexOf("function unlockSpeechAudio("));
  assert.match(player, /speechChunkWatchdogMs\(chunk, speechRate\)/);
  assert.match(player, /addEventListener\('statechange', onCloudAudioStateChange\)/);
  assert.match(player, /state === 'interrupted' \|\| state === 'suspended'/);
  assert.match(player, /void resumeCloudAudioContext\(\)/);
  assert.match(mainJs, /function abortCloudPrefetch\(generation\) \{[\s\S]*cloudPrefetch\.generation !== generation/);
  assert.match(mainJs, /if \(cloudPrefetch\.generation !== generation\)/);
  const pump = mainJs.slice(mainJs.indexOf("async function pumpStreamingSpeech("), mainJs.indexOf("function enqueueStreamingSpeech("));
  assert.match(pump, /finally \{\s+if \(generation !== speechGeneration\) return;/);
});

test("microphone monitor registers cleanup before AudioContext resume", () => {
  const start = mainJs.slice(mainJs.indexOf("async function startListeningAudioMonitor("), mainJs.indexOf("function resetSpeechBoundaryPulse("));
  assert.match(start, /onSession: \(liveSession\) => \{/);
  assert.match(start, /micAudioMonitor = liveSession/);
  const audio = readFileSync(new URL("../orb-audio.js", import.meta.url), "utf8");
  const resumeAt = audio.indexOf("await resumeMicAudioContext(");
  const sessionAt = audio.indexOf("onSession(session)");
  assert.ok(sessionAt >= 0 && resumeAt > sessionAt, "mic cleanup must be published before resume()");
  assert.match(audio, /MIC_AUDIO_RESUME_TIMEOUT_MS/);
  assert.match(audio, /stopMediaTracks\(stream\)/);
});
