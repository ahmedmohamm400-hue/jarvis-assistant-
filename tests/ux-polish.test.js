import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const labJs = readFileSync(new URL("../public/lab.js", import.meta.url), "utf8");
const labHtml = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");

function navLink(href, active = false) {
  const classes = new Set(active ? ["nav-link", "active"] : ["nav-link"]);
  return {
    getAttribute: (name) => (name === "href" ? href : null),
    classList: {
      toggle(name, force) {
        if (force) classes.add(name);
        else classes.delete(name);
      },
      contains: (name) => classes.has(name)
    }
  };
}

function runDesktopNavHelpers({ innerWidth, scrollY, links }) {
  const start = main.indexOf("const desktopNavLinks");
  const end = main.indexOf("if ('IntersectionObserver' in window)");
  assert.ok(start >= 0 && end > start, "desktop nav helpers must stay next to the IntersectionObserver");
  const source = `${main.slice(start, end)}\nthis.activateCommandCentreAtTop = activateCommandCentreAtTop;\nthis.onDesktopNavScroll = onDesktopNavScroll;`;
  const frames = [];
  const listeners = [];
  const window = {
    innerWidth,
    scrollY,
    requestAnimationFrame(callback) {
      frames.push(callback);
      return frames.length;
    },
    addEventListener(type, handler, options) {
      listeners.push({ type, handler, options });
    }
  };
  const context = {
    window,
    document: {
      querySelectorAll: () => links,
      querySelector: () => null
    }
  };
  vm.runInNewContext(source, context);
  return { context, window, frames, listeners, links };
}

test("desktop sidebar scroll listener reactivates command centre at the top", () => {
  const links = [
    navLink("#command-centre", false),
    navLink("#quick-start", true)
  ];
  const { context, window, frames, listeners } = runDesktopNavHelpers({
    innerWidth: 1200,
    scrollY: 240,
    links
  });

  assert.equal(listeners.length, 1);
  assert.equal(listeners[0].type, "scroll");
  assert.equal(listeners[0].options?.passive, true);
  assert.equal(links[0].classList.contains("active"), false);
  assert.equal(links[1].classList.contains("active"), true);

  window.scrollY = 12;
  listeners[0].handler();
  listeners[0].handler();
  assert.equal(frames.length, 1, "scroll handling must be throttled to one animation frame");
  frames[0]();
  assert.equal(links[0].classList.contains("active"), true);
  assert.equal(links[1].classList.contains("active"), false);

  window.scrollY = 0;
  window.innerWidth = 700;
  links[0].classList.toggle("active", false);
  links[1].classList.toggle("active", true);
  assert.equal(context.activateCommandCentreAtTop(), false);
  assert.equal(links[1].classList.contains("active"), true);
});

function createLabContext({ storedTheme = null, prefersLight = false } = {}) {
  const html = { dataset: { theme: "dark" } };
  const body = { dataset: { theme: "dark" } };
  const form = { addEventListener() {} };
  const elements = {
    f: form,
    send: { disabled: false },
    status: { textContent: "" },
    password: { value: "" },
    request: { value: "" }
  };
  const storageListeners = [];
  const schemeListeners = [];
  const store = new Map();
  if (storedTheme !== null) store.set("jarvis_theme", storedTheme);
  const colourScheme = {
    matches: prefersLight,
    addEventListener(type, handler) {
      if (type === "change") schemeListeners.push(handler);
    }
  };
  const context = {
    document: {
      documentElement: html,
      body,
      getElementById: (id) => elements[id] || null
    },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null)
    },
    window: {
      matchMedia(query) {
        assert.equal(query, "(prefers-color-scheme: light)");
        return colourScheme;
      },
      addEventListener(type, handler) {
        if (type === "storage") storageListeners.push(handler);
      }
    },
    fetch: async () => ({ ok: true, json: async () => ({}) })
  };
  vm.runInNewContext(labJs, context);
  return { html, body, store, storageListeners, schemeListeners, colourScheme };
}

test("lab loads the saved dashboard theme and falls back to the colour scheme", () => {
  const savedLight = createLabContext({ storedTheme: JSON.stringify("light"), prefersLight: false });
  assert.equal(savedLight.html.dataset.theme, "light");
  assert.equal(savedLight.body.dataset.theme, "light");

  const savedDark = createLabContext({ storedTheme: JSON.stringify("dark"), prefersLight: true });
  assert.equal(savedDark.html.dataset.theme, "dark");
  assert.equal(savedDark.body.dataset.theme, "dark");

  const fallbackLight = createLabContext({ storedTheme: null, prefersLight: true });
  assert.equal(fallbackLight.html.dataset.theme, "light");
  assert.equal(fallbackLight.body.dataset.theme, "light");

  const fallbackDark = createLabContext({ storedTheme: null, prefersLight: false });
  assert.equal(fallbackDark.html.dataset.theme, "dark");
  assert.equal(fallbackDark.body.dataset.theme, "dark");
});

test("lab reacts to saved theme changes from other tabs", () => {
  const lab = createLabContext({ storedTheme: JSON.stringify("dark"), prefersLight: false });
  lab.store.set("jarvis_theme", JSON.stringify("light"));
  lab.storageListeners[0]({ key: "jarvis_theme" });
  assert.equal(lab.html.dataset.theme, "light");
  assert.equal(lab.body.dataset.theme, "light");
});

test("lab page and script stay free of inline styles and scripts", () => {
  assert.equal(labHtml.toLowerCase().includes("<style"), false);
  assert.equal(labHtml.toLowerCase().includes("style="), false);
  assert.equal(/<script(?![^>]*\ssrc=)/i.test(labHtml), false);
  assert.match(labHtml, /script-src 'self'/);
  assert.match(labHtml, /style-src 'self'/);
  assert.doesNotMatch(labHtml, /unsafe-inline/);
  assert.doesNotMatch(labJs, /style\s*=/);
  assert.doesNotMatch(labJs, /\.setAttribute\(\s*['"]style['"]/);
  assert.match(labJs, /jarvis_theme/);
  assert.match(labJs, /prefers-color-scheme: light/);
  assert.match(labJs, /document\.documentElement\.dataset\.theme/);
  assert.match(labJs, /document\.body\.dataset\.theme/);
});
