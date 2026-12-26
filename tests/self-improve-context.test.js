import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  buildSourceContext,
  extractImprovementTerms,
  MAX_FILE_CONTEXT_CHARS,
  MAX_TOTAL_CONTEXT_CHARS,
  MIN_FILE_CONTEXT_CHARS,
  SOURCE_PATHS,
  scoreSourceRelevance,
  selectRelevantSourceContext
} from '../scripts/self-improve.mjs';

function largeSource({ lines = 900, markerLine = 860, marker = 'uniqueLabRecoveryToken' } = {}) {
  const rows = ['import { helper } from "./voice-utils.js";', 'const boot = true;'];
  while (rows.length < lines) {
    rows.push(`const filler${rows.length} = ${rows.length};`);
  }
  rows[markerLine] = `function ${marker}() { return "ready"; }`;
  return rows.join('\n');
}

test('self-improve context budgets stay within the Groq free-tier 12k–16k character window', () => {
  assert.equal(MAX_TOTAL_CONTEXT_CHARS >= 12_000, true);
  assert.equal(MAX_TOTAL_CONTEXT_CHARS <= 16_000, true);
  assert.equal(MAX_FILE_CONTEXT_CHARS <= MAX_TOTAL_CONTEXT_CHARS, true);
  assert.equal(MAX_FILE_CONTEXT_CHARS > 0, true);
});

test('selectRelevantSourceContext keeps files that already fit the budget intact', () => {
  const source = 'export const ready = true;\n';
  assert.equal(selectRelevantSourceContext(source, 'Improve the command interface', 200), source);
});

test('selectRelevantSourceContext keeps matching terms near the end of a large file', () => {
  const source = largeSource();
  assert.equal(source.length > 4_000, true);
  const selected = selectRelevantSourceContext(source, 'Fix uniqueLabRecoveryToken focus handling', 4_000);
  assert.match(selected, /uniqueLabRecoveryToken/);
  assert.match(selected, /861\|function uniqueLabRecoveryToken/);
  assert.match(selected, /\/\* truncated: omitted lines /);
  assert.match(selected, /\/\* lines 1-/);
  assert.equal(selected.length <= 4_000, true);
  assert.equal(selected.includes('const filler200 = 200;'), false);
});

test('selectRelevantSourceContext includes file headers and explicit line numbers', () => {
  const source = largeSource();
  const selected = selectRelevantSourceContext(source, 'Update uniqueLabRecoveryToken', 4_000);
  assert.match(selected, /1\|import \{ helper \} from "\.\/voice-utils\.js";/);
  assert.match(selected, /2\|const boot = true;/);
});

test('buildSourceContext enforces the total character budget across files', () => {
  const files = [
    ['main.js', largeSource({ marker: 'alphaRecoveryToken', markerLine: 840 })],
    ['style.css', largeSource({ marker: 'betaThemeToken', markerLine: 850 })]
  ];
  const context = buildSourceContext(files, 'Patch alphaRecoveryToken and betaThemeToken', 5_000, 4_000);
  const total = Object.values(context).reduce((sum, chunk) => sum + chunk.length, 0);
  assert.equal(total <= 5_000, true);
  assert.equal(Object.keys(context).length >= 1, true);
  assert.match(context['main.js'], /alphaRecoveryToken/);
});

test('extractImprovementTerms drops short stop words and keeps request identifiers', () => {
  const terms = extractImprovementTerms('Please fix the uniqueLabRecoveryToken focus handling');
  assert.equal(terms.includes('uniquelabrecoverytoken'), true);
  assert.equal(terms.includes('the'), false);
  assert.equal(terms.includes('please'), false);
});

test('buildSourceContext keeps every full-sized allowed file non-empty and prefers style.css for CSS requests', async () => {
  const files = await Promise.all(SOURCE_PATHS.map(async (path) => [
    path,
    await readFile(new URL(`../${path}`, import.meta.url), 'utf8')
  ]));
  const sizes = Object.fromEntries(files.map(([path, raw]) => [path, raw.length]));
  assert.equal(sizes['main.js'] > 50_000, true);
  assert.equal(sizes['style.css'] > 50_000, true);
  assert.equal(MIN_FILE_CONTEXT_CHARS > 0, true);

  const generic = buildSourceContext(files, 'Improve the assistant dashboard behaviour');
  const genericTotal = Object.values(generic).reduce((sum, chunk) => sum + chunk.length, 0);
  assert.equal(genericTotal <= MAX_TOTAL_CONTEXT_CHARS, true);
  assert.equal(genericTotal <= 16_000, true);
  assert.equal(genericTotal >= 12_000, true);
  for (const path of SOURCE_PATHS) {
    assert.equal(typeof generic[path], 'string', `${path} should be present`);
    assert.equal(generic[path].length > 0, true, `${path} should be non-empty`);
  }
  assert.equal(generic['style.css'].length > 0, true);
  assert.equal(generic['memory-utils.js'].length > 0, true);

  const cssRequest = 'Update the style.css theme colours, button spacing and HUD layout';
  const cssContext = buildSourceContext(files, cssRequest);
  const jsContext = buildSourceContext(files, 'Fix uniqueLabRecoveryToken focus handling in the talk helper');
  assert.equal(cssContext['style.css'].length > 0, true);
  assert.equal(cssContext['memory-utils.js'].length > 0, true);
  assert.equal(
    scoreSourceRelevance('style.css', files.find(([path]) => path === 'style.css')[1], cssRequest)
      > scoreSourceRelevance('commands.js', files.find(([path]) => path === 'commands.js')[1], cssRequest),
    true
  );
  assert.equal(cssContext['style.css'].length > cssContext['commands.js'].length, true);
  assert.equal(cssContext['style.css'].length >= jsContext['style.css'].length, true);
});
