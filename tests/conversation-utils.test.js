import test from 'node:test';
import assert from 'node:assert/strict';
import { appendConversationTurn, cleanConversationHistory, MAX_CONVERSATION_MESSAGES } from '../conversation-utils.js';
test('history sanitises roles, empty content and message size', () => {
  const history = cleanConversationHistory([{ role: 'system', content: 'no' }, { role: 'user', content: ' hello ' }, { role: 'assistant', content: ' ' }, { role: 'assistant', content: 'x'.repeat(1200) }]);
  assert.deepEqual(history.map((item) => item.content), ['hello', 'x'.repeat(1000)]);
});
test('history is bounded to the newest eight messages', () => {
  const history = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `message ${i}` }));
  const cleaned = cleanConversationHistory(history);
  assert.equal(cleaned.length, MAX_CONVERSATION_MESSAGES); assert.equal(cleaned[0].content, 'message 4'); assert.equal(cleaned.at(-1).content, 'message 11');
});
test('completed turns append user and assistant messages in order', () => {
  const next = appendConversationTurn([{ role: 'user', content: 'Earlier' }], 'Follow-up', 'Answer');
  assert.deepEqual(next.slice(-2), [{ role: 'user', content: 'Follow-up' }, { role: 'assistant', content: 'Answer' }]);
});
