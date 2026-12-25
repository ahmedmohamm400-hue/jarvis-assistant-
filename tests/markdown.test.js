import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  COPY_FEEDBACK_MS,
  copyHudCode,
  parseMarkdown,
  renderMarkdown,
  safeMarkdownUrl
} from "../markdown-utils.js";

const markdownUtils = readFileSync(new URL("../markdown-utils.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function createFakeDocument() {
  class FakeNode {
    constructor() {
      this.childNodes = [];
      this.parentNode = null;
    }
    append(...nodes) {
      for (const node of nodes) {
        this.childNodes.push(node);
        node.parentNode = this;
      }
    }
    replaceChildren(...nodes) {
      this.childNodes = [];
      if (nodes.length) this.append(...nodes);
    }
    get textContent() {
      return this.childNodes.map((child) => child.textContent).join("");
    }
    set textContent(value) {
      this.childNodes = [];
      this.append(new FakeText(String(value ?? "")));
    }
  }

  class FakeText extends FakeNode {
    constructor(data) {
      super();
      this.nodeType = 3;
      this.data = String(data ?? "");
    }
    get textContent() {
      return this.data;
    }
    set textContent(value) {
      this.data = String(value ?? "");
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName) {
      super();
      this.nodeType = 1;
      this.tagName = String(tagName).toUpperCase();
      this.attributes = Object.create(null);
      this.className = "";
      this.listeners = Object.create(null);
    }
    setAttribute(name, value) {
      this.attributes[name] = String(value);
    }
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
    }
    addEventListener(type, handler) {
      (this.listeners[type] ||= []).push(handler);
    }
    click() {
      for (const handler of this.listeners.click || []) handler({ preventDefault() {} });
    }
  }

  return {
    createElement: (tagName) => new FakeElement(tagName),
    createTextNode: (value) => new FakeText(value)
  };
}

function findAll(node, predicate, out = []) {
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes || []) findAll(child, predicate, out);
  return out;
}

function tags(node, tagName) {
  return findAll(node, (item) => item.tagName === tagName);
}

function render(source, options = {}) {
  const document = createFakeDocument();
  const container = document.createElement("div");
  renderMarkdown(container, source, { document, ...options });
  return { document, container };
}

test("safeMarkdownUrl allows only http, https, and mailto", () => {
  assert.equal(safeMarkdownUrl("https://example.com/path"), "https://example.com/path");
  assert.equal(safeMarkdownUrl("http://example.com"), "http://example.com/");
  assert.equal(safeMarkdownUrl("mailto:jarvis@example.com"), "mailto:jarvis@example.com");
  assert.equal(safeMarkdownUrl("javascript:alert(1)"), "");
  assert.equal(safeMarkdownUrl("data:text/html,hi"), "");
  assert.equal(safeMarkdownUrl("https://user:pass@example.com"), "");
  assert.equal(safeMarkdownUrl("/relative"), "");
  assert.equal(safeMarkdownUrl(""), "");
});

test("renders headings, bold, italic, and inline code as safe DOM nodes", () => {
  const { container } = render("# Briefing\n\n## Status\n\n### Detail\n\nUse **bold**, *italic*, and `code`.");
  assert.equal(tags(container, "H1")[0].textContent, "Briefing");
  assert.equal(tags(container, "H2")[0].textContent, "Status");
  assert.equal(tags(container, "H3")[0].textContent, "Detail");
  assert.equal(tags(container, "STRONG")[0].textContent, "bold");
  assert.equal(tags(container, "EM")[0].textContent, "italic");
  assert.equal(tags(container, "CODE")[0].textContent, "code");
  assert.equal(tags(container, "CODE")[0].className, "response-md-code");
});

test("renders bullet and ordered lists", () => {
  const { container } = render("- Alpha\n* Beta\n\n1. First\n2. Second");
  const lists = [...tags(container, "UL"), ...tags(container, "OL")];
  assert.equal(tags(container, "UL").length, 1);
  assert.equal(tags(container, "OL").length, 1);
  assert.deepEqual(tags(container, "UL")[0].childNodes.map((item) => item.textContent), ["Alpha", "Beta"]);
  assert.deepEqual(tags(container, "OL")[0].childNodes.map((item) => item.textContent), ["First", "Second"]);
  assert.equal(lists.length, 2);
});

test("safe links open in a new tab with noopener noreferrer", () => {
  const { container } = render("See [docs](https://example.com/guide) and [mail](mailto:ops@example.com).");
  const links = tags(container, "A");
  assert.equal(links.length, 2);
  assert.equal(links[0].getAttribute("href"), "https://example.com/guide");
  assert.equal(links[0].getAttribute("target"), "_blank");
  assert.equal(links[0].getAttribute("rel"), "noopener noreferrer");
  assert.equal(links[0].textContent, "docs");
  assert.equal(links[1].getAttribute("href"), "mailto:ops@example.com");
});

