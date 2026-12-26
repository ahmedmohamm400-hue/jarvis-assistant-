import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  clampAudioLevel,
  computeRmsAmplitude,
  createMicAudioMonitor,
  decaySpeechPulse,
  normalizeRmsAmplitude,
  prefersReducedMotion,
  pulseSpeechBoundaryLevel,
  shouldEnableAudioReactiveMotion,
  shouldHoldSpeechReactiveMode,
  smoothAudioLevel,
  speechBoundaryPulseStrength,
  webAudioMonitorAvailable
} from "../orb-audio.js";

const orb = readFileSync(new URL("../orb.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");

test("clamps audio levels into the inclusive 0..1 range", () => {
  assert.equal(clampAudioLevel(-0.4), 0);
  assert.equal(clampAudioLevel(0), 0);
  assert.equal(clampAudioLevel(0.37), 0.37);
  assert.equal(clampAudioLevel(1), 1);
  assert.equal(clampAudioLevel(4.2), 1);
  assert.equal(clampAudioLevel(Number.NaN), 0);
  assert.equal(clampAudioLevel("nope"), 0);
});

test("computes RMS amplitude from byte and float time-domain frames", () => {
  const silentBytes = new Uint8Array(8).fill(128);
  assert.equal(computeRmsAmplitude(silentBytes), 0);

  const loudBytes = Uint8Array.from([0, 255, 0, 255, 0, 255, 0, 255]);
  assert.ok(computeRmsAmplitude(loudBytes) > 0.9);

  const silentFloats = new Float32Array(8);
  assert.equal(computeRmsAmplitude(silentFloats), 0);

  const tone = Float32Array.from([0.5, -0.5, 0.5, -0.5]);
  assert.equal(computeRmsAmplitude(tone), 0.5);
  assert.equal(computeRmsAmplitude(null), 0);
  assert.equal(computeRmsAmplitude([]), 0);
});

test("normalizes microphone RMS into a cinematic HUD level", () => {
  assert.equal(normalizeRmsAmplitude(0), 0);
  assert.equal(normalizeRmsAmplitude(0.004), 0);
  const quiet = normalizeRmsAmplitude(0.04);
  const loud = normalizeRmsAmplitude(0.22);
  assert.ok(quiet > 0 && quiet < loud);
  assert.equal(normalizeRmsAmplitude(1), 1);
});

test("smooths audio with faster attack than decay", () => {
  const attacked = smoothAudioLevel(0, 1, 0.05);
  const decayed = smoothAudioLevel(1, 0, 0.05);
  assert.ok(attacked > 0.5, `attack should rise quickly, got ${attacked}`);
  assert.ok(1 - decayed < attacked, "decay should fall more slowly than attack rises");
  assert.equal(smoothAudioLevel(0.4, 0.9, 0), 0.4);

  let level = 0;
  for (let step = 0; step < 40; step += 1) level = smoothAudioLevel(level, 0.8, 0.016);
  assert.ok(level > 0.75);
  assert.ok(level <= 0.8);
});

test("speech boundary pulses trigger strongly and decay between words", () => {
  assert.equal(speechBoundaryPulseStrength({ name: "sentence" }), 1);
  assert.equal(speechBoundaryPulseStrength({ name: "word" }), 0.74);
  assert.ok(speechBoundaryPulseStrength({ name: "sentence" }) > speechBoundaryPulseStrength({ name: "word" }));

  const pulsed = pulseSpeechBoundaryLevel(0.1, 0.74);
  assert.equal(pulsed, 0.74);
  const held = pulseSpeechBoundaryLevel(0.9, 0.4);
  assert.equal(held, 0.9);

  const afterShortDecay = decaySpeechPulse(1, 0.05);
  const afterLongDecay = decaySpeechPulse(1, 0.4);
  assert.ok(afterShortDecay < 1 && afterShortDecay > afterLongDecay);
  assert.ok(afterLongDecay < 0.1);
  assert.equal(decaySpeechPulse(0.6, 0), 0.6);
});

test("prefers-reduced-motion suppresses audio-reactive motion", () => {
  assert.equal(prefersReducedMotion({ matches: true }), true);
  assert.equal(prefersReducedMotion({ matches: false }), false);
  assert.equal(prefersReducedMotion(null), false);
  assert.equal(shouldEnableAudioReactiveMotion(true), false);
  assert.equal(shouldEnableAudioReactiveMotion(false), true);
  assert.match(orb, /shouldEnableAudioReactiveMotion\(reducedMotionActive\(\)\)/);
  assert.match(orb, /if \(still\.matches\) \{\s+resetAudioReactive\(\);/);
  assert.match(main, /prefers-reduced-motion: reduce/);
  assert.match(main, /handleReducedMotionChange/);
});

test("orb researching and thinking telemetry respects reduced motion", () => {
  assert.match(orb, /drawResearchRadar/);
  assert.match(orb, /drawThinkingPulses/);
  assert.match(orb, /shouldAnimateHudTelemetry\(still\.matches\)/);
  assert.match(orb, /const reduced = !shouldAnimateHudTelemetry\(still\.matches\)/);
  assert.match(orb, /const t = reduced \? 0 : now \/ 1000/);
});

test("orb keeps the procedural waveform when live audio is absent", () => {
  assert.match(orb, /0\.28 \+ Math\.abs\(Math\.sin\(t \* \(mode === 'speaking' \? 9 : 6\) \+ i \* 0\.55\)\) \* 0\.72/);
  assert.match(orb, /if \(still\.matches\) wave = 0\.45;/);
  assert.match(orb, /liveAudioEnergy/);
  assert.match(orb, /resetAudioReactive/);
});

test("speech-boundary latch keeps reactive mode through pauses longer than 520ms", () => {
  assert.equal(shouldHoldSpeechReactiveMode({
    liveAudio: true,
    speechBoundaryLatched: false,
    elapsedMs: 200,
    holdMs: 520,
    audioSmoothed: 0.2,
    speechPulse: 0.1
  }), true);
  assert.equal(shouldHoldSpeechReactiveMode({
    liveAudio: true,
    speechBoundaryLatched: false,
    elapsedMs: 521,
    holdMs: 520,
    audioSmoothed: 0,
    speechPulse: 0
  }), false);
  assert.equal(shouldHoldSpeechReactiveMode({
    liveAudio: true,
    speechBoundaryLatched: true,
    elapsedMs: 1_200,
    holdMs: 520,
    audioSmoothed: 0,
    speechPulse: 0
  }), true);
  assert.equal(shouldHoldSpeechReactiveMode({
    liveAudio: false,
    speechBoundaryLatched: false,
    elapsedMs: 10
  }), false);
  assert.match(orb, /speechBoundaryLatched = true/);
  assert.match(orb, /shouldHoldSpeechReactiveMode/);
  assert.match(orb, /speechBoundaryLatched && mode === 'speaking'/);
  assert.match(orb, /speechBoundaryLatched = false/);
});

test("voice playback wires onboundary pulses and resets them when speech ends", () => {
  const chunkPlayer = main.slice(main.indexOf("function playSpeechChunk("), main.indexOf("async function playSpeech("));
  assert.match(main, /function attachSpeechBoundaryPulse\(/);
  assert.match(chunkPlayer, /attachSpeechBoundaryPulse\(utterance, generation\)/);
  assert.match(chunkPlayer, /resetSpeechBoundaryPulse\(\)/);
  assert.match(main, /utterance\.onboundary = \(event\) => \{/);
  assert.match(main, /pulseSpeechBoundary\(speechBoundaryPulseStrength\(event\)\)/);
  assert.match(main, /function cancelSpeechPlayback\(\) \{[\s\S]*resetSpeechBoundaryPulse\(\)/);
});

test("listening starts a silent-fail microphone analyser and always releases tracks", () => {
  const audio = readFileSync(new URL("../orb-audio.js", import.meta.url), "utf8");
  assert.match(main, /createMicAudioMonitor/);
  assert.match(audio, /getUserMedia\(\{ audio: true \}\)/);
  assert.match(audio, /createAnalyser/);
  assert.match(audio, /getByteTimeDomainData/);
  assert.match(audio, /getFloatTimeDomainData/);
  assert.match(main, /void startListeningAudioMonitor\(\)/);
  assert.match(main, /void stopListeningAudioMonitor\(\)/);
  assert.match(main, /window\.addEventListener\('pagehide'/);
  const start = main.slice(main.indexOf("function startVoiceRecognition("), main.indexOf("bind('mic-button', 'click'"));
  assert.match(start, /setAssistantMode\('listening'\);\s+void startListeningAudioMonitor\(\);/);
  assert.match(start, /activeRecognition\.start\(\);/);
  assert.doesNotMatch(start, /activeRecognition\.start\(\);\s+void startListeningAudioMonitor\(\);/);
  assert.match(start, /if \(error === 'audio-capture'\) micAudioMonitorDisabled = true;/);
  assert.match(start, /void stopListeningAudioMonitor\(\);/);
});

function createFakeAudioGraph({ rejectMic = false, missingFloat = false } = {}) {
  const stopped = [];
  const disconnected = [];
  const closed = [];
  const frames = [];
  const track = {
    stop() { stopped.push("track"); }
  };
  const stream = {
    getTracks: () => [track]
  };
  const analyser = {
    fftSize: 8,
    smoothingTimeConstant: 0,
    getFloatTimeDomainData: missingFloat ? undefined : (buffer) => { buffer.fill(0.2); },
    getByteTimeDomainData: (buffer) => { buffer.fill(160); },
    disconnect() { disconnected.push("analyser"); }
  };
  const source = {
    connect() {},
    disconnect() { disconnected.push("source"); }
  };
  class FakeAudioContext {
    constructor() {
      this.state = "running";
    }
    createAnalyser() { return analyser; }
    createMediaStreamSource() { return source; }
    async suspend() { this.state = "suspended"; }
    async close() {
      this.state = "closed";
      closed.push("context");
    }
  }
  return {
    stopped,
    disconnected,
    closed,
    frames,
    mediaDevices: {
      async getUserMedia(constraints) {
        assert.deepEqual(constraints, { audio: true });
        if (rejectMic) throw new Error("Permission denied");
        return stream;
      }
    },
    AudioContextCtor: FakeAudioContext,
    requestAnimationFrame(callback) {
      frames.push(callback);
      return frames.length;
    },
    cancelAnimationFrame() {},
    now: (() => {
      let stamp = 0;
      return () => {
        stamp += 16;
        return stamp;
      };
    })()
  };
}

test("microphone analyser reports smoothed levels and cleans up on stop", async () => {
  const graph = createFakeAudioGraph();
  const levels = [];
  const session = await createMicAudioMonitor({
    mediaDevices: graph.mediaDevices,
    AudioContextCtor: graph.AudioContextCtor,
    requestAnimationFrame: graph.requestAnimationFrame,
    cancelAnimationFrame: graph.cancelAnimationFrame,
    now: graph.now,
    onLevel: (level) => levels.push(level)
  });

  assert.equal(session.active, true);
  assert.equal(graph.frames.length, 1);
  graph.frames[0]();
  assert.equal(levels.length, 1);
  assert.ok(levels[0] > 0);
  assert.ok(levels[0] <= 1);

  await session.stop();
  assert.deepEqual(graph.stopped, ["track"]);
  assert.ok(graph.disconnected.includes("source"));
  assert.ok(graph.disconnected.includes("analyser"));
  assert.deepEqual(graph.closed, ["context"]);
  assert.equal(levels.at(-1), 0);
});

test("byte time-domain frames still drive the analyser when float data is missing", async () => {
  const graph = createFakeAudioGraph({ missingFloat: true });
  const levels = [];
  const session = await createMicAudioMonitor({
    mediaDevices: graph.mediaDevices,
    AudioContextCtor: graph.AudioContextCtor,
    requestAnimationFrame: graph.requestAnimationFrame,
    cancelAnimationFrame: graph.cancelAnimationFrame,
    now: graph.now,
    onLevel: (level) => levels.push(level)
  });
  graph.frames[0]();
  assert.ok(levels[0] > 0);
  await session.stop();
});

test("falls back gracefully when Web Audio, getUserMedia, or permission is absent", async () => {
  assert.equal(webAudioMonitorAvailable({}), false);
  assert.equal(webAudioMonitorAvailable({
    mediaDevices: { getUserMedia() {} },
    AudioContextCtor: function AudioContext() {}
  }), true);

  const missingApis = await createMicAudioMonitor({
    mediaDevices: null,
    AudioContextCtor: null,
    onLevel: () => { throw new Error("should not sample"); }
  });
  assert.equal(missingApis.active, false);
  await missingApis.stop();

  const denied = createFakeAudioGraph({ rejectMic: true });
  const deniedSession = await createMicAudioMonitor({
    mediaDevices: denied.mediaDevices,
    AudioContextCtor: denied.AudioContextCtor,
    requestAnimationFrame: denied.requestAnimationFrame,
    cancelAnimationFrame: denied.cancelAnimationFrame,
    now: denied.now
  });
  assert.equal(deniedSession.active, false);
  assert.deepEqual(denied.stopped, []);
});

test("hanging AudioContext.resume times out and stops microphone tracks", async () => {
  const graph = createFakeAudioGraph();
  graph.AudioContextCtor = class HangingAudioContext {
    constructor() {
      this.state = "suspended";
    }
    resume() {
      return new Promise(() => {});
    }
    createAnalyser() { throw new Error("analyser must not start after a resume timeout"); }
    createMediaStreamSource() { throw new Error("source must not start after a resume timeout"); }
    async suspend() { this.state = "suspended"; }
    async close() { this.state = "closed"; }
  };
  const session = await createMicAudioMonitor({
    mediaDevices: graph.mediaDevices,
    AudioContextCtor: graph.AudioContextCtor,
    requestAnimationFrame: graph.requestAnimationFrame,
    cancelAnimationFrame: graph.cancelAnimationFrame,
    now: graph.now,
    resumeTimeoutMs: 20
  });
  assert.equal(session.active, false);
  assert.deepEqual(graph.stopped, ["track"]);
});

test("cancelling during a hanging resume stops microphone tracks", async () => {
  const graph = createFakeAudioGraph();
  let resumeStarted = false;
  graph.AudioContextCtor = class HangingAudioContext {
    constructor() {
      this.state = "suspended";
    }
    resume() {
      resumeStarted = true;
      return new Promise(() => {});
    }
    createAnalyser() { throw new Error("analyser must not start after cancel"); }
    createMediaStreamSource() { throw new Error("source must not start after cancel"); }
    async suspend() { this.state = "suspended"; }
    async close() { this.state = "closed"; }
  };

  let liveSession = null;
  const pending = createMicAudioMonitor({
    mediaDevices: graph.mediaDevices,
    AudioContextCtor: graph.AudioContextCtor,
    requestAnimationFrame: graph.requestAnimationFrame,
    cancelAnimationFrame: graph.cancelAnimationFrame,
    now: graph.now,
    resumeTimeoutMs: 200,
    onSession(session) {
      liveSession = session;
    }
  });

  for (let attempt = 0; attempt < 20 && (!liveSession || !resumeStarted); attempt += 1) {
    await Promise.resolve();
  }
  assert.ok(liveSession, "cleanup must be registered before resume hangs");
  assert.equal(resumeStarted, true);
  await liveSession.stop();
  assert.deepEqual(graph.stopped, ["track"]);
  const session = await pending;
  assert.equal(session.active, false);
});

test("AudioContext.resume rejection stops microphone tracks", async () => {
  const graph = createFakeAudioGraph();
  graph.AudioContextCtor = class RejectingAudioContext {
    constructor() {
      this.state = "suspended";
    }
    resume() {
      return Promise.reject(new Error("resume failed"));
    }
    async suspend() { this.state = "suspended"; }
    async close() { this.state = "closed"; }
  };
  const session = await createMicAudioMonitor({
    mediaDevices: graph.mediaDevices,
    AudioContextCtor: graph.AudioContextCtor,
    requestAnimationFrame: graph.requestAnimationFrame,
    cancelAnimationFrame: graph.cancelAnimationFrame,
    now: graph.now
  });
  assert.equal(session.active, false);
  assert.deepEqual(graph.stopped, ["track"]);
});

test("reduced motion never opens the microphone analyser", async () => {
  let requested = false;
  const session = await createMicAudioMonitor({
    reducedMotion: true,
    mediaDevices: {
      async getUserMedia() {
        requested = true;
        throw new Error("mic should stay closed");
      }
    },
    AudioContextCtor: function AudioContext() {},
    requestAnimationFrame() { return 1; }
  });
  assert.equal(session.active, false);
  assert.equal(requested, false);
});
