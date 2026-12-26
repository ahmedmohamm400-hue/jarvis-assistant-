import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { speechChunkWatchdogMs } from "../voice-utils.js";

const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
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
    liveVoiceTranscript: "",
    voiceUserTyping: false,
    recognition: null,
    clearVoiceTypingTimer() {},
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

function clickable(dataset = {}) {
  const listeners = [];
  return {
    dataset,
    addEventListener(type, handler) {
      if (type === "click") listeners.push(handler);
    },
    click() {
      for (const handler of listeners) handler();
    }
  };
}

function runMobileShortcutHelpers({ innerWidth = 390, drawerOpen = true } = {}) {
  const start = main.indexOf("function isCompactPhoneLayout(");
  const end = main.indexOf("function renderMemories(");
  assert.ok(start >= 0 && end > start, "mobile shortcut helpers must stay next to the quick-action handlers");
  const source = `${main.slice(start, end)}
    this.prefillChatInput = prefillChatInput;
    this.openCommandLibrary = openCommandLibrary;
    this.revealChatComposer = revealChatComposer;
    this.switchMobileView = switchMobileView;`;

  const views = [];
  const navigation = [];
  const talks = [];
  const libraryScrolls = [];
  const commandCentreScrolls = [];
  let searchFocused = false;
  const input = {
    value: "",
    focused: false,
    selection: null,
    focus() { this.focused = true; },
    setSelectionRange(start, end) { this.selection = [start, end]; }
  };
  const promptButton = clickable({ prompt: "Help me identify my three highest-impact priorities and build a realistic plan for today." });
  const researchButton = clickable({ prefill: "Research " });
  const context = {
    window: { innerWidth },
    document: {
      querySelectorAll(selector) {
        if (selector === "[data-prompt]") return [promptButton];
        if (selector === "[data-prefill]") return [researchButton];
        return [];
      }
    },
    sidebar: { classList: { contains: (name) => drawerOpen && name === "is-open" } },
    setMobileView(targetId) { views.push(targetId); },
    setMobileNavigation(open) { navigation.push(open); },
    $(id) {
      if (id === "message") return input;
      if (id === "command-library") return { scrollIntoView() { libraryScrolls.push(true); } };
      if (id === "command-search") return { focus() { searchFocused = true; } };
      if (id === "command-centre") return { scrollIntoView() { commandCentreScrolls.push(true); } };
      return null;
    },
    unlockSpeechAudio() {},
    talk(message) { talks.push(message); }
  };
  vm.runInNewContext(source, context);
  return {
    context,
    input,
    views,
    navigation,
    talks,
    promptButton,
    researchButton,
    libraryScrolls,
    commandCentreScrolls,
    openCommandLibrary: context.openCommandLibrary,
    get searchFocused() { return searchFocused; }
  };
}

test("Research quick action prefills the chat input, places the cursor at the end, and focuses it", () => {
  assert.match(html, /data-prefill="Research "/);
  assert.doesNotMatch(html, /data-prompt="Research the latest information on the topic I provide/);
  assert.match(main, /function prefillChatInput\(value\)/);
  assert.match(main, /prefillChatInput\(button\.dataset\.prefill \?\? 'Research '\)/);
  assert.doesNotMatch(main, /talk\(button\.dataset\.prompt \?\? ''\);\s*\}\);[\s\S]{0,80}Research/);

  const mobile = runMobileShortcutHelpers({ innerWidth: 390, drawerOpen: true });
  mobile.researchButton.click();
  assert.deepEqual(mobile.views, ["command-centre"]);
  assert.deepEqual(mobile.navigation, [false], "Research must close the open mobile drawer");
  assert.equal(mobile.input.value, "Research ");
  assert.equal(mobile.input.focused, true);
  assert.deepEqual(mobile.input.selection, [9, 9], "cursor must sit after the trailing space");
  assert.deepEqual(mobile.talks, [], "Research must not fire a placeholder web search");

  const desktop = runMobileShortcutHelpers({ innerWidth: 1200, drawerOpen: false });
  desktop.researchButton.click();
  assert.deepEqual(desktop.views, [], "desktop Research still prefills without switching the stacked mobile view");
  assert.equal(desktop.input.value, "Research ");
  assert.equal(desktop.input.focused, true);
  assert.deepEqual(desktop.talks, []);
});

