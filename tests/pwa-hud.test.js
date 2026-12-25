import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../public/manifest.webmanifest", import.meta.url), "utf8"));
const svg = readFileSync(new URL("../public/arc-reactor.svg", import.meta.url), "utf8");
const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodeRgbPng(buffer) {
  assert.equal(buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), true);
  let offset = 8;
  let width = 0;
  let height = 0;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString("ascii");
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      assert.equal(data[8], 8);
      assert.equal(data[9], 2);
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 3;
  const pixels = Buffer.alloc(height * stride);
  let src = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[src];
    src += 1;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= 3 ? pixels[y * stride + x - 3] : 0;
      const up = y > 0 ? pixels[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= 3 ? pixels[(y - 1) * stride + x - 3] : 0;
      const value = raw[src];
      src += 1;
      let recon = value;
      if (filter === 1) recon = (value + left) & 255;
      else if (filter === 2) recon = (value + up) & 255;
      else if (filter === 3) recon = (value + Math.floor((left + up) / 2)) & 255;
      else if (filter === 4) recon = (value + paeth(left, up, upLeft)) & 255;
      else assert.equal(filter, 0);
      pixels[y * stride + x] = recon;
    }
  }
  return {
    width,
    height,
    pixel(x, y) {
      const i = (y * width + x) * 3;
      return [pixels[i], pixels[i + 1], pixels[i + 2]];
    }
  };
}

function near(actual, expected, tolerance = 18) {
  return actual.every((channel, index) => Math.abs(channel - expected[index]) <= tolerance);
}

test("PWA manifest names J.A.R.V.I.S. and points at Arc Reactor icons", () => {
  assert.equal(manifest.name, "J.A.R.V.I.S.");
  assert.equal(manifest.short_name, "J.A.R.V.I.S.");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#07111e");
  assert.equal(manifest.background_color, "#07111e");
  const sources = manifest.icons.map((icon) => icon.src);
  assert.ok(sources.includes("/arc-reactor.svg"));
  assert.ok(sources.includes("/icon-192.png"));
  assert.ok(sources.includes("/icon-512.png"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "192x192" && icon.type === "image/png"));
  assert.ok(manifest.icons.some((icon) => icon.sizes === "512x512" && icon.type === "image/png"));
  assert.match(headers, /\/manifest\.webmanifest[\s\S]*Content-Type: application\/manifest\+json/);
});

