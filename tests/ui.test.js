import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("redesigned dashboard has unique IDs and working in-page navigation targets", () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(ids.length, new Set(ids).size, "HTML IDs must be unique");
  const idSet = new Set(ids);
  const links = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  for (const target of links) assert.ok(idSet.has(target), `Missing in-page target: ${target}`);
});

test("core modules and data safety controls are present", () => {
  for (const id of ["chat-form", "assistant-orb", "tasks-module", "focus-module", "notes-module", "goals-module", "habits-module", "journal-module", "finance-module", "memory-module", "calendar-module", "voice-module", "command-grid", "export-data", "import-data-file", "clear-data"]) {
    assert.match(html, new RegExp(`id=\"${id}\"`), `Missing ${id}`);
  }
});


test("orb uses the particle-wave nucleus and layered energy shell", () => {
  assert.match(html, /class="orb-plasma"/);
  assert.match(html, /class="orb-core"><span aria-hidden="true"><\/span><\/div>/);
});

test("speech output unlocks browser speech synthesis on user interaction", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function unlockSpeechAudio\(\)/);
  assert.match(js, /speechSynthesisAvailable\(\)/);
  assert.match(js, /new SpeechSynthesisUtterance\(' '\)/);
  assert.match(js, /void unlockSpeechAudio\(\)/);
});


test("chat form and voice recognition dispatch to an implemented chat handler", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /async function talk\(message\)/);
  assert.match(js, /void talk\(transcript\)/);
  assert.match(js, /void talk\(message\)/);
});

test("saved conversation history is restored after login and shown in the chat UI", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(html, /id="conversation-log"/);
  assert.match(html, /id="new-conversation"/);
  assert.match(js, /async function restoreSavedConversation\(/);
  assert.match(js, /fetch\('\/api\/history'/);
  assert.match(js, /void restoreSavedConversation\(\)/);
  assert.match(js, /method: 'POST'/);
  assert.match(js, /method: 'DELETE'/);
  assert.match(js, /shouldImportLocalHistory\(\{ messages, localHistory, historyImported \}\)/);
  assert.match(js, /HISTORY_IMPORTED_STORAGE_KEY/);
  assert.match(js, /storage\.set\(HISTORY_IMPORTED_STORAGE_KEY, true\)/);
  assert.match(js, /body\.textContent = item\.content/);
  assert.match(js, /item\.role === 'assistant'/);
  assert.match(js, /conversation-text conversation-md/);
  assert.match(js, /renderMarkdown\(body, item\.content\)/);
  assert.match(js, /applyLocalConversationFallback\(\)/);
  assert.doesNotMatch(js, /conversation-log[\s\S]{0,400}innerHTML/);
});

test("dashboard chat is unlocked by default and hides the password form", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const labHtml = readFileSync(new URL("../public/lab.html", import.meta.url), "utf8");
  const labJs = readFileSync(new URL("../public/lab.js", import.meta.url), "utf8");
  assert.match(html, /id="login-form"[^>]*hidden/);
  assert.match(js, /let chatAuthRequired = null/);
  assert.match(js, /async function syncChatAccessFromHealth\(/);
  assert.match(js, /fetch\('\/api\/health'\)/);
  assert.match(js, /chatAuthRequired = data\?\.authRequired === true/);
  assert.match(js, /loginForm\.hidden = true/);
  assert.match(js, /void syncChatAccessFromHealth\(\)/);
  assert.match(js, /function isChatUnlocked\(/);
  assert.match(js, /chatUnlocked: isChatUnlocked\(\)/);
  assert.match(js, /if \(!isChatUnlocked\(\)\)/);
  assert.doesNotMatch(js, /loginForm\.style/);
  assert.match(labHtml, /id="password-fields"[^>]*hidden/);
  assert.doesNotMatch(labHtml, /Master password[\s\S]{0,200}required/);
  assert.match(labJs, /fetch\('\/api\/health'\)/);
  assert.match(labJs, /labAuthRequired = data\?\.authRequired === true/);
  assert.equal(html.toLowerCase().includes("<script>"), false);
});

test("clearing saved history waits for the server delete and keeps local state on failure", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const clearer = js.slice(js.indexOf("async function clearSavedConversation("), js.indexOf("function renderResponse("));
  assert.match(clearer, /clearConversationAfterServerConfirm\(/);
  assert.match(clearer, /method: 'DELETE'/);
  assert.match(clearer, /showToast\(error\?\.message \|\| 'I could not clear the saved conversation history\.', 'error'\)/);
  assert.match(clearer, /wipeLocal: \(\) => \{/);
  const deleteIndex = clearer.indexOf("method: 'DELETE'");
  const wipeIndex = clearer.indexOf("wipeLocal:");
  assert.ok(deleteIndex > -1 && wipeIndex > deleteIndex);
});


test("chat input busy-state handler exists and controls the request lock", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function setChatBusy\(busy\)/);
  assert.match(js, /chatPending = Boolean\(busy\)/);
  assert.match(js, /setChatBusy\(true\)/);
  assert.match(js, /setChatBusy\(false\)/);
});

test("speech recognition aggregates the complete result list", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /getSpeechTranscript\(event\.results\)/);
  assert.doesNotMatch(js, /event\.resultIndex \|\| 0/);
});