test("mobile shortcut taps switch to the visible panel instead of a hidden view", () => {
  assert.match(main, /function switchMobileView\(targetId\)/);
  assert.match(main, /setMobileView\(targetId\)/);
  assert.match(main, /revealChatComposer\(\)/);
  assert.match(main, /openCommandLibrary\(\)/);
  assert.match(main, /switchMobileView\('command-library'\)/);
  assert.match(main, /switchMobileView\('command-centre'\)/);

  const shortcuts = runMobileShortcutHelpers({ innerWidth: 430, drawerOpen: true });
  shortcuts.promptButton.click();
  assert.deepEqual(shortcuts.views, ["command-centre"]);
  assert.deepEqual(shortcuts.navigation, [false]);
  assert.equal(shortcuts.talks.length, 1);

  shortcuts.openCommandLibrary();
  assert.deepEqual(shortcuts.views, ["command-centre", "command-library"]);
  assert.deepEqual(shortcuts.navigation, [false, false]);
  assert.equal(shortcuts.libraryScrolls.length, 1);
  assert.equal(shortcuts.searchFocused, true);

  const commandClick = main.slice(
    main.indexOf("button.append(title, label); button.addEventListener('click', () => {"),
    main.indexOf("fragment.append(button);")
  );
  assert.match(commandClick, /revealChatComposer\(\)/);
  assert.match(commandClick, /void talk\(item\.prompt\)/);

  const library = {
    views: [],
    talks: [],
    input: { value: "" },
    click: null
  };
  const commandButton = {
    append() {},
    addEventListener(type, handler) {
      if (type === "click") library.click = handler;
    }
  };
  vm.runInNewContext(commandClick, {
    button: commandButton,
    title: {},
    label: {},
    item: { prompt: "Research this subject" },
    $: (id) => (id === "message" ? library.input : { scrollIntoView() {} }),
    revealChatComposer() { library.views.push("command-centre"); },
    talk(prompt) { library.talks.push(prompt); }
  });
  assert.equal(typeof library.click, "function");
  library.click();
  assert.equal(library.input.value, "Research this subject");
  assert.deepEqual(library.views, ["command-centre"]);
  assert.deepEqual(library.talks, ["Research this subject"]);
});

test("phone chat form stacks through 760px with side-by-side chat actions and 44px targets", () => {
  assert.match(css, /@media \(max-width: 760px\) \{\s*\.chat-form \{\s*display: grid;/);
  assert.match(css, /#new-conversation \{ grid-column: 1; \}/);
  assert.match(css, /#clear-conversation \{ grid-column: 2; \}/);
  assert.match(css, /\.chat-form input \{\s*grid-column: 1 \/ -1;\s*min-height: 44px;\s*font-size: 16px;/);
  assert.match(css, /\.send-button \{\s*grid-column: 1;\s*min-height: 44px;/);
  assert.match(css, /\.mic-button \{\s*grid-column: 2;\s*grid-row: 2;\s*min-width: 44px;\s*min-height: 44px;/);
  assert.doesNotMatch(css, /@media\(max-width:420px\)\{[^}]*\.chat-form\{display:grid/);
  assert.match(
    css,
    /@media \(max-width: 760px\) \{\s*\.chat-form input, \.login-form input, \.module input, \.module textarea, \.module select, \.library-search input, \.library-controls select \{ font-size: 16px; \}/
  );
});

test("mobile replies, history, and source chips stay readable and tappable", () => {
  assert.match(css, /#response,\s*\.command-panel \.response,\s*\.conversation-text \{\s*font-size: 16px;\s*line-height: 1\.55;/);
  assert.match(css, /\.command-panel \.response\{font-size:16px;line-height:1\.55;text-align:left\}/);
  assert.match(css, /\.response-sources a \{\s*display: inline-flex;[\s\S]*min-height: 44px;[\s\S]*padding: 10px 14px;/);
  assert.match(main, /block\.className = 'response-sources'/);
  assert.match(main, /label\.className = 'response-sources-label'/);
  assert.doesNotMatch(main, /document\.createTextNode\(' · '\)/);
});
