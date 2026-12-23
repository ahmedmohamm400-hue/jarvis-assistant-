import test from 'node:test';
import assert from 'node:assert/strict';
import { inferMemoryCategory, parseRememberCommand, selectRelevantMemories } from '../memory-utils.js';

test('recognises a direct Remember command', () => {
  assert.deepEqual(parseRememberCommand('Remember that I prefer concise answers'), { matched: true, content: 'I prefer concise answers' });
});

test('recognises a JARVIS-addressed command', () => {
  assert.deepEqual(parseRememberCommand('Jarvis, remember: my meeting is on Friday'), { matched: true, content: 'my meeting is on Friday' });
});

test('does not capture incidental mentions', () => {
  assert.equal(parseRememberCommand('Do you remember what I said yesterday?'), null);
});

test('asks for content when command is empty', () => {
  assert.deepEqual(parseRememberCommand('Remember'), { matched: true, content: '' });
});

test('infers a useful category for remembered preferences and goals', () => {
  assert.equal(inferMemoryCategory('I prefer concise answers'), 'preferences');
  assert.equal(inferMemoryCategory('My goal is to learn Spanish'), 'goals');
});

test('recalls relevant and pinned memories before unrelated recent memories', () => {
  const memories = [
    { text: 'Works as a designer', pinned: false, createdAt: 3 },
    { text: 'Prefers learning languages', pinned: false, createdAt: 1 },
    { text: 'Learning Spanish', pinned: true, createdAt: 2 }
  ];
  assert.deepEqual(selectRelevantMemories(memories, 'How should I study learning Spanish?', 2), [
    'Learning Spanish',
    'Prefers learning languages'
  ]);
});

test('supports legacy text memories and rejects an invalid recall limit', () => {
  assert.deepEqual(selectRelevantMemories(['I like tea', 'Lives in Berlin'], 'tea'), ['I like tea', 'Lives in Berlin']);
  assert.deepEqual(selectRelevantMemories(['I like tea'], 'tea', 0), []);
});