test("voice mode stays active and resumes listening after spoken replies", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /let voiceSessionActive = false/);
  assert.match(js, /function scheduleVoiceRestart\(delay = 350\)/);
  assert.match(js, /function startVoiceRecognition\(\)/);
  assert.match(js, /void talk\(transcript\)\.finally\(\(\) => scheduleVoiceRestart\(450\)\)/);
  assert.match(js, /if \(voiceSessionActive\) await respond\(finalReply, replyOptions\)/);
  assert.match(js, /button\.disabled = chatPending && !voiceSessionActive && !speechOutputActive/);
  assert.match(html, /Say “stop” during a reply to interrupt and continue/);
});


test("voice reply playback waits for completion and releases on cancellation", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /utterance\.onend = \(\) => finish\(true\)/);
  assert.match(js, /utterance\.onerror = \(event\) => finish\(false, event\?\.error \|\| 'error'\)/);
  assert.match(js, /window\.speechSynthesis\.speak\(utterance\)/);
  assert.match(js, /await respond\(finalReply, replyOptions\)/);
});

test("the microphone control interrupts active speech and stays enabled while speaking", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function cancelSpeechPlayback\(\)/);
  assert.match(js, /if \(speechOutputActive\) \{\s+cancelSpeechPlayback\(\)/);
  assert.match(js, /mic\.disabled = chatPending && !voiceSessionActive && !speechOutputActive/);
  assert.match(js, /stoppingSpeech \? 'Stop speech playback'/);
  assert.match(js, /interruptVisible = interrupt\?\.hidden === false/);
});

test("active voice conversations listen for stop commands during speech playback", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function startSpeechInterruptionListener\(\)/);
  assert.match(js, /startSpeechInterruptionListener\(\);/);
  assert.match(js, /if \(isStopSpeechCommand\(transcript\)\) \{/);
  assert.match(js, /bargeInVoiceSession\(\{ listen: true \}\)/);
  assert.match(js, /scheduleSpeechInterruptionListener\(\)/);
});

test("interim barge-in listens without submitting, and final speech still starts a new turn", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const listener = js.slice(js.indexOf("function startSpeechInterruptionListener("), js.indexOf("function cancelSpeechPlayback("));
  assert.match(listener, /looksLikeSpeechEcho\(transcript, spokenEchoSource\(\)\)/);
  assert.match(listener, /speechResultsAreFinal\(event\.results\)/);
  assert.match(listener, /shouldAcceptInterimBargeIn\(transcript\)/);
  assert.match(listener, /bargeInVoiceSession\(\{ listen: true \}\)/);
  assert.match(listener, /bargeInVoiceSession\(\{ listen: true, prompt: transcript \}\)/);
});

