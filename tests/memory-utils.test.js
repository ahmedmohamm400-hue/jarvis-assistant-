import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRememberCommand } from '../memory-utils.js';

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