test("rejects XSS payloads, javascript URLs, and event-handler markup", () => {
  const payload = [
    "<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "[click](javascript:alert(1))",
    "[data](data:text/html,boom)",
    "**<svg onload=alert(1)>**"
  ].join("\n\n");
  const { container } = render(payload);
  assert.equal(tags(container, "SCRIPT").length, 0);
  assert.equal(tags(container, "IMG").length, 0);
  assert.equal(tags(container, "SVG").length, 0);
  assert.equal(tags(container, "A").length, 0);
  assert.match(container.textContent, /<script>alert\(1\)<\/script>/);
  assert.match(container.textContent, /onerror=alert\(1\)/);
  assert.match(container.textContent, /\[click\]\(javascript:alert\(1\)\)/);
  assert.match(container.textContent, /\[data\]\(data:text\/html,boom\)/);
  assert.equal(tags(container, "STRONG")[0].textContent, "<svg onload=alert(1)>");
});

test("renders complete fenced HUD code cards with a language label and copy button", async () => {
  const writes = [];
  const { container } = render("```js\nconst ready = true;\n```", {
    clipboard: {
      async writeText(value) {
        writes.push(value);
      }
    }
  });
  const card = findAll(container, (node) => node.className === "response-code-card")[0];
  assert.ok(card);
  assert.equal(card.getAttribute("data-open-fence"), null);
  assert.equal(findAll(card, (node) => node.className === "response-code-lang")[0].textContent, "js");
  assert.equal(tags(card, "CODE")[0].textContent, "const ready = true;");
  const copy = findAll(card, (node) => node.className === "response-code-copy")[0];
  assert.equal(copy.getAttribute("type"), "button");
  copy.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(writes, ["const ready = true;"]);
  assert.equal(copy.textContent, "Copied");
});

test("keeps unclosed fences readable while a reply is still streaming", () => {
  const blocks = parseMarkdown("Streaming now:\n```python\nprint('hi')");
  assert.equal(blocks.at(-1).type, "codeblock");
  assert.equal(blocks.at(-1).closed, false);
  assert.equal(blocks.at(-1).language, "python");
  assert.equal(blocks.at(-1).text, "print('hi')");

  const { container } = render("Streaming now:\n```python\nprint('hi')");
  const card = findAll(container, (node) => node.className === "response-code-card")[0];
  assert.equal(card.getAttribute("data-open-fence"), "true");
  assert.equal(tags(card, "CODE")[0].textContent, "print('hi')");
  assert.equal(findAll(card, (node) => node.className === "response-code-copy")[0].textContent, "Copy");
});

test("copyHudCode reports clipboard failure without throwing", async () => {
  const button = { textContent: "Copy" };
  const ok = await copyHudCode("abc", button, {
    clipboard: {
      async writeText() {
        throw new Error("denied");
      }
    }
  });
  assert.equal(ok, false);
  assert.equal(button.textContent, "Copy failed");
});

test("copyHudCode resets Copy failed after the feedback delay", async () => {
  const button = { textContent: "Copy" };
  const scheduled = [];
  const ok = await copyHudCode("abc", button, {
    clipboard: {
      async writeText() {
        throw new Error("denied");
      }
    },
    setTimeout(callback, delay) {
      scheduled.push({ callback, delay });
    },
    feedbackMs: COPY_FEEDBACK_MS
  });
  assert.equal(ok, false);
  assert.equal(button.textContent, "Copy failed");
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].delay, COPY_FEEDBACK_MS);
  scheduled[0].callback();
  assert.equal(button.textContent, "Copy");
});

test("keeps spaced asterisk multiplication as plain text", () => {
  const blocks = parseMarkdown("2 * 3 * 4");
  assert.equal(blocks[0].type, "paragraph");
  assert.deepEqual(blocks[0].children, [{ type: "text", value: "2 * 3 * 4" }]);
  const { container } = render("2 * 3 * 4");
  assert.equal(tags(container, "EM").length, 0);
  assert.equal(container.textContent, "2 * 3 * 4");
  const italic = parseMarkdown("Use *italic* here.");
  assert.equal(italic[0].children.some((node) => node.type === "em"), true);
});

test("markdown renderer never uses HTML injection APIs and stays wired into streamed HUD replies", () => {
  assert.doesNotMatch(markdownUtils, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.match(markdownUtils, /document\.createElement|doc\.createElement/);
  assert.match(markdownUtils, /createTextNode/);
  assert.match(markdownUtils, /new URL\(/);
  assert.match(main, /from '\.\/markdown-utils\.js'/);
  assert.match(main, /function renderStreamingResponse\(message\) \{[\s\S]*renderMarkdown\(element, String\(message \?\? ''\)\)/);
  assert.match(main, /function scheduleStreamingRender\(message\) \{[\s\S]*requestAnimationFrame/);
  assert.match(main, /scheduleStreamingRender\(streamedReplyText\)/);
  assert.match(main, /cancelStreamingRender\(\)/);
  assert.match(main, /function renderResponse\(message, sources = \[\]\) \{[\s\S]*renderMarkdown\(element, String\(message \?\? ''\)\)/);
  assert.match(main, /element\.dataset\.streaming = 'true'/);
  assert.match(html, /<div id="response" class="response"/);
  assert.match(css, /\.response-code-card/);
  assert.match(css, /\.response-md-h/);
  assert.match(css, /html\[data-theme=light\] \.response-code-card/);
  assert.match(css, /\.response\[data-streaming="true"\]::after/);
});
