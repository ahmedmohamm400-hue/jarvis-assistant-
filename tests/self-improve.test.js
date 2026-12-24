import test from 'node:test';
import assert from 'node:assert/strict';
import { validatePatchEnvelope, validateAddedLines } from '../self-improve-policy.js';

test('accepts a patch limited to an application file', () => {
  const patch = `diff --git a/main.js b/main.js
index 1111111..2222222 100644
--- a/main.js
+++ b/main.js
@@ -1 +1 @@
-oldValue
+newValue
`;
  assert.deepEqual(validatePatchEnvelope({ summary: 'Improve the interface', patch }).paths, ['main.js']);
});

test('rejects attempts to edit protected files', () => {
  const patch = `diff --git a/functions/api/chat.js b/functions/api/chat.js
--- a/functions/api/chat.js
+++ b/functions/api/chat.js
@@ -1 +1 @@
-old
+new
`;
  assert.throws(() => validatePatchEnvelope({ summary: 'Change backend', patch }), /protected or unsupported/);
});

test('rejects dynamic execution and external network destinations', () => {
  assert.throws(() => validateAddedLines('+eval(userInput)'), /dynamic code execution/);
  assert.throws(() => validateAddedLines('+const data = await fetch("https://example.com")'), /protected chat/);
});

test('rejects new same-origin network calls as protected data flow', () => {
  assert.throws(() => validateAddedLines('+const data = await fetch("/api/example")'), /protected chat/);
});

test('rejects patch headers that redirect a permitted diff to a protected file', () => {
  const patch = `diff --git a/main.js b/main.js
--- a/main.js
+++ b/functions/api/chat.js
@@ -1 +1 @@
-old
+new
`;
  assert.throws(() => validatePatchEnvelope({ summary: 'Change a file', patch }), /protected or unsupported/);
});

test('rejects dynamic fetch targets', () => {
  assert.throws(() => validateAddedLines('+fetch(endpoint)'), /protected chat/);
});

test('rejects insertAdjacentHTML injection', () => {
  assert.throws(() => validateAddedLines('+node.insertAdjacentHTML("beforeend", userHtml)'), /unsafe HTML injection/);
});