test("talk ignores stale turns and streamed speech waiters resolve on early pump exit", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const pump = js.slice(js.indexOf("async function pumpStreamingSpeech("), js.indexOf("function enqueueStreamingSpeech("));
  assert.match(talk, /if \(turn !== chatTurnGeneration\) return;/);
  assert.match(talk, /catch \(error\) \{\s+if \(turn !== chatTurnGeneration\) return;\s+cancelStreamingRender\(\);\s+chatStreamActive = false;/);
  assert.match(talk, /chatStreamActive = false;\s+const alreadySpokeStream = streamingSpeechStarted;\s+if \(turn === chatTurnGeneration\) releaseIdleStreamingSpeech\(\);/);
  assert.match(talk, /if \(speakReplies && alreadySpokeStream\)/);
  assert.match(js, /function releaseIdleStreamingSpeech\(\)/);
  assert.match(js, /function respond\(message, options = \{\}\) \{[\s\S]*streamedReplyText = '';/);
  assert.match(js, /function cancelSpeechPlayback\(\) \{[\s\S]*streamedReplyText = '';/);
  assert.match(talk, /if \(reply\) lastReply = finalReply;\s+streamedReplyText = '';/);
  assert.match(js, /function respond\(message, options = \{\}\) \{[\s\S]*options\.recordLastReply !== false/);
  assert.match(js, /createStreamingSentenceExtractor/);
  assert.match(pump, /speechSentenceQueue\.cancel\(\)/);
  assert.match(pump, /finally \{[\s\S]*notifyStreamingSpeechWaiters\(\)/);
});

test("short streamed replies that finish TTS before SSE done are not spoken twice", async () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const start = talk.indexOf("    if (mediaType === 'text/event-stream') {\n      if (reply) lastReply = finalReply;");
  const end = talk.indexOf("    } else if (voiceSessionActive) await respond(finalReply, replyOptions);\n    else respond(finalReply, replyOptions);");
  assert.ok(start >= 0 && end > start, "stream completion branch must stay in talk()");
  const snippet = talk.slice(start, end + 5);
  const speakCalls = [];
  const context = {
    mediaType: "text/event-stream",
    lastReply: "",
    reply: "Ready, Sir.",
    replyOptions: { sources: [] },
    finalReply: "Ready, Sir.",
    streamedReplyText: "Ready, Sir.",
    setStreamingCursor() {},
    renderResponse() {},
    data: { sources: [] },
    chatStreamActive: true,
    streamingSpeechStarted: true,
    turn: 1,
    chatTurnGeneration: 1,
    speakReplies: true,
    voiceSessionActive: false,
    setAssistantMode() {},
    returnToIdle() {},
    async finishStreamingSpeech() { return true; },
    releaseIdleStreamingSpeech() {
      context.streamingSpeechStarted = false;
    },
    respond(message) {
      context.window.speechSynthesis.speak({ text: message });
    },
    window: {
      speechSynthesis: {
        speak(utterance) {
          speakCalls.push(utterance);
        }
      }
    }
  };
  speakCalls.push({ text: "Ready, Sir." });
  await vm.runInNewContext(`(async () => { ${snippet} })()`, context);
  assert.equal(speakCalls.length, 1, "speechSynthesis.speak must not run again after streamed TTS already spoke");
  assert.equal(context.streamedReplyText, "");
});

test("empty SSE streams that close without done do not pollute conversation history", async () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const guard = "if (!donePayload) {";
  const guardAt = talk.indexOf(guard);
  const flushAt = talk.indexOf("consumeStreamingSpeech('', true);");
  const historyAt = talk.indexOf("conversationHistory = appendConversationTurn(conversationHistory, prompt, finalReply);");
  assert.ok(guardAt >= 0, "talk() must treat SSE streams without done as failed turns");
  assert.ok(flushAt > guardAt, "talk() must check for a missing done payload before flushing streamed speech");
  assert.ok(historyAt > guardAt, "failed empty streams must return before conversationHistory is updated");
  assert.match(talk, /The chat stream ended before a reply arrived\. Please try again\./);
  assert.doesNotMatch(
    talk.slice(guardAt, historyAt),
    /appendConversationTurn|savedConversation|storage\.set\('conversationHistory'/
  );

  const start = talk.indexOf(guard);
  const end = talk.indexOf("      data = donePayload && typeof donePayload === 'object' ? donePayload : { reply: streamedReplyText };");
  assert.ok(start >= 0 && end > start, "empty-stream guard must stay next to SSE completion");
  const snippet = talk.slice(start, end);
  const responses = [];
  const context = {
    donePayload: null,
    streamedReplyText: "",
    chatStreamActive: true,
    voiceSessionActive: false,
    speakReplies: false,
    lastReply: "",
    lastChatPrompt: "Hello",
    lastTurnFailed: false,
    conversationHistory: [{ role: "user", content: "Hello" }],
    savedConversation: [{ role: "user", content: "Hello" }],
    cancelSpeechPlayback() {},
    consumeStreamingSpeech() {},
    setStreamingCursor() {},
    setAssistantMode() {},
    returnToIdle() {},
    syncResponseActions() {},
    respond(message, options = {}) {
      responses.push({ message, options });
      if (options.recordLastReply !== false) context.lastReply = message;
    }
  };
  const historyBefore = JSON.stringify(context.conversationHistory);
  const savedBefore = JSON.stringify(context.savedConversation);
  await vm.runInNewContext(`(async () => { ${snippet} })()`, context);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].message, "The chat stream ended before a reply arrived. Please try again.");
  assert.equal(responses[0].options.recordLastReply, false);
  assert.equal(context.chatStreamActive, false);
  assert.equal(context.lastTurnFailed, true);
  assert.equal(context.lastReply, "");
  assert.equal(JSON.stringify(context.conversationHistory), historyBefore);
  assert.equal(JSON.stringify(context.savedConversation), savedBefore);
});

test("dropped SSE streams show Retry without copying error text into lastReply", async () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const guard = "if (!donePayload) {";
  const start = talk.indexOf(guard);
  const end = talk.indexOf("      data = donePayload && typeof donePayload === 'object' ? donePayload : { reply: streamedReplyText };");
  assert.ok(start >= 0 && end > start, "empty-stream guard must stay next to SSE completion");
  const snippet = talk.slice(start, end);
  assert.match(snippet, /lastTurnFailed = true/);
  assert.match(snippet, /recordLastReply: false/);
  assert.match(snippet, /syncResponseActions\(\)/);

  const elements = {
    "response-copy": { hidden: true, disabled: true, textContent: "Copy" },
    "response-retry": { hidden: true, disabled: true, textContent: "Retry" },
    "response-actions": { hidden: true }
  };
  const responses = [];
  const context = {
    donePayload: null,
    streamedReplyText: "",
    chatStreamActive: true,
    chatPending: false,
    voiceSessionActive: false,
    speakReplies: false,
    lastReply: "",
    lastChatPrompt: "Status report",
    lastTurnFailed: false,
    cancelSpeechPlayback() {},
    consumeStreamingSpeech() {},
    setStreamingCursor() {},
    setAssistantMode() {},
    returnToIdle() {},
    respond(message, options = {}) {
      responses.push(message);
      if (options.recordLastReply !== false) context.lastReply = message;
      context.syncResponseActions();
    },
    currentCopyableReply() {
      return String(context.lastReply || "").trim();
    },
    $(id) {
      return elements[id] || null;
    },
    syncResponseActions() {
      const busy = context.chatPending || context.chatStreamActive;
      const canCopy = Boolean(context.currentCopyableReply()) && !busy;
      const canRetry = context.lastTurnFailed && Boolean(context.lastChatPrompt) && !busy;
      elements["response-copy"].hidden = !canCopy;
      elements["response-copy"].disabled = !canCopy;
      elements["response-retry"].hidden = !canRetry;
      elements["response-retry"].disabled = !canRetry;
      elements["response-actions"].hidden = !(canCopy || canRetry);
    }
  };
  await vm.runInNewContext(`(async () => { ${snippet} })()`, context);
  assert.deepEqual(responses, ["The chat stream ended before a reply arrived. Please try again."]);
  assert.equal(context.lastTurnFailed, true);
  assert.equal(context.lastReply, "", "dropped SSE error text must not populate lastReply");
  assert.equal(elements["response-retry"].hidden, false);
  assert.equal(elements["response-retry"].disabled, false);
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-copy"].disabled, true);
});

