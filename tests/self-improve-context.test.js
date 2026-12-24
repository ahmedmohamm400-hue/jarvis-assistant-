import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSourceContext,
  extractImprovementTerms,
  MAX_FILE_CONTEXT_CHARS,
  MAX_TOTAL_CONTEXT_CHARS,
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

test('self-improve context budgets stay above the old 12 KB / 48 KB caps', () => {
  assert.equal(MAX_FILE_CONTEXT_CHARS > 12_000, true);
  assert.equal(MAX_TOTAL_CONTEXT_CHARS > 48_000, true);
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