test("dashboard head wires the manifest, Arc Reactor icons, and iOS standalone HUD tags", () => {
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/arc-reactor\.svg">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\/apple-touch-icon\.png">/);
  assert.match(html, /<meta name="theme-color" content="#07111e">/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(html, /<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">/);
});

test("Arc Reactor SVG is a crisp cyan HUD mark on the PWA background", () => {
  assert.match(svg, /<svg[\s\S]*viewBox="0 0 512 512"/);
  assert.match(svg, /fill="#07111e"/);
  assert.match(svg, /#61d9f6/);
  assert.match(svg, /#e9fdff|#ffffff/);
  assert.doesNotMatch(svg, /placeholder|lorem|TODO/i);
});

test("PNG icons are real high-contrast Arc Reactor rasters, not placeholders", () => {
  const files = [
    ["../public/apple-touch-icon.png", 180],
    ["../public/icon-192.png", 192],
    ["../public/icon-512.png", 512]
  ];
  for (const [relative, size] of files) {
    const png = decodeRgbPng(readFileSync(new URL(relative, import.meta.url)));
    assert.equal(png.width, size, relative);
    assert.equal(png.height, size, relative);
    const corner = png.pixel(2, 2);
    const centre = png.pixel(Math.floor(size / 2), Math.floor(size / 2));
    assert.equal(near(corner, [7, 17, 30], 10), true, `${relative} corner ${corner}`);
    assert.ok(centre[1] > 180 && centre[2] > 180, `${relative} core should be bright cyan/white, got ${centre}`);
    assert.ok(centre[0] + centre[1] + centre[2] > corner[0] + corner[1] + corner[2] + 200);
  }
});

test("standalone PWA HUD keeps the topbar and sidebar clear of iOS safe-area insets", () => {
  assert.match(html, /viewport-fit=cover/);
  assert.match(html, /apple-mobile-web-app-status-bar-style" content="black-translucent"/);
  assert.match(css, /\.main-area\{[^}]*env\(safe-area-inset-top\)/);
  assert.match(css, /\.sidebar\{[^}]*env\(safe-area-inset-top\)/);
  assert.match(
    css,
    /\.main-area \{[^}]*padding: env\(safe-area-inset-top\) max\(12px, env\(safe-area-inset-right\)\) max\(8px, env\(safe-area-inset-bottom\)\) max\(12px, env\(safe-area-inset-left\)\);/
  );
  assert.match(
    css,
    /\.sidebar\{[^}]*padding:calc\(20px \+ env\(safe-area-inset-top\)\) 16px calc\(22px \+ env\(safe-area-inset-bottom\)\)/
  );
  assert.match(css, /\.main-area\{padding-top:env\(safe-area-inset-top\)\}/);
});

test("response HUD exposes Copy and Retry controls under the reply shell", () => {
  assert.match(html, /class="response-shell"/);
  assert.match(html, /id="response-actions"/);
  assert.match(html, /id="response-copy"[^>]*hidden[^>]*disabled/);
  assert.match(html, /id="response-retry"[^>]*hidden[^>]*disabled/);
  assert.match(html, /aria-label="Copy reply"/);
  assert.match(html, /aria-label="Retry last message"/);
  assert.match(css, /\.response-action\{[^}]*min-width:44px;[^}]*min-height:44px;/);
});

test("Copy reuses copyHudCode and Retry re-sends the last failed chat prompt", () => {
  assert.match(main, /import \{ copyHudCode, renderMarkdown \} from '\.\/markdown-utils\.js'/);
  assert.match(main, /function syncResponseActions\(/);
  assert.match(main, /void copyHudCode\(text, button\)/);
  assert.match(main, /bind\('response-retry', 'click'/);
  assert.match(main, /void talk\(lastChatPrompt\)/);
  assert.match(main, /lastTurnFailed = true/);
  assert.match(main, /chatAbortReason === 'timeout'|The request took too long and was stopped/);
  const talk = main.slice(main.indexOf("async function talk(message)"), main.indexOf("bind('login-form', 'submit'"));
  assert.match(talk, /lastChatPrompt = prompt;\s+lastTurnFailed = false;/);
  assert.match(talk, /if \(chatAbortReason === 'barge-in'\) return;\s+lastTurnFailed = true;/);
});

test("HUD action strip hides Copy until a reply exists and shows Retry only after failure", () => {
  const start = main.indexOf("function currentCopyableReply()");
  const end = main.indexOf("function speechSynthesisAvailable()");
  assert.ok(start >= 0 && end > start);

  const elements = {
    "response-copy": { hidden: true, disabled: true, textContent: "Copy" },
    "response-retry": { hidden: true, disabled: true, textContent: "Retry" },
    "response-actions": { hidden: true }
  };
  const context = {
    lastReply: "",
    lastChatPrompt: "",
    lastTurnFailed: false,
    chatPending: false,
    chatStreamActive: false,
    $(id) {
      return elements[id] || null;
    }
  };
  vm.runInNewContext(
    `${main.slice(start, end)}\nthis.syncResponseActions = syncResponseActions;`,
    context
  );

  context.syncResponseActions();
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-retry"].hidden, true);
  assert.equal(elements["response-actions"].hidden, true);

  context.lastReply = "Ready when you are, Sir.";
  context.syncResponseActions();
  assert.equal(elements["response-copy"].hidden, false);
  assert.equal(elements["response-copy"].disabled, false);
  assert.equal(elements["response-retry"].hidden, true);
  assert.equal(elements["response-actions"].hidden, false);

  context.lastChatPrompt = "Status report";
  context.lastTurnFailed = true;
  context.syncResponseActions();
  assert.equal(elements["response-retry"].hidden, false);
  assert.equal(elements["response-retry"].disabled, false);

  context.chatPending = true;
  context.syncResponseActions();
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-retry"].hidden, true);
});

test("clearing chat resets Retry so a stale failed turn cannot linger", () => {
  const clearer = main.slice(main.indexOf("async function clearSavedConversation("), main.indexOf("function renderResponse("));
  const wipeStart = clearer.indexOf("wipeLocal: () => {");
  const wipeEnd = clearer.indexOf("      }\n    });", wipeStart);
  assert.ok(wipeStart >= 0 && wipeEnd > wipeStart, "conversation wipeLocal must stay in clearSavedConversation");
  const wipe = clearer.slice(wipeStart, wipeEnd);
  assert.match(wipe, /lastChatPrompt = ''/);
  assert.match(wipe, /lastTurnFailed = false/);
  assert.match(wipe, /syncResponseActions\(\)/);

  const start = main.indexOf("function currentCopyableReply()");
  const end = main.indexOf("function speechSynthesisAvailable()");
  assert.ok(start >= 0 && end > start);

  const elements = {
    "response-copy": { hidden: false, disabled: false, textContent: "Copy" },
    "response-retry": { hidden: false, disabled: false, textContent: "Retry" },
    "response-actions": { hidden: false }
  };
  const context = {
    lastReply: "The request took too long and was stopped. Please try again.",
    lastChatPrompt: "Status report",
    lastTurnFailed: true,
    chatPending: false,
    chatStreamActive: false,
    conversationHistory: [{ role: "user", content: "Status report" }],
    savedConversation: [{ role: "user", content: "Status report" }],
    storage: { set() {} },
    resetReadyState: true,
    renderConversationLog() {},
    renderResponse() {},
    $(id) {
      return elements[id] || null;
    }
  };
  vm.runInNewContext(
    `${main.slice(start, end)}\nthis.syncResponseActions = syncResponseActions;\nthis.wipeLocal = () => {\n${wipe.replace("wipeLocal: () => {", "").replace(/\}\s*$/, "")}\n};`,
    context
  );

  context.syncResponseActions();
  assert.equal(elements["response-retry"].hidden, false);

  context.wipeLocal();
  assert.equal(context.lastChatPrompt, "");
  assert.equal(context.lastTurnFailed, false);
  assert.equal(elements["response-retry"].hidden, true);
  assert.equal(elements["response-retry"].disabled, true);
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-actions"].hidden, true);
});

test("starting a new chat keeps lastReply empty and Copy/Retry hidden after confirmation", async () => {
  const clearer = main.slice(main.indexOf("async function clearSavedConversation("), main.indexOf("function renderResponse("));
  assert.match(clearer, /respond\(successMessage \|\| 'Saved conversation history cleared\.', \{ speak: false, recordLastReply: false \}\)/);
  assert.match(main, /successMessage: 'A new conversation is ready\.'/);
  assert.match(main, /resetReadyState: true/);

  const start = main.indexOf("function currentCopyableReply()");
  const end = main.indexOf("function speechSynthesisAvailable()");
  const respondStart = main.indexOf("function respond(message, options = {})");
  const respondEnd = main.indexOf("function speechText(");
  assert.ok(start >= 0 && end > start);
  assert.ok(respondStart >= 0 && respondEnd > respondStart);

  const elements = {
    "response-copy": { hidden: false, disabled: false, textContent: "Copy" },
    "response-retry": { hidden: false, disabled: false, textContent: "Retry" },
    "response-actions": { hidden: false },
    response: { textContent: "Ready when you are, Sir.", dataset: {} }
  };
  const context = {
    lastReply: "Ready when you are, Sir.",
    lastChatPrompt: "Status report",
    lastTurnFailed: true,
    chatPending: false,
    chatStreamActive: false,
    conversationHistory: [{ role: "user", content: "Status report" }],
    savedConversation: [{ role: "assistant", content: "Ready when you are, Sir." }],
    streamedReplyText: "Ready when you are, Sir.",
    speakReplies: false,
    loginPassword: "",
    storage: { set() {} },
    window: { confirm: () => true },
    isChatUnlocked: () => true,
    chatAuthHeaders: () => ({}),
    fetch: async () => ({ ok: true }),
    readHistoryResponse: async () => ({}),
    clearConversationAfterServerConfirm: async ({ wipeLocal }) => {
      wipeLocal();
    },
    renderConversationLog() {},
    renderResponse(message) {
      elements.response.textContent = String(message ?? "");
      context.syncResponseActions();
    },
    renderMarkdown(element, message) {
      element.textContent = String(message ?? "");
    },
    cancelStreamingRender() {},
    asText(value) { return String(value ?? ""); },
    safeExternalUrl() { return ""; },
    document: { createElement() { return { append() {}, className: "" }; }, createTextNode() { return {}; } },
    setAssistantMode() {},
    returnToIdle() {},
    speak: async () => false,
    showToast() {},
    $(id) {
      return elements[id] || null;
    }
  };

  vm.runInNewContext(
    `${main.slice(start, end)}
     ${main.slice(respondStart, respondEnd)}
     ${clearer}
     this.syncResponseActions = syncResponseActions;
     this.respond = respond;
     this.clearSavedConversation = clearSavedConversation;`,
    context
  );

  context.syncResponseActions();
  assert.equal(elements["response-copy"].hidden, false);

  await context.clearSavedConversation({
    confirmMessage: "Start a new conversation? This clears the saved chat history.",
    successMessage: "A new conversation is ready.",
    resetReadyState: true
  });

  assert.equal(context.lastReply, "");
  assert.equal(context.lastChatPrompt, "");
  assert.equal(context.lastTurnFailed, false);
  assert.equal(elements.response.textContent, "A new conversation is ready.");
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-copy"].disabled, true);
  assert.equal(elements["response-retry"].hidden, true);
  assert.equal(elements["response-retry"].disabled, true);
  assert.equal(elements["response-actions"].hidden, true);
});