test("mid-stream SSE drops after partial tokens stay incomplete and do not flush cut-off speech", async () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const guard = "if (!donePayload) {";
  const start = talk.indexOf(guard);
  const flushAt = talk.indexOf("consumeStreamingSpeech('', true);");
  const historyAt = talk.indexOf("conversationHistory = appendConversationTurn(conversationHistory, prompt, finalReply);");
  const end = talk.indexOf("      data = donePayload && typeof donePayload === 'object' ? donePayload : { reply: streamedReplyText };");
  assert.ok(start >= 0 && end > start, "missing-done guard must stay next to SSE completion");
  assert.ok(flushAt > start, "partial SSE drops must be detected before streamed speech is flushed");
  assert.ok(historyAt > start, "incomplete streamed turns must return before conversationHistory is updated");
  assert.match(talk, /The chat stream ended before the reply finished\. Please try again\./);
  assert.doesNotMatch(
    talk.slice(start, historyAt),
    /appendConversationTurn|savedConversation|storage\.set\('conversationHistory'/
  );

  const snippet = talk.slice(start, end);
  assert.match(snippet, /cancelSpeechPlayback\(\)/);
  assert.match(snippet, /lastTurnFailed = true/);
  assert.match(snippet, /recordLastReply: false/);
  assert.match(snippet, /syncResponseActions\(\)/);

  const truncated = "The reactor is holding at";
  const speechCalls = [];
  const responses = [];
  const elements = {
    "response-copy": { hidden: true, disabled: true, textContent: "Copy" },
    "response-retry": { hidden: true, disabled: true, textContent: "Retry" },
    "response-actions": { hidden: true }
  };
  const context = {
    donePayload: null,
    streamedReplyText: truncated,
    chatStreamActive: true,
    chatPending: false,
    voiceSessionActive: false,
    speakReplies: true,
    streamingSpeechStarted: true,
    lastReply: "",
    lastChatPrompt: "Status report",
    lastTurnFailed: false,
    conversationHistory: [{ role: "user", content: "Hello" }],
    savedConversation: [{ role: "user", content: "Hello" }],
    storage: {
      writes: [],
      set(key, value) {
        this.writes.push([key, value]);
      }
    },
    cancelSpeechPlayback() {
      context.streamingSpeechStarted = false;
      context.streamedReplyText = "";
      speechCalls.push({ type: "cancel" });
    },
    consumeStreamingSpeech(buffer, flush = false) {
      speechCalls.push({ type: "consume", buffer, flush });
    },
    setStreamingCursor() {},
    setAssistantMode() {},
    returnToIdle() {},
    respond(message, options = {}) {
      responses.push({ message, options });
      if (options.recordLastReply !== false) context.lastReply = message;
      context.syncResponseActions();
    },
    currentCopyableReply() {
      return String(context.lastReply || "").trim();
    },
    $(id) {
      return elements[id] || null;
    },
    syncResponseActions() {
      const busy = context.chatPending || context.chatStreamActive;
      const canCopy = Boolean(context.currentCopyableReply()) && !busy;
      const canRetry = context.lastTurnFailed && Boolean(context.lastChatPrompt) && !busy;
      elements["response-copy"].hidden = !canCopy;
      elements["response-copy"].disabled = !canCopy;
      elements["response-retry"].hidden = !canRetry;
      elements["response-retry"].disabled = !canRetry;
      elements["response-actions"].hidden = !(canCopy || canRetry);
    }
  };
  const historyBefore = JSON.stringify(context.conversationHistory);
  const savedBefore = JSON.stringify(context.savedConversation);
  await vm.runInNewContext(`(async () => { ${snippet} })()`, context);
  assert.equal(responses.length, 1);
  assert.equal(responses[0].message, "The chat stream ended before the reply finished. Please try again.");
  assert.equal(responses[0].options.recordLastReply, false);
  assert.equal(context.lastTurnFailed, true);
  assert.equal(context.lastReply, "", "truncated SSE fragments must not populate lastReply");
  assert.equal(JSON.stringify(context.conversationHistory), historyBefore);
  assert.equal(JSON.stringify(context.savedConversation), savedBefore);
  assert.deepEqual(context.storage.writes, []);
  assert.equal(elements["response-retry"].hidden, false);
  assert.equal(elements["response-retry"].disabled, false);
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-copy"].disabled, true);
  assert.deepEqual(speechCalls, [{ type: "cancel" }]);
  assert.equal(
    speechCalls.some((call) => call.type === "consume" && call.flush === true),
    false,
    "cut-off streamed speech must not be flushed after a mid-stream SSE drop"
  );
});

