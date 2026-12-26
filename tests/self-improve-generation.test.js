import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  GEMINI_MODEL,
  MAX_TOTAL_CONTEXT_CHARS,
  generateImprovementProposal
} from '../scripts/self-improve.mjs';

const proposal = {
  summary: 'Tighten HUD spacing',
  patch: 'diff --git a/style.css b/style.css\n'
};

test('scripts/self-improve.mjs passes a syntax check', () => {
  execFileSync(process.execPath, ['--check', 'scripts/self-improve.mjs'], { stdio: 'pipe' });
});

test('self-improve total context budget stays inside 12k-16k characters', () => {
  assert.equal(MAX_TOTAL_CONTEXT_CHARS >= 12_000, true);
  assert.equal(MAX_TOTAL_CONTEXT_CHARS <= 16_000, true);
});

test('generateImprovementProposal uses Groq when the free-tier call succeeds', async () => {
  const calls = [];
  const parsed = await generateImprovementProposal({
    request: 'Improve the HUD layout',
    source: { 'style.css': 'body { color: white; }' },
    groqApiKey: 'groq-key',
    geminiApiKey: 'gemini-key',
    fetchImpl: async (url, options) => {
      calls.push(String(url));
      assert.equal(String(url), 'https://api.groq.com/openai/v1/chat/completions');
      assert.equal(options.headers.Authorization, 'Bearer groq-key');
      const body = JSON.parse(options.body);
      assert.equal(JSON.stringify(body).length < 20_000, true);
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(proposal) } }]
      }), { status: 200 });
    }
  });
  assert.deepEqual(parsed, proposal);
  assert.deepEqual(calls, ['https://api.groq.com/openai/v1/chat/completions']);
});

test('generateImprovementProposal falls back to free Gemini after a Groq 429', async () => {
  const calls = [];
  const parsed = await generateImprovementProposal({
    request: 'Improve the HUD layout',
    source: { 'main.js': 'export const ready = true;' },
    groqApiKey: 'groq-key',
    geminiApiKey: 'gemini-key',
    fetchImpl: async (url, options) => {
      calls.push(String(url));
      if (new URL(String(url)).hostname === 'api.groq.com') {
        return new Response(JSON.stringify({ error: 'rate limited' }), { status: 429 });
      }
      assert.equal(new URL(String(url)).hostname, 'generativelanguage.googleapis.com');
      assert.equal(String(url), `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`);
      assert.equal(options.headers['x-goog-api-key'], 'gemini-key');
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(proposal) }] } }]
      }), { status: 200 });
    }
  });
  assert.deepEqual(parsed, proposal);
  assert.equal(calls[0], 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(new URL(String(calls[1])).hostname, 'generativelanguage.googleapis.com');
});

test('generateImprovementProposal falls back to Gemini when Groq fails', async () => {
  const parsed = await generateImprovementProposal({
    request: 'Improve the HUD layout',
    source: { 'index.html': '<main></main>' },
    groqApiKey: 'groq-key',
    geminiApiKey: 'gemini-key',
    fetchImpl: async (url) => {
      if (new URL(String(url)).hostname === 'api.groq.com') {
        return new Response('unavailable', { status: 503 });
      }
      assert.equal(new URL(String(url)).hostname, 'generativelanguage.googleapis.com');
      return new Response(JSON.stringify({
        candidates: [{
          content: {
            parts: [
              { thought: true, text: 'internal plan' },
              { text: JSON.stringify(proposal) }
            ]
          }
        }]
      }), { status: 200 });
    }
  });
  assert.deepEqual(parsed, proposal);
});
