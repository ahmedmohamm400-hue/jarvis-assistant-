import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { speechChunkWatchdogMs } from "../voice-utils.js";

const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const orbSource = readFileSync(new URL("../orb.js", import.meta.url), "utf8");

test("browser speech keeps a live utterance reference and resumes a paused engine", async () => {
  assert.match(main, /let activeSpeechUtterance = null/);
  assert.match(main, /activeSpeechUtterance = utterance/);
  assert.match(main, /if \(activeSpeechUtterance === utterance\) activeSpeechUtterance = null/);
  assert.match(main, /if \(window\.speechSynthesis\.paused\) window\.speechSynthesis\.resume\(\)/);

  const speakStart = main.indexOf("function speechSynthesisBusy(");
  const speakEnd = main.indexOf("function waitForSpeechPause(");
  const chunkStart = main.indexOf("async function playSpeechChunk(");
  const chunkEnd = main.indexOf("async function playSpeech(");
  assert.ok(speakStart >= 0 && speakEnd > speakStart);
  assert.ok(chunkStart >= 0 && chunkEnd > chunkStart);

  const spoken = [];
  const resumed = [];
  const cancelled = [];
  const timers = [];
  class FakeUtterance {
    constructor(text) {
      this.text = text;
    }
  }
  const window = {
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      speaking: false,
      pending: false,
      paused: true,
      speak(utterance) {
        spoken.push(utterance);
        this.paused = false;
        this.speaking = true;
      },
      resume() {
        resumed.push(true);
        this.paused = false;
      },
      cancel() {
        cancelled.push(true);
        this.speaking = false;
        this.pending = false;
      }
    },
    setTimeout(callback) {
      timers.push(callback);
      return timers.length;
    },
    clearTimeout() {}
  };
  const context = {
    window,
    SpeechSynthesisUtterance: FakeUtterance,
    activeSpeechUtterance: null,
    speechGeneration: 1,
    voiceLanguage: "en-GB",
    speechRate: 0.93,
    speechPitch: 0.88,
    playCloudChunk: async () => null,
    speechSynthesisAvailable: () => true,
    cloudVoiceHudActive: false,
    updateVoiceReadout() {},
    attachSpeechBoundaryPulse() {},
    resetSpeechBoundaryPulse() {},
    setAssistantMode() {},
    scheduleSpeechInterruptionListener() {},
    speechChunkWatchdogMs
  };
  vm.runInNewContext(
    `${main.slice(speakStart, speakEnd)}\n${main.slice(chunkStart, chunkEnd)}\nthis.playSpeechChunk = playSpeechChunk;\nthis.readActive = () => activeSpeechUtterance;`,
    context
  );

  const playback = context.playSpeechChunk("Good evening, Sir.", 1, { lang: "en-GB" });
  for (let attempt = 0; attempt < 10 && spoken.length === 0; attempt += 1) {
    await Promise.resolve();
  }
  assert.equal(resumed.length, 1, "paused speechSynthesis must resume before speak()");
  assert.equal(spoken.length, 1);
  assert.equal(context.readActive(), spoken[0], "the active utterance must stay referenced during playback");
  spoken[0].onend();
  const outcome = await playback;
  assert.equal(outcome.played, true);
  assert.equal(context.readActive(), null, "finish() must release the utterance reference");
  assert.equal(cancelled.length, 0);
});