test("empty /api/chat replies render the fallback error and enable Retry without polluting history", async () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  const start = talk.indexOf("    const reply = typeof data.reply === 'string' ? data.reply.trim() : streamedReplyText.trim();");
  const end = talk.indexOf("    lastTurnFailed = !reply;\n    syncResponseActions();");
  assert.ok(start >= 0 && end > start, "talk() must keep the empty-reply fallback next to history persistence");
  const snippet = talk.slice(start, end + "    lastTurnFailed = !reply;\n    syncResponseActions();".length);
  assert.match(snippet, /if \(reply\) \{[\s\S]*appendConversationTurn[\s\S]*storage\.set\('conversationHistory'[\s\S]*savedConversation/);
  assert.match(snippet, /I received an empty response from the chat service\. Please try again\./);

  const responses = [];
  const elements = {
    "response-copy": { hidden: true, disabled: true, textContent: "Copy" },
    "response-retry": { hidden: true, disabled: true, textContent: "Retry" },
    "response-actions": { hidden: true }
  };
  const context = {
    data: { reply: "   " },
    streamedReplyText: "",
    mediaType: "application/json",
    prompt: "Status report",
    conversationHistory: [{ role: "user", content: "Hello" }],
    savedConversation: [{ role: "user", content: "Hello" }],
    lastReply: "",
    lastChatPrompt: "Status report",
    lastTurnFailed: false,
    chatPending: false,
    chatStreamActive: false,
    voiceSessionActive: false,
    speakReplies: false,
    streamingSpeechStarted: false,
    turn: 1,
    chatTurnGeneration: 1,
    storage: {
      writes: [],
      set(key, value) {
        this.writes.push([key, value]);
      }
    },
    updateTokenUsage() {},
    appendConversationTurn(history, prompt, reply) {
      return [...history, { role: "user", content: prompt }, { role: "assistant", content: reply }];
    },
    capSavedConversation(messages) {
      return messages;
    },
    renderConversationLog() {},
    renderResponse() {},
    setStreamingCursor() {},
    releaseIdleStreamingSpeech() {},
    finishStreamingSpeech: async () => {},
    setAssistantMode() {},
    returnToIdle() {},
    respond(message, options = {}) {
      responses.push(message);
      if (options.recordLastReply !== false) context.lastReply = message;
    },
    currentCopyableReply() {
      return String(context.lastReply || "").trim();
    },
    $(id) {
      return elements[id] || null;
    },
    syncResponseActions() {
      const busy = context.chatPending || context.chatStreamActive;
      const canCopy = Boolean(context.currentCopyableReply()) && !busy;
      const canRetry = context.lastTurnFailed && Boolean(context.lastChatPrompt) && !busy;
      elements["response-copy"].hidden = !canCopy;
      elements["response-copy"].disabled = !canCopy;
      elements["response-retry"].hidden = !canRetry;
      elements["response-retry"].disabled = !canRetry;
      elements["response-actions"].hidden = !(canCopy || canRetry);
    }
  };
  const historyBefore = JSON.stringify(context.conversationHistory);
  const savedBefore = JSON.stringify(context.savedConversation);
  await vm.runInNewContext(`(async () => { ${snippet} })()`, context);
  assert.deepEqual(responses, ["I received an empty response from the chat service. Please try again."]);
  assert.equal(context.lastTurnFailed, true);
  assert.equal(context.lastReply, "", "empty-reply error text must not populate lastReply");
  assert.equal(JSON.stringify(context.conversationHistory), historyBefore);
  assert.equal(JSON.stringify(context.savedConversation), savedBefore);
  assert.deepEqual(context.storage.writes, []);
  assert.equal(elements["response-retry"].hidden, false);
  assert.equal(elements["response-retry"].disabled, false);
  assert.equal(elements["response-copy"].hidden, true);
  assert.equal(elements["response-copy"].disabled, true);
});

test("streaming HUD shows a responding cursor and keeps the message field available", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(html, /id="chat-interrupt"/);
  assert.match(js, /setAssistantMode\('responding', 'STREAMING RESPONSE'\)/);
  assert.match(js, /element\.dataset\.streaming = 'true'/);
  assert.match(js, /if \(input\) input\.disabled = false/);
  assert.match(js, /else if \(!speakReplies\) \{\s+setAssistantMode\('responding'\);\s+returnToIdle\(1_100\);/);
  assert.match(css, /\.response\[data-streaming="true"\]::after/);
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.response\[data-streaming="true"\]::after\{animation:none/);
});

test("voice interruption monitoring starts after browser speech begins", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const speakFunction = js.slice(js.indexOf("async function speak("), js.indexOf("async function playSpeech("));
  assert.doesNotMatch(speakFunction, /startSpeechInterruptionListener/);
  assert.match(js, /utterance\.onstart = \(\) => \{\s+if \(generation !== speechGeneration\) return;\s+setAssistantMode\('speaking'\);\s+scheduleSpeechInterruptionListener\(\)/);
});

test("voice conversations use browser speech synthesis and fail gracefully when it is unavailable", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /pickPreferredVoice\(list, voiceLanguage\)/);
  assert.match(js, /utterance\.lang = voiceLanguage/);
  assert.match(js, /utterance\.rate = speechRate/);
  assert.match(js, /utterance\.pitch = speechPitch/);
  assert.match(js, /chunkSpeechText\(spoken\)/);
  assert.match(js, /if \(speechSynthesisBusy\(\)\) window\.speechSynthesis\.cancel\(\)/);
  assert.match(js, /Spoken replies are unavailable in this browser\./);
  assert.match(js, /window\.speechSynthesis\.speak\(utterance\)/);
  assert.doesNotMatch(js, /ElevenLabs|GOOGLE_TTS_API_KEY/);
  assert.match(js, /Authorization: `Bearer \$\{loginPassword\}`/);
  assert.match(html, /id="login-password"/);
});

