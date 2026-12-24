import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canonicalMemoryText,
  clearMemoriesAfterServerConfirm,
  inferMemoryCategory,
  parseRememberCommand,
  selectRelevantMemories,
  shouldImportLocalMemories
} from '../memory-utils.js';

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

test('canonical memory text collapses case and whitespace for duplicate checks', () => {
  assert.equal(canonicalMemoryText('  Prefers   TEA  '), 'prefers tea');
  assert.equal(canonicalMemoryText(null), '');
});

test('local memory import runs only once when the server vault is empty', () => {
  assert.equal(shouldImportLocalMemories({
    memories: [],
    localMemories: [{ id: 'm1', text: 'Likes tea' }],
    memoriesImported: false
  }), true);
  assert.equal(shouldImportLocalMemories({
    memories: [{ id: 'saved', text: 'Already synced' }],
    localMemories: [{ id: 'm1', text: 'Likes tea' }],
    memoriesImported: false
  }), false);
  assert.equal(shouldImportLocalMemories({
    memories: [],
    localMemories: [{ id: 'm1', text: 'Likes tea' }],
    memoriesImported: true
  }), false);
  assert.equal(shouldImportLocalMemories({
    memories: [],
    localMemories: [],
    memoriesImported: false
  }), false);
});

test('unlocked memory deletes wait for a successful server delete', async () => {
  const local = { memories: ['keep-me'] };
  await assert.rejects(
    () => clearMemoriesAfterServerConfirm({
      chatUnlocked: true,
      deleteServerMemories: async () => { throw new Error('server delete failed'); },
      wipeLocal: () => { local.memories = []; }
    }),
    /server delete failed/
  );
  assert.deepEqual(local.memories, ['keep-me']);

  await clearMemoriesAfterServerConfirm({
    chatUnlocked: true,
    deleteServerMemories: async () => {},
    wipeLocal: () => { local.memories = []; }
  });
  assert.deepEqual(local.memories, []);
});