test("mobile nav drawer ignores vertical-only address-bar resizes", () => {
  const start = main.indexOf("let lastViewportWidth");
  const end = main.indexOf("setMobileNavigation(false);\nsetMobileView('command-centre');");
  assert.ok(start >= 0 && end > start, "resize listener must track lastViewportWidth");
  const source = main.slice(start, end);

  const closes = [];
  const views = [];
  const listeners = [];
  const window = {
    innerWidth: 390,
    addEventListener(type, handler) {
      listeners.push({ type, handler });
    }
  };
  const context = {
    window,
    document: { body: { dataset: { mobileView: "command-centre" } }, activeElement: null },
    sidebar: { contains: () => false },
    mobileMenuToggle: { focus() {} },
    setMobileView(targetId) {
      views.push(targetId);
    },
    setMobileNavigation(open) {
      closes.push(open);
    }
  };
  vm.runInNewContext(source, context);
  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "resize");

  listeners[0].handler();
  assert.deepEqual(closes, [], "height-only viewport changes must leave the drawer open");
  assert.deepEqual(views, []);

  window.innerWidth = 412;
  listeners[0].handler();
  assert.deepEqual(closes, [false], "a real width change still closes the drawer");
  assert.deepEqual(views, ["command-centre"]);

  window.innerWidth = 1024;
  listeners[0].handler();
  assert.equal(closes.length, 2, "crossing the 980px breakpoint still closes the drawer");
});

function createOrbHarness({ width = 168, reducedMotion = false } = {}) {
  const frames = new Map();
  let nextFrame = 1;
  const cancelled = [];
  const listeners = { document: {}, window: {} };
  const resizeObservers = [];
  const intersectionObservers = [];
  const mutationObservers = [];
  const mediaListeners = [];

  function addListener(bucket, type, handler) {
    (bucket[type] ||= []).push(handler);
  }
  function removeListener(bucket, type, handler) {
    bucket[type] = (bucket[type] || []).filter((entry) => entry !== handler);
  }

  const gradient = { addColorStop() {} };
  const ctx = new Proxy({}, {
    get(target, prop) {
      if (prop === "createRadialGradient") return () => gradient;
      if (typeof prop === "string" && !(prop in target)) return () => {};
      return target[prop];
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    }
  });

  const canvas = {
    className: "",
    width: 0,
    height: 0,
    clientWidth: width,
    clientHeight: width,
    setAttribute() {},
    getContext: () => ctx
  };
  const host = {
    dataset: { mode: "idle" },
    clientWidth: width,
    classList: { add() {} },
    prepend() {},
    querySelector: () => ({ hidden: false })
  };
  const still = {
    matches: reducedMotion,
    addEventListener(type, handler) {
      if (type === "change") mediaListeners.push(handler);
    },
    removeEventListener(type, handler) {
      if (type === "change") {
        const index = mediaListeners.indexOf(handler);
        if (index >= 0) mediaListeners.splice(index, 1);
      }
    }
  };

  const document = {
    hidden: false,
    documentElement: { dataset: { theme: "dark" } },
    getElementById: (id) => (id === "assistant-orb" ? host : null),
    createElement: (tag) => {
      assert.equal(tag, "canvas");
      return canvas;
    },
    addEventListener(type, handler) {
      addListener(listeners.document, type, handler);
    },
    removeEventListener(type, handler) {
      removeListener(listeners.document, type, handler);
    }
  };

  class FakeResizeObserver {
    constructor(callback) {
      this.callback = callback;
      this.targets = [];
      this.disconnected = false;
      resizeObservers.push(this);
    }
    observe(target) {
      this.targets.push(target);
    }
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      this.callback([]);
    }
  }

  class FakeIntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      intersectionObservers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    trigger(isIntersecting) {
      this.callback([{ isIntersecting }]);
    }
  }

  class FakeMutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.disconnected = false;
      mutationObservers.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
    trigger() {
      this.callback([]);
    }
  }

  const window = {
    devicePixelRatio: 1,
    matchMedia(query) {
      assert.equal(query, "(prefers-reduced-motion: reduce)");
      return still;
    },
    requestAnimationFrame(callback) {
      const id = nextFrame;
      nextFrame += 1;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) {
      cancelled.push(id);
      frames.delete(id);
    },
    addEventListener(type, handler) {
      addListener(listeners.window, type, handler);
    },
    removeEventListener(type, handler) {
      removeListener(listeners.window, type, handler);
    },
    ResizeObserver: FakeResizeObserver,
    IntersectionObserver: FakeIntersectionObserver
  };

  return {
    canvas,
    host,
    still,
    document,
    window,
    frames,
    cancelled,
    listeners,
    resizeObservers,
    intersectionObservers,
    mutationObservers,
    mediaListeners,
    FakeMutationObserver,
    setWidth(nextWidth) {
      canvas.clientWidth = nextWidth;
      canvas.clientHeight = nextWidth;
      host.clientWidth = nextWidth;
    },
    flushFrame(now = 16) {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, callback] of pending) callback(now);
    }
  };
}