test("mobile navigation opens one selected panel instead of a long scrolling dashboard", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  assert.match(js, /function setMobileView\(targetId\)/);
  assert.match(js, /section\.hidden = !\(showHome \|\| section === targetSection\)/);
  assert.match(js, /module\.hidden = module !== selectedModule/);
  assert.match(html, /href="#quick-start"/);
  assert.match(html, /href="#journal-module"/);
  assert.match(html, /href="#habits-module"/);
  assert.match(css, /html, body \{[^}]*overflow:hidden/);
  assert.match(css, /\.main-area > section:not\(\[hidden\]\)[^{]*\{[^}]*overflow-y:auto/);
  assert.match(css, /\[hidden\]\{display:none!important\}/);
  assert.match(js, /sidebar\?\.toggleAttribute\('inert'/);
  assert.match(js, /mainArea\?\.toggleAttribute\('inert'/);
  assert.match(js, /element\.getClientRects\(\)\.length > 0/);
  assert.match(js, /event\.key === 'Tab' && sidebar\?\.classList\.contains\('is-open'\)/);
  assert.match(html, /<nav class="side-nav" aria-label="Workspace">/);
  assert.match(html, /href="#system-panel"/);
  assert.match(html, /href="#data-tools"/);
});

test("core dashboard renders task, finance, reminder and clock state", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function updateClock\(\)/);
  assert.match(js, /function getBalance\(\)/);
  assert.match(js, /function renderTasks\(\)/);
  assert.match(js, /function renderFinances\(\)/);
  assert.match(js, /function renderReminders\(\)/);
  assert.match(js, /function render\(\)/);
});

test("memory vault exposes searchable, categorized and pinnable local memories", () => {
  for (const id of ["memory-category", "memory-search", "memory-count"]) {
    assert.match(html, new RegExp(`id="${id}"`), `Missing ${id}`);
  }
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /selectRelevantMemories\(state\.memories, prompt, 10\)/);
  assert.match(js, /button\.dataset\.memoryAction === 'pin'/);
  assert.match(js, /button\.dataset\.memoryAction === 'edit'/);
});

test("memory vault hydrates from D1 and syncs add, edit, delete, and clear actions", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /async function restoreSavedMemories\(/);
  assert.match(js, /fetch\('\/api\/memories'/);
  assert.match(js, /shouldImportLocalMemories\(\{ memories, localMemories, memoriesImported \}\)/);
  assert.match(js, /MEMORIES_IMPORTED_STORAGE_KEY/);
  assert.match(js, /storage\.set\(MEMORIES_IMPORTED_STORAGE_KEY, true\)/);
  assert.match(js, /void restoreSavedMemories\(\)/);
  assert.match(js, /syncMemoryUpsert\(/);
  assert.match(js, /await syncMemoryDelete\(memory\.id\)/);
  assert.match(js, /\/api\/memories\?all=1/);
  const clearer = js.slice(js.indexOf("async function clearAllLocalData("), js.indexOf("function renderResponse("));
  const deleteIndex = clearer.indexOf("/api/memories?all=1");
  const wipeIndex = clearer.indexOf("clearJarvisStorage(localStorage)");
  assert.ok(deleteIndex > -1 && wipeIndex > deleteIndex);
  assert.match(clearer, /Synced cross-device memories will also be cleared/);
});

test("memory vault boot waits for health before restoring and does not race a second startup fetch", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /let chatAuthRequired = null/);
  assert.match(js, /return Boolean\(loginPassword\) \|\| chatAuthRequired === false/);
  const health = js.slice(js.indexOf("async function syncChatAccessFromHealth("), js.indexOf("function setLoginStatus("));
  assert.match(health, /await Promise\.all\(\[restoreSavedConversation\(\), restoreSavedMemories\(\)\]\)/);
  const login = js.slice(js.indexOf("bind\('login-form', 'submit'"), js.indexOf("bind\('chat-form', 'submit'"));
  assert.match(login, /void restoreSavedMemories\(\)/);
  const boot = js.slice(js.lastIndexOf("applyLocalConversationFallback();"));
  assert.match(boot, /void syncChatAccessFromHealth\(\)/);
  assert.doesNotMatch(boot, /restoreSavedMemories/);
});

