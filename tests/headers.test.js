import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

test("dashboard security headers include CSP and browser isolation controls", () => {
  assert.match(headers, /Content-Security-Policy:/);
  assert.match(headers, /X-Frame-Options: DENY/);
  assert.match(headers, /X-Content-Type-Options: nosniff/);
  assert.match(headers, /Referrer-Policy: no-referrer/);
  assert.match(headers, /Permissions-Policy:/);
  assert.match(headers, /microphone=\(self\)/);
});

test("dashboard CSP allows the scripts, styles, fonts and same-origin APIs the UI uses", () => {
  assert.match(html, /<script type="module" src="main.js"><\/script>/);
  assert.match(html, /<script type="module" src="orb.js"><\/script>/);
  assert.match(css, /fonts\.googleapis\.com/);
  assert.match(headers, /script-src 'self'/);
  assert.match(headers, /style-src 'self' https:\/\/fonts\.googleapis\.com/);
  assert.match(headers, /font-src 'self' https:\/\/fonts\.gstatic\.com/);
  assert.match(headers, /connect-src 'self'/);
  assert.equal(html.toLowerCase().includes("<script>"), false);
});

test("lab page uses an external stylesheet so CSP can stay free of unsafe-inline", () => {
  const lab = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");
  assert.match(lab, /href="\/lab.css"/);
  assert.equal(lab.toLowerCase().includes("<style>"), false);
  assert.match(headers, /\/lab\.html[\s\S]*style-src 'self'/);
  assert.doesNotMatch(headers, /unsafe-inline/);
});