test("orb loop pauses while hidden or offscreen and resumes when visible again", async () => {
  assert.match(orbSource, /if \(!cachedWidth\) return;/);
  assert.match(orbSource, /IntersectionObserver/);
  assert.match(css, /\[hidden\]\{display:none!important\}/);

  const harness = createOrbHarness({ width: 168 });
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    IntersectionObserver: globalThis.IntersectionObserver,
    performance: globalThis.performance
  };

  globalThis.document = harness.document;
  globalThis.window = harness.window;
  globalThis.MutationObserver = harness.FakeMutationObserver;
  globalThis.ResizeObserver = harness.window.ResizeObserver;
  globalThis.IntersectionObserver = harness.window.IntersectionObserver;
  if (!globalThis.performance) globalThis.performance = { now: () => 0 };

  try {
    await import(`../orb.js?mobile-ux=${Date.now()}`);
    assert.equal(harness.frames.size, 1, "visible orb starts the animation loop");
    harness.flushFrame(32);
    assert.equal(harness.frames.size, 1, "visible orb keeps requesting frames");

    harness.setWidth(0);
    harness.resizeObservers[0].trigger();
    assert.equal(harness.frames.size, 0, "collapsed/hidden orb must pause requestAnimationFrame");

    harness.setWidth(168);
    harness.resizeObservers[0].trigger();
    assert.equal(harness.frames.size, 1, "ResizeObserver resumes the loop when the orb is shown again");

    harness.intersectionObservers[0].trigger(false);
    assert.equal(harness.frames.size, 0, "offscreen orb must pause requestAnimationFrame");

    harness.intersectionObservers[0].trigger(true);
    assert.equal(harness.frames.size, 1, "IntersectionObserver resumes the loop when the orb is onscreen");

    harness.still.matches = true;
    harness.mediaListeners[0]();
    assert.equal(harness.frames.size, 0, "prefers-reduced-motion keeps the orb on a still frame");

    harness.still.matches = false;
    harness.mediaListeners[0]();
    assert.equal(harness.frames.size, 1);

    harness.host.destroyOrbLoop();
    assert.equal(harness.frames.size, 0, "destroy stops the animation loop");
    assert.equal(harness.resizeObservers[0].disconnected, true);
    assert.equal(harness.intersectionObservers[0].disconnected, true);
    harness.resizeObservers[0].trigger();
    harness.intersectionObservers[0].trigger(true);
    assert.equal(harness.frames.size, 0, "destroyed orb must not resume");
  } finally {
    globalThis.document = previous.document;
    globalThis.window = previous.window;
    globalThis.MutationObserver = previous.MutationObserver;
    globalThis.ResizeObserver = previous.ResizeObserver;
    globalThis.IntersectionObserver = previous.IntersectionObserver;
    if (previous.performance) globalThis.performance = previous.performance;
  }
});