test("memory vault surfaces D1 sync failures and toggles the HUD badge", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(html, /id="memory-sync-badge"[^>]*>LOCAL</);
  assert.match(html, /data-memory-sync-badge>LOCAL</);
  assert.match(js, /function setMemorySyncBadge\(synced\)/);
  assert.match(js, /querySelectorAll\('\[data-memory-sync-badge\], \.memory-sync-badge'\)/);
  assert.match(js, /synced === true \? 'SYNCED' : 'LOCAL'/);
  const upsert = js.slice(js.indexOf("async function syncMemoryUpsert("), js.indexOf("async function syncRestoredMemories("));
  assert.match(upsert, /showToast\(error\?\.message \|\| 'I could not sync that memory to the server\.', 'error'\)/);
  assert.match(upsert, /setMemorySyncBadge\(true\)/);
  assert.match(upsert, /setMemorySyncBadge\(false\)/);
  assert.doesNotMatch(upsert, /console\.warn\('J\.A\.R\.V\.I\.S\. could not sync that memory to the server\.'/);
  const restore = js.slice(js.indexOf("async function restoreSavedMemories("), js.indexOf("async function syncMemoryUpsert("));
  assert.match(restore, /setMemorySyncBadge\(true\)/);
  assert.match(restore, /setMemorySyncBadge\(false\)/);
});

test("chat UI explains provider-reported token use without exposing plan balances", () => {
  assert.match(html, /id="chat-usage"/);
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /function updateTokenUsage\(usage\)/);
  assert.match(js, /not your plan allowance/);
});

test("orb animation respects reduced-motion preferences", () => {
  const css = readFileSync(new URL("../style.css", import.meta.url), "utf8");
  const orb = readFileSync(new URL("../orb.js", import.meta.url), "utf8");
  assert.match(css, /@keyframes coreBreath/);
  assert.match(css, /prefers-reduced-motion:reduce[\s\S]*orb-core/);
  assert.match(orb, /canvas\.getContext\('2d'\)/);
  assert.match(orb, /if \(ctx\)/);
  assert.match(orb, /prefers-reduced-motion: reduce/);
  assert.match(orb, /document\.hidden/);
  assert.match(orb, /visibilitychange/);
  assert.match(orb, /const ease = still\.matches \? 1 : Math\.min\(1, dt \* 5\)/);
  assert.match(orb, /window\.addEventListener\('resize', handleViewportChange\)/);
  assert.match(orb, /IntersectionObserver/);
  assert.match(orb, /if \(!cachedWidth\) return;/);
});

