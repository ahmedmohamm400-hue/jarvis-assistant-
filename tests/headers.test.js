import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");

const DASHBOARD_CSP = "Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";
const LAB_CSP = "Content-Security-Policy: default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

function headerRules(source) {
  const rules = new Map();
  let current = null;
  for (const line of source.split(/\r?\n/)) {
    if (!line.trim()) continue;
    if (!/^\s/.test(line)) {
      current = line.trim();
      rules.set(current, []);
      continue;
    }
    if (current) rules.get(current).push(line.trim());
  }
  return rules;
}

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
  assert.match(html, /fonts\.googleapis\.com/);
  assert.doesNotMatch(css, /@import/);
  assert.match(headers, /script-src 'self'/);
  assert.match(headers, /style-src 'self' https:\/\/fonts\.googleapis\.com/);
  assert.match(headers, /font-src 'self' https:\/\/fonts\.gstatic\.com/);
  assert.match(headers, /connect-src 'self'/);
  assert.equal(html.toLowerCase().includes("<script>"), false);
});

test("dashboard CSP is applied to every static route through /*", () => {
  const rules = headerRules(headers);
  assert.ok(rules.get("/*")?.includes(DASHBOARD_CSP));
  assert.equal(rules.has("/"), false);
  assert.equal(rules.has("/index.html"), false);
});

test("lab page uses an external stylesheet so CSP can stay free of unsafe-inline", () => {
  const lab = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");
  assert.match(lab, /href="\/lab.css"/);
  assert.equal(lab.toLowerCase().includes("<style>"), false);
  assert.match(headers, /\/lab\*[\s\S]*style-src 'self'/);
  assert.doesNotMatch(headers, /unsafe-inline/);
});

test("/lab* detaches the dashboard CSP and applies the stricter lab policy", () => {
  const rules = headerRules(headers);
  assert.deepEqual(rules.get("/lab*"), [
    "! Content-Security-Policy",
    LAB_CSP
  ]);
  assert.match(rules.get("/lab*").join("\n"), /! Content-Security-Policy/);
  assert.match(rules.get("/lab*").join("\n"), /frame-ancestors 'none'/);
});