test("persisted pagehide pauses the orb and pageshow restarts it without dropping observers", async () => {
  assert.match(orbSource, /if \(event\?\.persisted\) \{\s+stopLoop\(\);/);
  assert.match(orbSource, /window\.addEventListener\('pageshow', handlePageShow\)/);
  assert.match(orbSource, /function handlePageHide\(event\) \{[\s\S]*destroyOrbLoop\(\);/);

  const harness = createOrbHarness({ width: 168 });
  const previous = {
    document: globalThis.document,
    window: globalThis.window,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    IntersectionObserver: globalThis.IntersectionObserver,
    performance: globalThis.performance
  };

  globalThis.document = harness.document;
  globalThis.window = harness.window;
  globalThis.MutationObserver = harness.FakeMutationObserver;
  globalThis.ResizeObserver = harness.window.ResizeObserver;
  globalThis.IntersectionObserver = harness.window.IntersectionObserver;
  if (!globalThis.performance) globalThis.performance = { now: () => 0 };

  try {
    await import(`../orb.js?bfcache=${Date.now()}`);
    assert.equal(harness.frames.size, 1, "visible orb starts the animation loop");
    assert.equal((harness.listeners.window.pagehide || []).length, 1);
    assert.equal((harness.listeners.window.pageshow || []).length, 1);
    assert.equal((harness.listeners.document.visibilitychange || []).length, 1);
    assert.equal(harness.mutationObservers.length, 2);

    harness.listeners.window.pagehide[0]({ persisted: true });
    assert.equal(harness.frames.size, 0, "persisted pagehide must pause requestAnimationFrame");
    assert.equal(harness.resizeObservers[0].disconnected, false, "ResizeObserver stays connected across bfcache");
    assert.equal(harness.intersectionObservers[0].disconnected, false, "IntersectionObserver stays connected across bfcache");
    assert.equal(harness.mutationObservers[0].disconnected, false, "themeObserver stays connected across bfcache");
    assert.equal(harness.mutationObservers[1].disconnected, false, "modeObserver stays connected across bfcache");
    assert.equal((harness.listeners.document.visibilitychange || []).length, 1, "visibilitychange stays bound across bfcache");
    assert.equal((harness.listeners.window.pagehide || []).length, 1);
    assert.equal((harness.listeners.window.pageshow || []).length, 1);

    harness.listeners.window.pageshow[0]({ persisted: true });
    assert.equal(harness.frames.size, 1, "pageshow restarts the loop after a persisted restore");
    harness.flushFrame(48);
    assert.equal(harness.frames.size, 1, "restored orb keeps requesting frames");

    harness.resizeObservers[0].trigger();
    assert.equal(harness.frames.size, 1, "ResizeObserver still resumes the loop after bfcache restore");
    harness.intersectionObservers[0].trigger(false);
    assert.equal(harness.frames.size, 0, "IntersectionObserver still pauses an offscreen restored orb");
    harness.intersectionObservers[0].trigger(true);
    assert.equal(harness.frames.size, 1, "IntersectionObserver still resumes an onscreen restored orb");

    harness.listeners.window.pagehide[0]({ persisted: false });
    assert.equal(harness.frames.size, 0, "a real unload still stops the animation loop");
    assert.equal(harness.resizeObservers[0].disconnected, true);
    assert.equal(harness.intersectionObservers[0].disconnected, true);
    assert.equal(harness.mutationObservers[0].disconnected, true);
    assert.equal(harness.mutationObservers[1].disconnected, true);
    assert.equal((harness.listeners.document.visibilitychange || []).length, 0);
    harness.listeners.window.pageshow[0]?.({ persisted: true });
    assert.equal(harness.frames.size, 0, "destroyed orb must not resume on pageshow");
  } finally {
    globalThis.document = previous.document;
    globalThis.window = previous.window;
    globalThis.MutationObserver = previous.MutationObserver;
    globalThis.ResizeObserver = previous.ResizeObserver;
    globalThis.IntersectionObserver = previous.IntersectionObserver;
    if (previous.performance) globalThis.performance = previous.performance;
  }
});

test("pageshow restarts reminder checks and the active Focus Studio interval after bfcache", () => {
  assert.match(main, /window\.addEventListener\('pageshow', \(\) => \{\s+startReminderChecks\(\);/);
  assert.match(main, /if \(!focusActive\) return;\s+focusRemaining = Math\.max\(0, Math\.ceil\(\(focusEndsAt - Date\.now\(\)\) \/ 1000\)\);\s+stopFocusInterval\(\);/);

  const reminderStart = main.indexOf("function startReminderChecks(");
  const reminderEnd = main.indexOf("document.addEventListener('visibilitychange'");
  const reminderHideStart = main.indexOf("window.addEventListener('pagehide', () => {\n  if (reminderTimer !== null)");
  const reminderHideEnd = main.indexOf("if (typeof reducedMotionQuery.addEventListener");
  const stopFocusStart = main.indexOf("function stopFocusInterval(");
  const stopFocusEnd = main.indexOf("function finishFocus(");
  const restoreStart = main.indexOf("window.addEventListener('pagehide', () => { if (focusActive)");
  assert.ok(reminderStart >= 0 && reminderEnd > reminderStart);
  assert.ok(reminderHideStart >= 0 && reminderHideEnd > reminderHideStart);
  assert.ok(stopFocusStart >= 0 && stopFocusEnd > stopFocusStart);
  assert.ok(restoreStart >= 0);

  const intervals = new Map();
  let nextInterval = 1;
  const listeners = { pagehide: [], pageshow: [] };
  const window = {
    setInterval(callback, ms) {
      const id = nextInterval;
      nextInterval += 1;
      intervals.set(id, { callback, ms });
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    addEventListener(type, handler) {
      (listeners[type] ||= []).push(handler);
    }
  };
  const reminderChecks = [];
  const focusTicks = [];
  const context = {
    window,
    reminderTimer: null,
    voiceSessionActive: true,
    voiceInputPending: true,
    voiceRestartTimer: null,
    recognition: null,
    checkDueReminders() {
      reminderChecks.push(Date.now());
    },
    cancelSpeechPlayback() {},
    stopListeningAudioMonitor: async () => {},
    focusActive: true,
    focusEndsAt: Date.now() + 90_000,
    focusRemaining: 12,
    focusInterval: null,
    persistFocus() {},
    finishFocus() {
      context.focusActive = false;
    },
    tickFocus() {
      focusTicks.push(context.focusRemaining);
      context.focusRemaining = Math.max(0, Math.ceil((context.focusEndsAt - Date.now()) / 1000));
    }
  };

  vm.runInNewContext(
    `${main.slice(reminderStart, reminderEnd)}
     ${main.slice(reminderHideStart, reminderHideEnd)}
     ${main.slice(stopFocusStart, stopFocusEnd)}
     ${main.slice(restoreStart)}
     this.startReminderChecks = startReminderChecks;
     this.stopFocusInterval = stopFocusInterval;`,
    context
  );

  context.startReminderChecks();
  context.focusInterval = window.setInterval(context.tickFocus, 250);
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 15_000).length, 1);
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 250).length, 1);

  for (const handler of listeners.pagehide) handler({ persisted: true });
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 15_000).length, 0, "pagehide must stop reminder checks");
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 250).length, 0, "pagehide must stop the Focus Studio interval");

  const beforeShow = Date.now();
  for (const handler of listeners.pageshow) handler({ persisted: true });
  assert.equal(reminderChecks.length >= 2, true, "pageshow must restart reminder checks");
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 15_000).length, 1, "pageshow must restore a single reminder interval");
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 250).length, 1, "pageshow must restore a single Focus Studio interval");
  assert.ok(context.focusRemaining >= 89 && context.focusRemaining <= 90, "pageshow must recompute focusRemaining from focusEndsAt");
  assert.ok(beforeShow <= Date.now());

  for (const handler of listeners.pageshow) handler({ persisted: true });
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 15_000).length, 1, "repeat pageshow must not duplicate reminder intervals");
  assert.equal([...intervals.values()].filter((timer) => timer.ms === 250).length, 1, "repeat pageshow must not duplicate Focus Studio intervals");
});