test("backup restore clears existing keys and checks every storage write", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  assert.match(js, /restoreBackupValues\(values,/);
  assert.match(js, /storage: localStorage/);
  assert.match(js, /clearBackupKeys: \(\) => clearBackupKeys\(localStorage\)/);
  assert.match(js, /set: \(key, value\) => storage\.set\(key, value\)/);
  assert.match(js, /if \(!restored\) \{\s+showToast\('Could not restore this backup\. Check available browser storage\.', 'error'\);\s+return;/);
  assert.match(js, /async function syncRestoredMemories\(/);
  assert.match(js, /planBackupMemorySync\(data, \{ replaceConfirmed: replaceSharedMemories \}\)/);
  assert.match(js, /if \(memoryPlan\.sync\) \{\s+const memoriesSynced = await syncRestoredMemories\(values\.memories, \{ replace: memoryPlan\.replace \}\);/);
  assert.match(js, /if \(!memoriesSynced\) return;/);
  assert.match(js, /window\.confirm\(REPLACE_SHARED_MEMORIES_CONFIRM\)/);
  const restoreSync = js.slice(js.indexOf("async function syncRestoredMemories("), js.indexOf("async function syncMemoryDelete("));
  assert.match(restoreSync, /if \(!Array\.isArray\(memories\)\) return true;/);
  assert.match(restoreSync, /JSON\.stringify\(replace \? \{ memories: restored, replace: true \} : \{ memories: restored \}\)/);
  assert.match(restoreSync, /MEMORIES_IMPORTED_STORAGE_KEY, false/);
  assert.doesNotMatch(restoreSync, /\/api\/memories\?all=1/);
  assert.match(restoreSync, /showToast\(error\?\.message \|\| 'I could not sync restored memories to the server\.', 'error'\)/);
});

test("chat error replies do not race returnToIdle against spoken playback", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const talk = js.slice(js.indexOf("async function talk(message)"), js.indexOf("bind('login-form', 'submit'"));
  assert.match(talk, /if \(!speakReplies\) \{\s+setAssistantMode\('error'\);\s+returnToIdle\(3_500\);/);
});

test("daily briefing unlocks speech audio on tap", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const handler = js.slice(js.indexOf("bind('briefing-button', 'click'"), js.indexOf("function populateVoiceSelect("));
  assert.match(handler, /void unlockSpeechAudio\(\);/);
});

test("startup functions are all defined", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  for (const name of ["updateClock", "render", "renderTasks", "renderFinances", "renderReminders", "getBalance"]) {
    assert.match(js, new RegExp(`function ${name}\\(`), `Missing ${name}`);
  }
});


test('chat context, memory controls and voice feedback are exposed accessibly', () => {
  assert.match(html, /id="clear-conversation"/);
  assert.match(html, /id="memory-search"/);
  assert.match(html, /id="voice-transcript"[^>]*aria-live="polite"/);
  assert.match(html, /id="voice-language"/);
  assert.match(html, /id="voice-output"/);
  assert.match(html, /id="voice-rate"/);
  assert.match(html, /id="voice-pitch"/);
  assert.match(html, /id="preview-voice"/);
  assert.match(html, /id="voice-readout"/);
});


test('cloud Neural2-B speech is identified with a browser SpeechSynthesis fallback', () => {
  assert.match(html, /Cloud Neural2-B/);
  assert.match(html, /browser SpeechSynthesis as the fallback/);
  assert.match(html, /NEURAL2-B/);
  assert.match(html, /Voice input language/);
  assert.doesNotMatch(html, /BROWSER VOICE/);
  assert.doesNotMatch(html, /ELEVENLABS/);
});

test("speech chunk errors reset speaking mode and surface non-cancel playback failures", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const playSpeech = js.slice(js.indexOf("async function playSpeech("), js.indexOf("function setChatBusy("));
  assert.match(js, /utterance\.onerror = \(event\) => finish\(false, event\?\.error \|\| 'error'\)/);
  assert.match(playSpeech, /if \(!played\) \{\s+if \(generation === speechGeneration\) \{\s+const speechError = String\(outcome\?\.error \|\| ''\);\s+setAssistantMode\('idle'\);/);
  assert.match(playSpeech, /if \(speechError && speechError !== 'canceled' && speechError !== 'interrupted'\) \{\s+setAssistantMode\('error', 'BROWSER VOICE PLAYBACK FAILED'\);\s+showToast\('Spoken replies could not be played in this browser\.', 'error'\);/);
});

test("speech chunk watchdog cancels a wedged utterance before continuing", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const chunkPlayer = js.slice(js.indexOf("function playSpeechChunk("), js.indexOf("async function playSpeech("));
  assert.match(chunkPlayer, /watchdog = window\.setTimeout\(\(\) => \{\s+if \(generation === speechGeneration && speechSynthesisBusy\(\)\) \{\s+window\.speechSynthesis\.cancel\(\);\s+\}\s+finish\(true\);/);
});

test("loadSpeechVoices removes its voiceschanged listener and clears the fallback timer", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const loader = js.slice(js.indexOf("function loadSpeechVoices("), js.indexOf("function resolveSpeechVoice("));
  assert.match(loader, /timer = window\.setTimeout\(finish, 1_500\)/);
  assert.match(loader, /typeof window\.speechSynthesis\.removeEventListener === 'function'/);
  assert.match(loader, /window\.speechSynthesis\.removeEventListener\('voiceschanged', finish\)/);
  assert.match(loader, /window\.clearTimeout\(timer\)/);
});

test("read last reply unlocks audio and speaks even when automatic replies are off", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const handler = js.slice(js.indexOf("bind('speak-last', 'click'"), js.indexOf("function updateVoiceButton("));
  assert.match(handler, /void unlockSpeechAudio\(\);/);
  assert.match(handler, /void speak\(lastReply, \{ force: true \}\);/);
  assert.match(js, /if \(!spoken \|\| \(!speakReplies && options\.force !== true\)\) return false;/);
});

test("non-English voice dropdown and readout follow the selected language", () => {
  const js = readFileSync(new URL("../main.js", import.meta.url), "utf8");
  const populate = js.slice(js.indexOf("function populateVoiceSelect("), js.indexOf("function updateVoiceReadout("));
  const readout = js.slice(js.indexOf("function updateVoiceReadout("), js.indexOf("function syncVoiceControls("));
  assert.match(populate, /rankSpeechVoices\(cachedSpeechVoices, voiceLanguage\)/);
  assert.match(populate, /No matching \$\{voiceLanguage\} voices/);
  assert.match(populate, /select\.disabled = true/);
  assert.match(populate, /Auto · best matching voice/);
  assert.match(readout, /resolved\?\.name \|\| \(english \? \(voiceName \|\| 'AUTO'\) : 'AUTO'\)/);
  assert.match(js, /if \(selected && voiceMatchesLanguage\(selected, voiceLanguage\)\)/);
  assert.match(js, /populateVoiceSelect\(\);\s+updateVoiceReadout\(\);/);
});
