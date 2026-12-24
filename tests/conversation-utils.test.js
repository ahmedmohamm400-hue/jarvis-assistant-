import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendConversationTurn,
  capSavedConversation,
  cleanConversationHistory,
  clearConversationAfterServerConfirm,
  MAX_CONVERSATION_MESSAGES,
  MAX_SAVED_CONVERSATION_ENTRIES,
  shouldImportLocalHistory
} from '../conversation-utils.js';
test('history sanitises roles, empty content and message size', () => {
  const history = cleanConversationHistory([{ role: 'system', content: 'no' }, { role: 'user', content: ' hello ' }, { role: 'assistant', content: ' ' }, { role: 'assistant', content: 'x'.repeat(1200) }]);
  assert.deepEqual(history.map((item) => item.content), ['hello', 'x'.repeat(1000)]);
});
test('history is bounded to the newest eight messages', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` }));
  const cleaned = cleanConversationHistory(history);
  assert.equal(cleaned.length, MAX_CONVERSATION_MESSAGES); assert.equal(cleaned[0].content, 'message 4'); assert.equal(cleaned.at(-1).content, 'message 11');
});
test('saved conversation is capped to the most recent 100 entries', () => {
  const messages = Array.from({ length: 120 }, (_, index) => ({
    role: index % 2 ? 'assistant' : 'user',
    content: `message ${index}`
  }));
  const capped = capSavedConversation(messages);
  assert.equal(MAX_SAVED_CONVERSATION_ENTRIES, 100);
  assert.equal(capped.length, 100);
  assert.equal(capped[0].content, 'message 20');
  assert.equal(capped.at(-1).content, 'message 119');
  assert.deepEqual(capSavedConversation(null), []);
});
test('completed turns append user and assistant messages in order', () => {
  const next = appendConversationTurn([{ role: 'user', content: 'Earlier' }], 'Follow-up', 'Answer');
  assert.deepEqual(next.slice(-2), [{ role: 'user', content: 'Follow-up' }, { role: 'assistant', content: 'Answer' }]);
});
test('local history import runs only once when the server copy is empty', () => {
  assert.equal(shouldImportLocalHistory({
    messages: [],
    localHistory: [{ role: 'user', content: 'Hello' }],
    historyImported: false
  }), true);
  assert.equal(shouldImportLocalHistory({
    messages: [{ role: 'user', content: 'Saved' }],
    localHistory: [{ role: 'user', content: 'Hello' }],
    historyImported: false
  }), false);
  assert.equal(shouldImportLocalHistory({
    messages: [],
    localHistory: [{ role: 'user', content: 'Hello' }],
    historyImported: true
  }), false);
  assert.equal(shouldImportLocalHistory({
    messages: [],
    localHistory: [],
    historyImported: false
  }), false);
});
test('unlocked conversation clears wait for a successful server delete', async () => {
  const local = { messages: ['keep-me'] };
  await assert.rejects(
    () => clearConversationAfterServerConfirm({
      loginPassword: 'secret',
      deleteServerHistory: async () => { throw new Error('server delete failed'); },
      wipeLocal: () => { local.messages = []; }
    }),
    /server delete failed/
  );
  assert.deepEqual(local.messages, ['keep-me']);

  await clearConversationAfterServerConfirm({
    loginPassword: 'secret',
    deleteServerHistory: async () => {},
    wipeLocal: () => { local.messages = []; }
  });
  assert.deepEqual(local.messages, []);
});
test('locked conversation clears stay local when no login password is present', async () => {
  const local = { messages: ['keep-me'] };
  let deleted = false;
  await clearConversationAfterServerConfirm({
    loginPassword: '',
    deleteServerHistory: async () => { deleted = true; },
    wipeLocal: () => { local.messages = []; }
  });
  assert.equal(deleted, false);
  assert.deepEqual(local.messages, []);
});
test('open preview conversation clears still delete server history without a password', async () => {
  const local = { messages: ['keep-me'] };
  let deleted = false;
  await clearConversationAfterServerConfirm({
    loginPassword: '',
    chatUnlocked: true,
    deleteServerHistory: async () => { deleted = true; },
    wipeLocal: () => { local.messages = []; }
  });
  assert.equal(deleted, true);
  assert.deepEqual(local.messages, []);
});
