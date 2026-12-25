import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const orb = readFileSync(new URL("../orb.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../main.js", import.meta.url), "utf8");
const labHtml = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");
const labCss = readFileSync(new URL("../public/lab.css", import.meta.url), "utf8");
const labJs = readFileSync(new URL("../public/lab.js", import.meta.url), "utf8");

test("light theme overrides cover navigation, labels, forms, voice controls and HUD colours", () => {
  for (const selector of [
    'html[data-theme=light] .nav-link',
    'html[data-theme=light] .eyebrow',
    'html[data-theme=light] .voice-language-label',
    'html[data-theme=light] .tag',
    'html[data-theme=light] .login-form input',
    'html[data-theme=light] .button-quiet',
    'html[data-theme=light] .orb-caption',
    'html[data-theme=light] .voice-transcript',
    'html[data-theme=light] #assistant-orb .orb-plasma',
    'html[data-theme=light] #voice-language',
    'html[data-theme=light] #voice-output',
    'html[data-theme=light] .voice-readout',
    'html[data-theme=light] .conversation-log',
    'html[data-theme=light] .conversation-text',
    'html[data-theme=light] .conversation-role'
  ]) {
    assert.match(css, new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `Missing light-theme override for ${selector}`);
  }
  assert.match(css, /html\[data-theme=light\] body\{[^}]*--muted:#2f4a5e/);
  assert.match(css, /html\[data-theme=light\] body\{[^}]*--text:#102333/);
});

test("lab stylesheet stays CSP-safe and the lab page has no inline styles or scripts", () => {
  assert.match(labHtml, /href="\/lab.css"/);
  assert.match(labHtml, /style-src 'self'/);
  assert.equal(labHtml.toLowerCase().includes("<style"), false);
  assert.equal(labHtml.toLowerCase().includes("style="), false);
  assert.equal(/<script(?![^>]*\ssrc=)/i.test(labHtml), false);
  assert.doesNotMatch(labCss, /@import|url\(|expression\(|javascript:/i);
  assert.doesNotMatch(labHtml, /unsafe-inline/);
  assert.doesNotMatch(labJs, /style\s*=/);
  assert.doesNotMatch(labJs, /\.style\b/);
  assert.doesNotMatch(labJs, /innerHTML|insertAdjacentHTML|document\.write/);
});

test("lab light theme covers the shell, copy, forms and actions", () => {
  for (const selector of [
    "html[data-theme=light]",
    "body[data-theme=light]",
    "html[data-theme=light] .lab-shell",
    "html[data-theme=light] .lab-kicker",
    "html[data-theme=light] .lab-copy",
    "html[data-theme=light] .lab-status",
    "html[data-theme=light] .lab-back",
    "html[data-theme=light] textarea",
    "html[data-theme=light] input",
    "html[data-theme=light] button",
    "html[data-theme=light] h1"
  ]) {
    assert.match(labCss, new RegExp(selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), `Missing lab light-theme override for ${selector}`);
  }
  assert.match(labCss, /html\[data-theme=light\][^{]*\{[^}]*--text:\s*#102333/);
  assert.match(labCss, /html\[data-theme=light\][^{]*\{[^}]*--muted:\s*#2f4a5e/);
});

test("HUD labels are raised for desktop and mobile readability", () => {
  assert.match(css, /\.eyebrow[\s\S]*font-size:11px/);
  assert.match(css, /@media\(max-width:760px\)\{[\s\S]*font-size:10px/);
  assert.match(css, /\.orb-caption[\s\S]*font-size:9px/);
});

test("canvas orb hides leftover plasma and draws a JARVIS HUD", () => {
  assert.match(css, /#assistant-orb\.has-canvas[\s\S]*\.orb-plasma/);
  assert.match(orb, /document\.documentElement\.dataset\.theme === 'light'/);
  assert.match(orb, /LIGHT_MODES/);
  assert.match(orb, /drawHudTicks/);
  assert.match(orb, /drawSegmentedRings/);
  assert.match(orb, /drawCornerBrackets/);
  assert.match(orb, /drawWaveform/);
  assert.match(orb, /drawResearchRadar/);
  assert.match(orb, /drawThinkingPulses/);
  assert.match(orb, /setAudioLevel/);
  assert.match(orb, /pulseSpeechBoundary/);
  assert.match(orb, /plasma\.hidden = true/);
  assert.match(orb, /prefers-reduced-motion: reduce/);
  assert.match(orb, /document\.hidden/);
  assert.match(orb, /const ease = still\.matches \? 1 : Math\.min\(1, dt \* 5\)/);
  assert.match(orb, /attributeFilter: \['data-mode'\]/);
  assert.match(orb, /window\.addEventListener\('resize', handleViewportChange\)/);
  assert.match(orb, /new ResizeObserver\(handleViewportChange\)/);
  assert.match(orb, /new IntersectionObserver\(handleOrbIntersection/);
  assert.match(orb, /function syncCanvasMetrics\(/);
  assert.match(orb, /cachedWidth/);
  assert.match(orb, /if \(!cachedWidth\) return;/);
  assert.match(orb, /!orbIntersecting/);
  assert.match(orb, /cachedHeight/);
  assert.match(orb, /cachedDpr/);
  assert.doesNotMatch(orb, /const size = canvas\.clientWidth/);
  assert.match(orb, /PARTICLE_BUCKETS = 6/);
  assert.match(orb, /particleBuckets/);
  assert.match(orb, /majorAlpha/);
  assert.match(orb, /minorAlpha/);
  assert.match(orb, /currentModeState\(\)/);
});

test("command centre stays active at the top of the desktop dashboard", () => {
  assert.match(main, /window\.scrollY < 80/);
  assert.match(main, /window\.innerWidth > 760/);
  assert.match(main, /setDesktopNavActive\('command-centre'\)/);
  assert.match(main, /function activateCommandCentreAtTop\(/);
  assert.match(main, /window\.addEventListener\('scroll', onDesktopNavScroll, \{ passive: true \}\)/);
  assert.match(main, /requestAnimationFrame/);
  assert.equal([...main.matchAll(/addEventListener\('scroll'/g)].length, 1);
});

test("sidebar navigation uses a distinct icon for every item", () => {
  const symbols = [...html.matchAll(/<span class="nav-symbol">([^<]+)<\/span>/g)].map((match) => match[1]);
  assert.equal(symbols.length, 18);
  assert.equal(symbols.length, new Set(symbols).size, `Duplicate nav icons: ${symbols.join(" ")}`);
});

test("Google Fonts load once from the document head", () => {
  assert.match(html, /fonts\.googleapis\.com\/css2\?family=DM\+Mono/);
  assert.doesNotMatch(css, /@import/);
  assert.doesNotMatch(css, /fonts\.googleapis\.com/);
});

test("short phones keep markdown replies scrollable inside the response shell", () => {
  assert.match(css, /@media \(max-height: 700px\) and \(max-width: 760px\) \{[\s\S]*\.command-panel \.response-shell \{[^}]*max-height:160px;[^}]*overflow-y:auto;/);
  assert.match(css, /\.conversation-md\{white-space:normal;min-width:0;max-width:100%\}/);
  assert.match(css, /\.conversation-turn\{display:grid;gap:3px;min-width:0\}/);
});

test("desktop sidebar can scroll so appearance controls stay reachable", () => {
  assert.match(css, /\.sidebar\{max-height:100dvh;overflow-y:auto;overscroll-behavior:contain\}/);
});

test("small-phone navigation keeps every drawer section reachable", () => {
  assert.doesNotMatch(css, /\.nav-link:nth-child\(n\+7\)\{display:none\}/);
  assert.match(css, /@media\(max-width:980px\)\{[\s\S]*\.sidebar \.nav-link\{display:flex/);
  for (const href of ["#journal-module", "#goals-module", "#habits-module", "#finance-module", "#command-library", "#data-tools"]) {
    assert.match(html, new RegExp(`href="${href}"`));
  }
});

test("mobile form controls stay at 16px so iOS Safari does not auto-zoom", () => {
  assert.match(
    css,
    /@media \(max-width: 760px\) \{\s*\.chat-form input, \.login-form input, \.module input, \.module textarea, \.module select, \.library-search input, \.library-controls select \{ font-size: 16px; \}/
  );
});
