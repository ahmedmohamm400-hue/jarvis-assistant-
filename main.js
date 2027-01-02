import { commandPrompts } from './commands.js';
import {
  chunkSpeechText,
  clampSpeechPitch,
  clampSpeechRate,
  cleanSpeechText,
  coalesceSpeechSegments,
  createSpeechSentenceQueue,
  createStreamingSentenceExtractor,
  getSpeechTranscript,
  isStopSpeechCommand,
  JARVIS_SPEECH_PITCH,
  JARVIS_SPEECH_RATE,
  looksLikeSpeechEcho,
  pickPreferredVoice,
  rankSpeechVoices,
  shouldAcceptInterimBargeIn,
  SPEECH_CHUNK_MAX,
  SPEECH_CHUNK_PAUSE_MS,
  speechChunkWatchdogMs,
  speechRecognitionRetryDelayMs,
  speechResultsAreFinal,
  VOICE_PREVIEW_LINE,
  voiceMatchesLanguage
} from './voice-utils.js';
import {
  canonicalMemoryText,
  clearMemoriesAfterServerConfirm,
  inferMemoryCategory,
  MAX_MEMORIES,
  MEMORIES_IMPORTED_STORAGE_KEY,
  MEMORY_CATEGORIES,
  mergeMemoriesByIdOrText,
  parseRememberCommand,
  selectRelevantMemories,
  shouldImportLocalMemories
} from './memory-utils.js';
import {
  appendConversationTurn,
  capSavedConversation,
  cleanConversationHistory,
  clearConversationAfterServerConfirm,
  HISTORY_IMPORTED_STORAGE_KEY,
  shouldImportLocalHistory
} from './conversation-utils.js';
import {
  BACKUP_KEYS,
  backupHasMemoriesArray,
  cleanFocusSessions,
  cleanFocusTimer,
  cleanGoals,
  cleanHabits,
  cleanJournal,
  cleanNotes,
  cleanVoiceLanguage,
  clearBackupKeys,
  clearJarvisStorage,
  planBackupMemorySync,
  REPLACE_SHARED_MEMORIES_CONFIRM,
  restoreBackupValues
} from './backup-utils.js';
import { pulseSpeechBoundary, resetAudioReactive, setAudioLevel } from './orb.js';
import { isResearchRequest } from './research-utils.js';
import { copyHudCode, renderMarkdown } from './markdown-utils.js';
import {
  computeRmsAmplitude,
  createMicAudioMonitor,
  normalizeRmsAmplitude,
  prefersReducedMotion,
  speechBoundaryPulseStrength
} from './orb-audio.js';

/* J.A.R.V.I.S. dashboard controller
 * Keeps the existing HTML contract while making storage, forms, chat,
 * voice input, reminders, and calendar export more defensive.
 */

const $ = (id) => document.getElementById(id);
const STORAGE_PREFIX = 'jarvis_';
const MAX_TASKS = 300;
const MAX_TRANSACTIONS = 500;
const MAX_REMINDERS = 100;
const CHAT_TIMEOUT_MS = 45_000;

const storage = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) {
      console.warn(`J.A.R.V.I.S. could not read ${key} from local storage.`, error);
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value));
      return true;
    } catch (error) {
      console.warn(`J.A.R.V.I.S. could not save ${key} to local storage.`, error);
      return false;
    }
  }
};

const createId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const asText = (value, maxLength) =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const cleanMemories = (value) => Array.isArray(value)
  ? value.map((item) => {
      const text = asText(typeof item === 'string' ? item : item?.text, 300);
      if (!text) return null;
      return {
        id: asText(item?.id, 100) || createId(),
        text,
        category: MEMORY_CATEGORIES.includes(item?.category) ? item.category : inferMemoryCategory(text),
        pinned: item?.pinned === true,
        createdAt: Number.isFinite(item?.createdAt) ? item.createdAt : Date.now()
      };
    }).filter(Boolean).slice(-MAX_MEMORIES)
  : [];

const cleanTasks = (value) => Array.isArray(value)
  ? value
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        id: asText(item.id, 100) || createId(),
        text: asText(item.text, 160),
        done: item.done === true
      }))
      .filter((item) => item.text)
      .slice(-MAX_TASKS)
  : [];

const cleanTransactions = (value) => Array.isArray(value)
  ? value
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        id: asText(String(item.id ?? ''), 100) || createId(),
        label: asText(item.label, 80),
        amount: Number(item.amount),
        type: item.type === 'income' ? 'income' : 'expense'
      }))
      .filter((item) => item.label && Number.isFinite(item.amount) && item.amount > 0)
      .slice(-MAX_TRANSACTIONS)
  : [];

const cleanReminders = (value) => Array.isArray(value)
  ? value
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        id: asText(item.id, 100) || createId(),
        text: asText(item.text, 120),
        at: typeof item.at === 'string' && Number.isFinite(Date.parse(item.at))
          ? new Date(item.at).toISOString()
          : '',
        sent: item.sent === true
      }))
      .filter((item) => item.text && item.at)
      .slice(-MAX_REMINDERS)
  : [];

const state = {
  memories: cleanMemories(storage.get('memories', [])),
  tasks: cleanTasks(storage.get('tasks', [])),
  transactions: cleanTransactions(storage.get('transactions', [])),
  reminders: cleanReminders(storage.get('reminders', []))
};

let speakReplies = storage.get('speakReplies', true) !== false;
let lastReply = '';
let lastChatPrompt = '';
let lastTurnFailed = false;
let chatPending = false;
let conversationHistory = cleanConversationHistory(storage.get('conversationHistory', []));
let savedConversation = [];
let sessionTokenUsage = 0;
const savedVoiceLanguage = storage.get('voiceLanguage', 'en-GB');
let voiceLanguage = cleanVoiceLanguage(savedVoiceLanguage);
const savedVoiceName = storage.get('voiceName', '');
let voiceName = typeof savedVoiceName === 'string' ? savedVoiceName.trim().slice(0, 180) : '';
let speechRate = clampSpeechRate(storage.get('voiceRate', JARVIS_SPEECH_RATE));
let speechPitch = clampSpeechPitch(storage.get('voicePitch', JARVIS_SPEECH_PITCH));
let cachedSpeechVoices = [];
let speechVoicesListenerBound = false;
let speechGeneration = 0;
let speechActivityGeneration = 0;
let speechOutputActive = false;
let activeSpeechUtterance = null;
let loginPassword = '';
let chatAuthRequired = null;
let recognition = null;
let interruptionRecognition = null;
let interruptionStartTimer = null;
let voiceInputPending = false;
let voiceSessionActive = false;
let voiceRestartTimer = null;
let liveVoiceTranscript = '';
let voiceUserTyping = false;
let voiceTypingTimer = null;
let voiceRecognitionFailures = 0;
let voiceRecognitionLastError = '';
const VOICE_TYPING_IDLE_MS = 1_200;
let chatAbortController = null;
let chatAbortReason = '';
let chatTurnGeneration = 0;
let chatStreamActive = false;
let streamingSpeechStarted = false;
let streamingSpeechPump = false;
let streamingSpeechWaiters = [];
const speechSentenceQueue = createSpeechSentenceQueue();
const streamingSentenceExtractor = createStreamingSentenceExtractor();
let streamedReplyText = '';
let reminderTimer = null;
let assistantModeTimer = null;
let micAudioMonitor = null;
let micAudioMonitorGeneration = 0;
let micAudioMonitorStarting = false;
let micAudioMonitorDisabled = false;
const reducedMotionQuery = typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

const assistantModes = {
  idle: ['STANDBY', 'SYSTEM IDLE · STANDING BY'],
  listening: ['LISTENING', 'MICROPHONE ACTIVE · LISTENING'],
  thinking: ['THINKING', 'PROCESSING YOUR REQUEST'],
  speaking: ['SPEAKING', 'VOICE OUTPUT ACTIVE'],
  researching: ['RESEARCHING', 'LIVE WEB SEARCH · PARALLEL SEARCH'],
  responding: ['READY', 'RESPONSE READY'],
  alert: ['ATTENTION', 'A REMINDER NEEDS YOUR ATTENTION'],
  error: ['ATTENTION', 'CONNECTION ISSUE · CHECK THE RESPONSE']
};

function setAssistantMode(mode, detail = '') {
  if (assistantModeTimer !== null) {
    window.clearTimeout(assistantModeTimer);
    assistantModeTimer = null;
  }
  const safeMode = Object.hasOwn(assistantModes, mode) ? mode : 'idle';
  const orb = $('assistant-orb');
  if (orb) {
    orb.dataset.mode = safeMode;
    orb.classList.remove(...Object.keys(assistantModes).map((name) => `mode-${name}`));
    orb.classList.add(`mode-${safeMode}`);
  }
  setText('orb-caption', assistantModes[safeMode][0]);
  setText('assistant-activity', detail || assistantModes[safeMode][1]);
  const systemStatus = $('system-status');
  if (systemStatus) systemStatus.textContent = safeMode === 'idle' ? 'SYSTEM ONLINE' : assistantModes[safeMode][0].toUpperCase();
}

function returnToIdle(delay = 0) {
  if (assistantModeTimer !== null) window.clearTimeout(assistantModeTimer);
  assistantModeTimer = window.setTimeout(() => {
    assistantModeTimer = null;
    setAssistantMode('idle');
  }, delay);
}

function audioReactiveMotionAllowed() {
  return !prefersReducedMotion(reducedMotionQuery);
}

async function stopListeningAudioMonitor() {
  micAudioMonitorGeneration += 1;
  micAudioMonitorStarting = false;
  const session = micAudioMonitor;
  micAudioMonitor = null;
  resetAudioReactive();
  if (!session || typeof session.stop !== 'function') return;
  try {
    await session.stop();
  } catch (error) {
    console.warn('J.A.R.V.I.S. could not close the microphone analyser.', error);
  }
}

async function startListeningAudioMonitor() {
  if (micAudioMonitorDisabled || !audioReactiveMotionAllowed() || !voiceSessionActive) return;
  if (micAudioMonitor?.active || micAudioMonitorStarting) return;
  micAudioMonitorStarting = true;
  const generation = ++micAudioMonitorGeneration;
  try {
    const session = await createMicAudioMonitor({
      reducedMotion: !audioReactiveMotionAllowed(),
      onLevel: (level) => {
        if (generation !== micAudioMonitorGeneration) return;
        setAudioLevel(level);
      },
      onSession: (liveSession) => {
        if (generation !== micAudioMonitorGeneration || !voiceSessionActive || !audioReactiveMotionAllowed()) {
          if (liveSession && typeof liveSession.stop === 'function') void liveSession.stop();
          return;
        }
        micAudioMonitor = liveSession;
      }
    });
    if (generation !== micAudioMonitorGeneration || !voiceSessionActive || !audioReactiveMotionAllowed()) {
      if (session && typeof session.stop === 'function') await session.stop();
      return;
    }
    micAudioMonitor = session;
  } catch (error) {
    micAudioMonitor = null;
    resetAudioReactive();
    console.warn('J.A.R.V.I.S. microphone analyser is unavailable; using the procedural orb.', error);
  } finally {
    if (generation === micAudioMonitorGeneration) micAudioMonitorStarting = false;
  }
}

function resetSpeechBoundaryPulse() {
  resetAudioReactive();
}

function attachSpeechBoundaryPulse(utterance, generation) {
  if (!utterance) return;
  utterance.onboundary = (event) => {
    if (generation !== speechGeneration || !audioReactiveMotionAllowed()) return;
    pulseSpeechBoundary(speechBoundaryPulseStrength(event));
  };
}

function handleReducedMotionChange() {
  if (!audioReactiveMotionAllowed()) {
    void stopListeningAudioMonitor();
    resetSpeechBoundaryPulse();
    stopCloudAudioAnalyser();
    return;
  }
  if (voiceSessionActive && recognition) void startListeningAudioMonitor();
}

const currency = new Intl.NumberFormat('en-DE', {
  style: 'currency',
  currency: 'EUR'
});
const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
});
const reminderDateFormatter = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short'
});

function formatMoney(value) {
  const amount = Number(value);
  return currency.format(Number.isFinite(amount) ? amount : 0);
}

const WORKSPACE_CONTEXT_MAX_CHARS = 800;

function sanitizeWorkspaceSnippet(value, maxLength = 80) {
  return String(value ?? '')
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/```+/g, "'")
    .replace(/<<<+/g, ' ')
    .replace(/>>>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function buildWorkspaceContext() {
  const openTasks = state.tasks
    .filter((task) => !task.done)
    .slice(-5)
    .reverse()
    .map((task) => sanitizeWorkspaceSnippet(task.text, 60))
    .filter(Boolean);
  const upcomingReminders = state.reminders
    .filter((reminder) => !reminder.sent)
    .slice()
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, 4)
    .map((reminder) => {
      const when = Number.isFinite(Date.parse(reminder.at))
        ? new Date(reminder.at).toISOString().slice(0, 16).replace('T', ' ')
        : '';
      const text = sanitizeWorkspaceSnippet(reminder.text, 50);
      return text ? `${when} ${text}`.trim() : '';
    })
    .filter(Boolean);
  const activeGoals = (Array.isArray(extended?.goals) ? extended.goals : [])
    .filter((goal) => (Number(goal.progress) || 0) < 100)
    .slice(0, 4)
    .map((goal) => {
      const title = sanitizeWorkspaceSnippet(goal.title, 50);
      const progress = Math.max(0, Math.min(100, Number(goal.progress) || 0));
      return title ? `${title} (${progress}%)` : '';
    })
    .filter(Boolean);
  const summary = [
    `Open tasks: ${openTasks.length ? openTasks.join('; ') : 'none'}`,
    `Upcoming reminders: ${upcomingReminders.length ? upcomingReminders.join('; ') : 'none'}`,
    `Active goals: ${activeGoals.length ? activeGoals.join('; ') : 'none'}`,
    `Finance balance: ${sanitizeWorkspaceSnippet(formatMoney(getBalance()), 32)}`
  ].join('\n');
  return summary
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/```+/g, ' ')
    .replace(/<<<+/g, ' ')
    .replace(/>>>/g, ' ')
    .trim()
    .slice(0, WORKSPACE_CONTEXT_MAX_CHARS);
}

function getBalance() {
  const cents = state.transactions.reduce((total, transaction) => {
    const amount = Math.round(Number(transaction.amount) * 100);
    if (!Number.isFinite(amount)) return total;
    return total + (transaction.type === 'income' ? amount : -amount);
  }, 0);
  return cents / 100;
}

function updateClock() {
  const now = new Date();
  setText('clock', now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  setText('time-stat', now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }));
  setText('date-stat', dateFormatter.format(now));
  setText('greeting-time', now.getHours() < 12 ? 'morning' : now.getHours() < 18 ? 'afternoon' : 'evening');
}

function renderTasks() {
  const list = $('task-list');
  if (!list) return;
  list.replaceChildren();
  setText('task-stat', String(state.tasks.filter((task) => !task.done).length));
  if (!state.tasks.length) {
  const empty = createRecordRow('No tasks yet. Add the next clear action.');
  empty.className = 'empty';
  list.append(empty);
    return;
  }
  state.tasks.slice().reverse().forEach((task) => {
    const li = document.createElement('li');
    li.className = task.done ? 'done' : '';
    const checkbox = document.createElement('input');
    checkbox.className = 'task-check';
    checkbox.type = 'checkbox';
    checkbox.checked = task.done;
    checkbox.dataset.task = task.id;
    const text = document.createElement('span');
    text.className = 'task-text';
    text.textContent = task.text;
    const remove = document.createElement('button');
    remove.className = 'ghost';
    remove.type = 'button';
    remove.dataset.deleteTask = task.id;
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Delete task ${task.text}`);
    li.append(checkbox, text, remove);
    list.append(li);
  });
}

function renderFinances() {
  const list = $('finance-list');
  if (list) {
    list.replaceChildren();
    if (!state.transactions.length) {
      const empty = createRecordRow('No transactions recorded.');
      empty.className = 'empty';
      list.append(empty);
    } else {
      state.transactions.slice(-5).reverse().forEach((transaction) => {
        const li = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = `${transaction.label} · ${transaction.type === 'income' ? '+' : '−'}${formatMoney(transaction.amount)}`;
        const remove = document.createElement('button');
        remove.className = 'ghost';
        remove.type = 'button';
        remove.dataset.deleteFinance = transaction.id;
        remove.textContent = '×';
        remove.setAttribute('aria-label', `Delete transaction ${transaction.label}`);
        li.append(label, remove);
        list.append(li);
      });
    }
  }
  const balance = getBalance();
  setText('balance-stat', formatMoney(balance));
  setText('finance-total', formatMoney(balance));
  const total = $('finance-total');
  if (total) total.style.color = balance < 0 ? '#e6bd70' : '#73dfb0';
}

function renderReminders() {
  const list = $('reminder-list');
  if (!list) return;
  list.replaceChildren();
  if (!state.reminders.length) {
    const empty = createRecordRow('No reminders set.');
    empty.className = 'empty';
    list.append(empty);
    return;
  }
  state.reminders.slice().sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).forEach((reminder) => {
    const li = document.createElement('li');
    const main = document.createElement('span');
    main.textContent = `${reminder.text} · ${reminderDateFormatter.format(new Date(reminder.at))}`;
    const remove = document.createElement('button');
    remove.className = 'ghost';
    remove.type = 'button';
    remove.dataset.deleteReminder = reminder.id;
    remove.textContent = '×';
    remove.setAttribute('aria-label', `Delete reminder ${reminder.text}`);
    li.append(main, remove);
    list.append(li);
  });
}

function render() {
  updateClock();
  setText('memory-stat', String(state.memories.length));
  renderTasks();
  renderFinances();
  renderReminders();
  renderMemories();
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = String(value);
}

function updateTokenUsage(usage) {
  const element = $('chat-usage');
  if (!element || !usage) return;
  const counts = [usage.promptTokens, usage.completionTokens, usage.totalTokens];
  if (!counts.every((count) => Number.isSafeInteger(count) && count >= 0)) return;
  sessionTokenUsage += usage.totalTokens;
  element.hidden = false;
  element.textContent = `This reply: ${usage.promptTokens} input + ${usage.completionTokens} output tokens · This page: ${sessionTokenUsage} reported tokens (not your plan allowance)`;
}

function bind(id, eventName, handler) {
  const element = $(id);
  if (element) element.addEventListener(eventName, handler);
  return element;
}

function saveState(key) {
  const saved = storage.set(key, state[key]);
  if (!saved) {
    respond('I could not save that change on this device. Your browser may have disabled local storage or run out of space.');
  }
  return saved;
}

function safeExternalUrl(value) {
  try {
    const url = new URL(String(value));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

function historyFromSaved(messages) {
  return cleanConversationHistory(
    (Array.isArray(messages) ? messages : []).map((item) => ({
      role: item?.role,
      content: item?.content
    }))
  );
}

function localConversationMessages() {
  return cleanConversationHistory(storage.get('conversationHistory', [])).map((item) => ({
    role: item.role,
    content: item.content
  }));
}

function renderConversationLog(messages) {
  const log = $('conversation-log');
  if (!log) return;
  const items = Array.isArray(messages)
    ? messages.filter((item) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string' && item.content.trim())
    : [];
  log.replaceChildren();
  if (!items.length) {
    log.hidden = true;
    return;
  }
  log.hidden = false;
  for (const item of items) {
    const row = document.createElement('div');
    row.className = `conversation-turn conversation-turn-${item.role === 'user' ? 'user' : 'assistant'}`;
    const label = document.createElement('span');
    label.className = 'conversation-role';
    label.textContent = item.role === 'user' ? 'YOU' : 'J.A.R.V.I.S.';
    if (item.role === 'assistant') {
      const body = document.createElement('div');
      body.className = 'conversation-text conversation-md';
      renderMarkdown(body, item.content);
      row.append(label, body);
    } else {
      const body = document.createElement('p');
      body.className = 'conversation-text';
      body.textContent = item.content;
      row.append(label, body);
    }
    log.append(row);
  }
  log.scrollTop = log.scrollHeight;
}

function applySavedConversation(messages) {
  savedConversation = capSavedConversation(messages);
  conversationHistory = historyFromSaved(savedConversation);
  storage.set('conversationHistory', conversationHistory);
  renderConversationLog(savedConversation);
  const lastAssistant = [...savedConversation].reverse().find((item) => item.role === 'assistant' && item.content);
  if (lastAssistant) renderResponse(lastAssistant.content, lastAssistant.sources);
}

function applyLocalConversationFallback() {
  const localHistory = localConversationMessages();
  conversationHistory = cleanConversationHistory(localHistory);
  savedConversation = capSavedConversation(localHistory);
  renderConversationLog(savedConversation);
}

async function readHistoryResponse(response) {
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (response.status === 401) {
    loginPassword = '';
    if (chatAuthRequired === false) {
      chatAuthRequired = true;
      const loginForm = $('login-form');
      if (loginForm) loginForm.hidden = false;
    }
    setLoginStatus('Authentication failed. Enter the login password again.');
    $('login-password')?.focus();
  }
  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : `The history service returned error ${response.status}.`;
    throw new Error(message);
  }
  return data;
}

function isChatUnlocked() {
  return Boolean(loginPassword) || chatAuthRequired === false;
}

async function restoreSavedConversation() {
  if (!isChatUnlocked()) {
    applyLocalConversationFallback();
    return;
  }
  const localHistory = localConversationMessages();
  try {
    const current = await readHistoryResponse(await fetch('/api/history', { headers: chatAuthHeaders() }));
    let messages = Array.isArray(current.messages) ? current.messages : [];
    const historyImported = storage.get(HISTORY_IMPORTED_STORAGE_KEY, false) === true;
    if (shouldImportLocalHistory({ messages, localHistory, historyImported })) {
      const imported = await readHistoryResponse(await fetch('/api/history', {
        method: 'POST',
        headers: chatAuthHeaders(),
        body: JSON.stringify({ messages: localHistory })
      }));
      if (Array.isArray(imported.messages)) messages = imported.messages;
    }
    storage.set(HISTORY_IMPORTED_STORAGE_KEY, true);
    applySavedConversation(messages);
    setLoginStatus(messages.length
      ? 'Saved conversation history is loaded from the server.'
      : 'Chat is ready. Saved conversation history will appear here.');
  } catch (error) {
    applyLocalConversationFallback();
    setLoginStatus(error?.message || 'Chat unlocked, but saved history could not be loaded.');
  }
}

async function clearSavedConversation({ confirmMessage, successMessage, resetReadyState = false } = {}) {
  if (!window.confirm(confirmMessage || 'Clear the saved conversation history?')) return;
  try {
    await clearConversationAfterServerConfirm({
      loginPassword,
      chatUnlocked: isChatUnlocked(),
      deleteServerHistory: async () => {
        await readHistoryResponse(await fetch('/api/history', {
          method: 'DELETE',
          headers: chatAuthHeaders()
        }));
      },
      wipeLocal: () => {
        conversationHistory = [];
        savedConversation = [];
        storage.set('conversationHistory', []);
        renderConversationLog([]);
        lastChatPrompt = '';
        lastTurnFailed = false;
        if (resetReadyState) {
          lastReply = '';
          renderResponse('All systems are ready. What would you like me to do?');
        }
        syncResponseActions();
      }
    });
  } catch (error) {
    showToast(error?.message || 'I could not clear the saved conversation history.', 'error');
    return;
  }
  if (!isChatUnlocked()) {
    respond('Conversation context cleared from this device. Unlock chat to clear the server copy.', { speak: false, recordLastReply: false });
    return;
  }
  respond(successMessage || 'Saved conversation history cleared.', { speak: false, recordLastReply: false });
}

function memoryAuthHeaders() {
  return loginPassword
    ? { 'Content-Type': 'application/json', Authorization: `Bearer ${loginPassword}` }
    : { 'Content-Type': 'application/json' };
}

function setMemorySyncBadge(synced) {
  const label = synced === true ? 'SYNCED' : 'LOCAL';
  document.querySelectorAll('[data-memory-sync-badge], .memory-sync-badge').forEach((badge) => {
    badge.textContent = label;
  });
}

function applySavedMemories(memories) {
  state.memories = cleanMemories(memories);
  storage.set('memories', state.memories);
  setText('memory-stat', String(state.memories.length));
  renderMemories();
}

async function readMemoriesResponse(response) {
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  if (response.status === 401) {
    loginPassword = '';
    if (chatAuthRequired === false) {
      chatAuthRequired = true;
      const loginForm = $('login-form');
      if (loginForm) loginForm.hidden = false;
    }
    setLoginStatus('Authentication failed. Enter the login password again.');
    $('login-password')?.focus();
  }
  if (!response.ok) {
    const message = typeof data.error === 'string' ? data.error : `The memory service returned error ${response.status}.`;
    throw new Error(message);
  }
  return data;
}

async function restoreSavedMemories() {
  if (!isChatUnlocked()) {
    setMemorySyncBadge(false);
    return;
  }
  const localMemories = cleanMemories(storage.get('memories', []));
  try {
    const current = await readMemoriesResponse(await fetch('/api/memories', { headers: memoryAuthHeaders() }));
    let memories = Array.isArray(current.memories) ? current.memories : [];
    const memoriesImported = storage.get(MEMORIES_IMPORTED_STORAGE_KEY, false) === true;
    if (shouldImportLocalMemories({ memories, localMemories, memoriesImported })) {
      const imported = await readMemoriesResponse(await fetch('/api/memories', {
        method: 'POST',
        headers: memoryAuthHeaders(),
        body: JSON.stringify({ memories: localMemories, importLocal: true })
      }));
      if (Array.isArray(imported.memories)) memories = imported.memories;
    }
    storage.set(MEMORIES_IMPORTED_STORAGE_KEY, true);
    applySavedMemories(memories);
    setMemorySyncBadge(true);
  } catch (error) {
    applySavedMemories(localMemories);
    setMemorySyncBadge(false);
    console.warn('J.A.R.V.I.S. could not load saved memories from the server.', error);
  }
}

async function syncMemoryUpsert(memory) {
  if (!isChatUnlocked()) {
    setMemorySyncBadge(false);
    return false;
  }
  try {
    const saved = await readMemoriesResponse(await fetch('/api/memories', {
      method: 'POST',
      headers: memoryAuthHeaders(),
      body: JSON.stringify({ memory })
    }));
    if (Array.isArray(saved.memories)) applySavedMemories(saved.memories);
    setMemorySyncBadge(true);
    return true;
  } catch (error) {
    setMemorySyncBadge(false);
    showToast(error?.message || 'I could not sync that memory to the server.', 'error');
    return false;
  }
}

async function syncRestoredMemories(memories, { replace = false } = {}) {
  if (!Array.isArray(memories)) return true;
  if (!isChatUnlocked()) return true;
  const restored = cleanMemories(memories);
  if (!replace && restored.length === 0) return true;
  try {
    const saved = await readMemoriesResponse(await fetch('/api/memories', {
      method: 'POST',
      headers: memoryAuthHeaders(),
      body: JSON.stringify(replace ? { memories: restored, replace: true } : { memories: restored })
    }));
    if (Array.isArray(saved.memories)) applySavedMemories(saved.memories);
    else if (!replace) applySavedMemories(mergeMemoriesByIdOrText(state.memories, restored));
    storage.set(MEMORIES_IMPORTED_STORAGE_KEY, true);
    setMemorySyncBadge(true);
    return true;
  } catch (error) {
    storage.set(MEMORIES_IMPORTED_STORAGE_KEY, false);
    setMemorySyncBadge(false);
    showToast(error?.message || 'I could not sync restored memories to the server.', 'error');
    return false;
  }
}

async function syncMemoryDelete(id) {
  await clearMemoriesAfterServerConfirm({
    loginPassword,
    chatUnlocked: isChatUnlocked(),
    deleteServerMemories: async () => {
      await readMemoriesResponse(await fetch(`/api/memories?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: memoryAuthHeaders()
      }));
    },
    wipeLocal: () => {
      state.memories = state.memories.filter((item) => item.id !== id);
      storage.set('memories', state.memories);
    }
  });
}

async function handleMemoryAction(event) {
  const button = event.target.closest?.('button[data-memory-action]');
  if (!button) return;
  const memory = state.memories.find((item) => item.id === button.dataset.memoryId);
  if (!memory) return;
  const previous = state.memories;
  if (button.dataset.memoryAction === 'pin') {
    state.memories = state.memories.map((item) => item.id === memory.id ? { ...item, pinned: !item.pinned } : item);
    if (!saveState('memories')) { state.memories = previous; renderMemories(); return; }
    setText('memory-stat', String(state.memories.length));
    renderMemories();
    const updated = state.memories.find((item) => item.id === memory.id);
    if (updated) void syncMemoryUpsert(updated);
    return;
  }
  if (button.dataset.memoryAction === 'edit') {
    const updated = window.prompt('Edit this saved memory:', memory.text);
    if (updated === null) return;
    const text = asText(updated, 300);
    if (!text) {
      respond('A memory cannot be empty, Sir.');
      return;
    }
    const canonical = canonicalMemoryText(text);
    if (state.memories.some((item) => item.id !== memory.id && canonicalMemoryText(item.text) === canonical)) {
      respond('That memory is already saved, Sir.');
      return;
    }
    state.memories = state.memories.map((item) => item.id === memory.id
      ? { ...item, text, category: inferMemoryCategory(text), createdAt: Date.now() }
      : item);
    if (!saveState('memories')) { state.memories = previous; renderMemories(); return; }
    setText('memory-stat', String(state.memories.length));
    renderMemories();
    const next = state.memories.find((item) => item.id === memory.id);
    if (next) void syncMemoryUpsert(next);
    return;
  }
  if (button.dataset.memoryAction === 'remove') {
    try {
      await syncMemoryDelete(memory.id);
    } catch (error) {
      state.memories = previous;
      showToast(error?.message || 'I could not delete that memory from the server.', 'error');
      return;
    }
    setText('memory-stat', String(state.memories.length));
    renderMemories();
  }
}

async function clearAllLocalData() {
  if (!window.confirm('Clear all J.A.R.V.I.S. data stored in this browser? Synced cross-device memories will also be cleared. This cannot be undone. Export a backup first if you need one.')) return;
  try {
    await clearMemoriesAfterServerConfirm({
      loginPassword,
      chatUnlocked: isChatUnlocked(),
      deleteServerMemories: async () => {
        await readMemoriesResponse(await fetch('/api/memories?all=1', {
          method: 'DELETE',
          headers: memoryAuthHeaders()
        }));
      },
      wipeLocal: () => {}
    });
  } catch (error) {
    showToast(error?.message || 'I could not clear saved memories from the server.', 'error');
    return;
  }
  clearJarvisStorage(localStorage);
  showToast('Local J.A.R.V.I.S. data cleared. Reloading…'); window.setTimeout(() => window.location.reload(), 700);
}

function renderResponse(message, sources = []) {
  const element = $('response');
  if (!element) return;
  cancelStreamingRender();
  delete element.dataset.streaming;
  renderMarkdown(element, String(message ?? ''));

  const validSources = Array.isArray(sources)
    ? sources.map((source) => ({ title: asText(source?.title, 180), url: safeExternalUrl(source?.url) }))
        .filter((source) => source.url).slice(0, 6)
    : [];
  if (validSources.length) {
    const block = document.createElement('div');
    block.className = 'response-sources';
    const label = document.createElement('span');
    label.className = 'response-sources-label';
    label.textContent = 'Sources';
    block.append(label);
    validSources.forEach((source) => {
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.title || new URL(source.url).hostname;
      block.append(link);
    });
    element.append(block);
  }
  syncResponseActions();
}

function currentCopyableReply() {
  return String(lastReply || '').trim();
}

function syncResponseActions() {
  const copy = $('response-copy');
  const retry = $('response-retry');
  const strip = $('response-actions');
  const busy = chatPending || chatStreamActive;
  const canCopy = Boolean(currentCopyableReply()) && !busy;
  const canRetry = lastTurnFailed && Boolean(lastChatPrompt) && !busy;
  if (copy) {
    copy.hidden = !canCopy;
    copy.disabled = !canCopy;
    if (copy.textContent !== 'Copied' && copy.textContent !== 'Copy failed') copy.textContent = 'Copy';
  }
  if (retry) {
    retry.hidden = !canRetry;
    retry.disabled = !canRetry;
  }
  if (strip) strip.hidden = !(canCopy || canRetry);
}

function speechSynthesisAvailable() {
  return 'speechSynthesis' in window && typeof window.SpeechSynthesisUtterance === 'function';
}

function cloudAudioSupported() {
  return Boolean(window.AudioContext || window.webkitAudioContext);
}

function speechPlaybackAvailable() {
  return speechSynthesisAvailable() || cloudAudioSupported();
}

let cloudAudioContext = null;
let cloudAudioSource = null;
let cloudVoiceOff = false;
let cloudVoiceHudActive = false;
let cloudVoiceCooldownUntil = 0;
let cloudTtsAbort = null;
let cloudPrefetch = null;
let cloudAudioFrame = 0;
const CLOUD_VOICE_READOUT = 'NEURAL2-B (CLOUD)';
const CLOUD_RATE_LIMIT_BACKOFF_MS = 5_000;
const CLOUD_AUDIO_RESUME_TIMEOUT_MS = 700;

function stopCloudAudioAnalyser() {
  if (cloudAudioFrame) {
    window.cancelAnimationFrame(cloudAudioFrame);
    cloudAudioFrame = 0;
  }
}

function ensureCloudAudioContext() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return null;
  cloudAudioContext ||= new AudioContextClass();
  return cloudAudioContext;
}

function cloudVoiceUsesBrowserSelection() {
  const selectedName = String(voiceName || '').trim();
  if (!selectedName) return false;
  const selected = (Array.isArray(cachedSpeechVoices) ? cachedSpeechVoices : [])
    .find((voice) => voice?.name === selectedName);
  return Boolean(selected && voiceMatchesLanguage(selected, voiceLanguage));
}

async function resumeCloudAudioContext() {
  const context = ensureCloudAudioContext();
  if (!context) return false;
  if (context.state !== 'running') {
    let resumeTimer = null;
    try {
      const timedOut = await Promise.race([
        Promise.resolve(context.resume()).then(() => false, () => false),
        new Promise((resolve) => {
          resumeTimer = window.setTimeout(() => resolve(true), CLOUD_AUDIO_RESUME_TIMEOUT_MS);
        })
      ]);
      if (timedOut) return false;
    } catch {
      return false;
    } finally {
      if (resumeTimer !== null) window.clearTimeout(resumeTimer);
    }
  }
  return context.state === 'running';
}

function abortCloudPrefetch(generation) {
  if (!cloudPrefetch) return;
  if (generation !== undefined && cloudPrefetch.generation !== generation) return;
  try {
    cloudPrefetch.controller.abort();
  } catch {
    // Aborting an already-settled prefetch must never throw into barge-in.
  }
  cloudPrefetch = null;
}

function linkCloudPrefetchAbort(controller, generation) {
  if (!controller || typeof controller.signal?.addEventListener !== 'function') return;
  controller.signal.addEventListener('abort', () => {
    abortCloudPrefetch(generation);
  }, { once: true });
}

function cloudVoiceCooldownActive() {
  return Date.now() < cloudVoiceCooldownUntil;
}

function applyCloudRateLimitCooldown(response) {
  const retryAfter = Number(response?.headers?.get?.('Retry-After'));
  const waitMs = Number.isFinite(retryAfter) && retryAfter > 0
    ? retryAfter * 1_000
    : CLOUD_RATE_LIMIT_BACKOFF_MS;
  cloudVoiceCooldownUntil = Date.now() + Math.min(waitMs, 60_000);
}

function handleCloudTtsFailure(response) {
  if (response.status === 429) {
    if (response.headers.get('X-TTS-Reason') === 'quota') cloudVoiceOff = true;
    else applyCloudRateLimitCooldown(response);
  }
}

function startCloudAudioAnalyser(analyser, generation) {
  stopCloudAudioAnalyser();
  if (!analyser || !audioReactiveMotionAllowed()) return;
  const samples = new Uint8Array(analyser.fftSize || 256);
  const tick = () => {
    if (generation !== speechGeneration) return;
    try {
      analyser.getByteTimeDomainData(samples);
      setAudioLevel(normalizeRmsAmplitude(computeRmsAmplitude(samples)));
    } catch {
      // Live analyser reads must never interrupt spoken playback.
    }
    cloudAudioFrame = window.requestAnimationFrame(tick);
  };
  cloudAudioFrame = window.requestAnimationFrame(tick);
}

function stopCloudPlayback() {
  abortCloudPrefetch();
  if (cloudTtsAbort) {
    try {
      cloudTtsAbort.abort();
    } catch {
      // Aborting an already-settled fetch must never throw into barge-in.
    }
    cloudTtsAbort = null;
  }
  try {
    cloudAudioSource?.stop();
  } catch {
    // Stopping an already-ended AudioBufferSourceNode can throw.
  }
  cloudAudioSource = null;
  stopCloudAudioAnalyser();
}

function cloudTtsHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (loginPassword) headers.Authorization = `Bearer ${loginPassword}`;
  return headers;
}

async function fetchCloudTtsAudio(chunk, controller) {
  const response = await fetch('/api/tts', {
    method: 'POST',
    headers: cloudTtsHeaders(),
    body: JSON.stringify({ text: chunk, rate: speechRate, pitch: speechPitch }),
    signal: controller.signal
  });
  if (!response.ok) {
    handleCloudTtsFailure(response);
    return null;
  }
  return response.arrayBuffer();
}

function canPrefetchCloudChunk() {
  return !cloudVoiceOff
    && !cloudVoiceCooldownActive()
    && !cloudVoiceUsesBrowserSelection()
    && cloudAudioContext?.state === 'running'
    && String(voiceLanguage || 'en').startsWith('en');
}

function prefetchCloudChunk(chunk, generation) {
  const next = String(chunk || '').trim();
  if (!next || cloudPrefetch || generation !== speechGeneration || !canPrefetchCloudChunk()) return;
  const controller = new AbortController();
  const promise = fetchCloudTtsAudio(next, controller).catch((error) => {
    if (error?.name === 'AbortError') return null;
    console.warn('Cloud voice prefetch unavailable.', error);
    return null;
  });
  cloudPrefetch = { chunk: next, generation, controller, promise };
}

async function takePrefetchedCloudAudio(chunk, generation) {
  if (!cloudPrefetch) return undefined;
  if (cloudPrefetch.generation !== generation) {
    // A stale playback turn must not abort the next reply's prefetch.
    return undefined;
  }
  if (cloudPrefetch.chunk !== chunk) {
    abortCloudPrefetch(generation);
    return undefined;
  }
  const pending = cloudPrefetch;
  cloudPrefetch = null;
  try {
    return await pending.promise;
  } catch (error) {
    if (error?.name === 'AbortError' || generation !== speechGeneration) throw error;
    return undefined;
  }
}

// Returns null when the browser voice should be used instead.
async function playCloudChunk(chunk, generation, nextChunk = '') {
  if (cloudVoiceOff || cloudVoiceCooldownActive() || cloudVoiceUsesBrowserSelection() || !String(voiceLanguage || 'en').startsWith('en')) return null;
  if (!(await resumeCloudAudioContext())) return null;
  if (generation !== speechGeneration) return { played: false, error: 'canceled' };
  const controller = new AbortController();
  cloudTtsAbort = controller;
  linkCloudPrefetchAbort(controller, generation);
  try {
    let encoded = await takePrefetchedCloudAudio(chunk, generation);
    if (encoded === undefined) encoded = await fetchCloudTtsAudio(chunk, controller);
    if (!encoded) return null;
    const buffer = await cloudAudioContext.decodeAudioData(encoded);
    if (generation !== speechGeneration) return { played: false, error: 'canceled' };
    if (cloudAudioContext.state !== 'running') {
      if (!(await resumeCloudAudioContext()) || generation !== speechGeneration) {
        return generation === speechGeneration ? null : { played: false, error: 'canceled' };
      }
    }
    return await new Promise((resolve) => {
      const source = cloudAudioContext.createBufferSource();
      source.buffer = buffer;
      let analyser = null;
      let settled = false;
      let watchdog = null;
      const context = cloudAudioContext;
      try {
        analyser = context.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        analyser.connect(context.destination);
      } catch {
        analyser = null;
        source.connect(context.destination);
      }
      const unbindContextWatch = () => {
        if (context && typeof context.removeEventListener === 'function') {
          try { context.removeEventListener('statechange', onCloudAudioStateChange); } catch { /* ignore */ }
        }
      };
      const finish = (played, error = '') => {
        if (settled) return;
        settled = true;
        if (watchdog !== null) window.clearTimeout(watchdog);
        watchdog = null;
        unbindContextWatch();
        stopCloudAudioAnalyser();
        try {
          source.disconnect();
        } catch {
          // Disconnecting an already-finished source must never interrupt cleanup.
        }
        try {
          analyser?.disconnect();
        } catch {
          // Disconnecting an already-finished analyser must never interrupt cleanup.
        }
        resetSpeechBoundaryPulse();
        if (cloudAudioSource === source) cloudAudioSource = null;
        resolve({ played, error });
      };
      const stopCloudSource = () => {
        try {
          source.stop();
        } catch {
          // Stopping an already-ended AudioBufferSourceNode can throw.
        }
      };
      const onCloudAudioStateChange = () => {
        if (settled) return;
        if (generation !== speechGeneration) {
          stopCloudSource();
          finish(false, 'canceled');
          return;
        }
        const state = context?.state;
        if (state === 'running') return;
        if (state === 'closed') {
          stopCloudSource();
          finish(true);
          return;
        }
        if (state === 'interrupted' || state === 'suspended') {
          void resumeCloudAudioContext().then((ok) => {
            if (settled) return;
            if (generation !== speechGeneration) {
              stopCloudSource();
              finish(false, 'canceled');
              return;
            }
            if (!ok || context.state !== 'running') {
              stopCloudSource();
              finish(true);
            }
          });
        }
      };
      source.onended = () => finish(generation === speechGeneration, generation === speechGeneration ? '' : 'canceled');
      cloudAudioSource = source;
      cloudVoiceHudActive = true;
      updateVoiceReadout();
      setAssistantMode('speaking');
      scheduleSpeechInterruptionListener();
      startCloudAudioAnalyser(analyser, generation);
      if (context && typeof context.addEventListener === 'function') {
        context.addEventListener('statechange', onCloudAudioStateChange);
      }
      source.start();
      prefetchCloudChunk(nextChunk, generation);
      watchdog = window.setTimeout(() => {
        if (settled) return;
        stopCloudSource();
        finish(generation === speechGeneration, generation === speechGeneration ? '' : 'canceled');
      }, speechChunkWatchdogMs(chunk, speechRate));
    });
  } catch (error) {
    if (error?.name === 'AbortError' || generation !== speechGeneration) {
      abortCloudPrefetch(generation);
      return { played: false, error: 'canceled' };
    }
    console.warn('Cloud voice unavailable.', error);
    return null;
  } finally {
    if (cloudTtsAbort === controller) cloudTtsAbort = null;
  }
}

function unlockSpeechAudio() {
  try {
    ensureCloudAudioContext();
    if (cloudAudioContext) void cloudAudioContext.resume().catch(() => {});
    if (!speechSynthesisAvailable()) return Promise.resolve(Boolean(cloudAudioContext));
    // A silent utterance during a real tap preserves iOS Safari's user activation.
    const primer = new SpeechSynthesisUtterance(' ');
    primer.volume = 0;
    primer.rate = 2;
    window.speechSynthesis.speak(primer);
    window.speechSynthesis.cancel();
    return Promise.resolve(true);
  } catch (error) {
    console.warn('Speech synthesis could not be unlocked.', error);
    return Promise.resolve(false);
  }
}

function refreshSpeechVoices() {
  if (!speechSynthesisAvailable()) {
    cachedSpeechVoices = [];
    return cachedSpeechVoices;
  }
  cachedSpeechVoices = window.speechSynthesis.getVoices() || [];
  populateVoiceSelect();
  updateVoiceReadout();
  return cachedSpeechVoices;
}

function bindSpeechVoicesListener() {
  if (!speechSynthesisAvailable() || speechVoicesListenerBound) return;
  speechVoicesListenerBound = true;
  window.speechSynthesis.addEventListener('voiceschanged', () => {
    refreshSpeechVoices();
  });
}

function loadSpeechVoices() {
  if (!speechSynthesisAvailable()) return Promise.resolve([]);
  bindSpeechVoicesListener();
  refreshSpeechVoices();
  if (cachedSpeechVoices.length) return Promise.resolve(cachedSpeechVoices);
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      if (typeof window.speechSynthesis.removeEventListener === 'function') {
        window.speechSynthesis.removeEventListener('voiceschanged', finish);
      }
      window.clearTimeout(timer);
      refreshSpeechVoices();
      resolve(cachedSpeechVoices);
    };
    window.speechSynthesis.addEventListener('voiceschanged', finish);
    timer = window.setTimeout(finish, 1_500);
  });
}

function resolveSpeechVoice(voices) {
  const list = Array.isArray(voices) ? voices : [];
  if (voiceName) {
    const selected = list.find((voice) => voice?.name === voiceName);
    if (selected && voiceMatchesLanguage(selected, voiceLanguage)) {
      return selected;
    }
  }
  return pickPreferredVoice(list, voiceLanguage);
}

function speechSynthesisBusy() {
  return Boolean(window.speechSynthesis?.speaking || window.speechSynthesis?.pending);
}

function speakUtterance(utterance) {
  if (speechSynthesisBusy()) window.speechSynthesis.cancel();
  if (window.speechSynthesis.paused) window.speechSynthesis.resume();
  window.speechSynthesis.speak(utterance);
}

function waitForSpeechPause(delay, generation) {
  return new Promise((resolve) => {
    window.setTimeout(() => resolve(generation === speechGeneration), delay);
  });
}

function chatAuthHeaders() {
  return loginPassword
    ? { 'Content-Type': 'application/json', Accept: 'text/event-stream', Authorization: `Bearer ${loginPassword}` }
    : { 'Content-Type': 'application/json', Accept: 'text/event-stream' };
}

function responseMediaType(response) {
  return String(response?.headers?.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
}

function parseSseBlock(block) {
  const lines = String(block || '').split(/\r?\n/);
  let event = 'message';
  const dataLines = [];
  for (const line of lines) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
  }
  if (!dataLines.length) return null;
  try {
    return { event, data: JSON.parse(dataLines.join('\n')) };
  } catch {
    return { event, data: { token: dataLines.join('\n') } };
  }
}

async function readChatSse(response, onDelta) {
  if (!response.body) throw new Error('The chat service returned an unreadable response.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let donePayload = null;

  const consume = (flush = false) => {
    if (flush && buffer.trim() && !/\r?\n\r?\n$/.test(buffer)) buffer += '\n\n';
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = flush ? '' : (blocks.pop() || '');
    for (const block of blocks) {
      const parsed = parseSseBlock(block);
      if (!parsed) continue;
      if (parsed.event === 'delta' && typeof parsed.data?.token === 'string') onDelta(parsed.data.token);
      else if (parsed.event === 'done') donePayload = parsed.data;
      else if (parsed.event === 'error') {
        throw new Error(typeof parsed.data?.reply === 'string' ? parsed.data.reply : 'The chat service could not complete the request.');
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      consume(true);
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    consume(false);
  }
  return donePayload;
}

function setStreamingCursor(active) {
  const element = $('response');
  if (!element) return;
  if (active) element.dataset.streaming = 'true';
  else delete element.dataset.streaming;
}

let streamingRenderFrame = 0;
let streamingRenderText = '';

function cancelStreamingRender() {
  if (!streamingRenderFrame) return;
  if (typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(streamingRenderFrame);
  } else {
    window.clearTimeout(streamingRenderFrame);
  }
  streamingRenderFrame = 0;
}

function scheduleStreamingRender(message) {
  streamingRenderText = String(message ?? '');
  if (streamingRenderFrame) return;
  const schedule = typeof window.requestAnimationFrame === 'function'
    ? window.requestAnimationFrame.bind(window)
    : (callback) => window.setTimeout(callback, 16);
  streamingRenderFrame = schedule(() => {
    streamingRenderFrame = 0;
    renderStreamingResponse(streamingRenderText);
  });
}

function renderStreamingResponse(message) {
  const element = $('response');
  if (!element) return;
  element.dataset.streaming = 'true';
  renderMarkdown(element, String(message ?? ''));
}

function notifyStreamingSpeechWaiters() {
  const waiters = streamingSpeechWaiters;
  streamingSpeechWaiters = [];
  waiters.forEach((resolve) => resolve());
}

function waitForStreamingSpeechIdle() {
  if (!streamingSpeechPump && speechSentenceQueue.size === 0) return Promise.resolve();
  return new Promise((resolve) => streamingSpeechWaiters.push(resolve));
}

function abortActiveChat(reason = 'barge-in') {
  chatAbortReason = reason;
  cancelStreamingRender();
  if (chatAbortController) {
    try { chatAbortController.abort(); } catch (error) {
      console.warn('J.A.R.V.I.S. could not abort the active chat stream.', error);
    }
  }
}

function spokenEchoSource() {
  return streamedReplyText || lastReply || '';
}

async function syncChatAccessFromHealth() {
  try {
    const response = await fetch('/api/health');
    if (response.ok) {
      const data = await response.json();
      chatAuthRequired = data?.authRequired === true;
    } else {
      chatAuthRequired = false;
    }
  } catch {
    chatAuthRequired = false;
  }
  const loginForm = $('login-form');
  if (chatAuthRequired) {
    if (loginForm) loginForm.hidden = false;
    setLoginStatus('Chat uses the existing J.A.R.V.I.S. login password. It stays in this tab only. Saved conversation history loads after you unlock chat.');
    return;
  }
  if (loginForm) loginForm.hidden = true;
  setLoginStatus('Chat is ready. Loading saved conversation history…');
  await Promise.all([restoreSavedConversation(), restoreSavedMemories()]);
}

function setLoginStatus(message) {
  setText('login-status', message);
}

function respond(message, options = {}) {
  const text = String(message ?? '').trim();
  if (!text) return Promise.resolve(false);

  if (options.recordLastReply !== false) lastReply = text;
  streamedReplyText = '';
  renderResponse(text, options.sources);
  syncResponseActions();
  if (speakReplies && options.speak !== false) return speak(text);
  if (!options.preserveMode) {
    setAssistantMode('responding');
    returnToIdle(1_100);
  }
  return Promise.resolve(false);
}

function speechText(message) {
  return cleanSpeechText(message);
}

function stopSpeechInterruptionListener() {
  if (interruptionStartTimer !== null) window.clearTimeout(interruptionStartTimer);
  interruptionStartTimer = null;
  const activeRecognition = interruptionRecognition;
  interruptionRecognition = null;
  if (activeRecognition) {
    try { activeRecognition.stop(); } catch (error) { console.warn('Speech interruption listener could not stop.', error); }
  }
}

function scheduleSpeechInterruptionListener(delay = 250) {
  if (interruptionStartTimer !== null) return;
  interruptionStartTimer = window.setTimeout(() => {
    interruptionStartTimer = null;
    startSpeechInterruptionListener();
  }, delay);
}

function startSpeechInterruptionListener() {
  if ((!speechOutputActive && !chatStreamActive) || !voiceSessionActive || recognition || interruptionRecognition) return;
  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionAPI) {
    setText('voice-transcript', 'VOICE INTERRUPT UNAVAILABLE · TAP STOP');
    return;
  }

  try {
    const activeRecognition = new SpeechRecognitionAPI();
    interruptionRecognition = activeRecognition;
    activeRecognition.lang = voiceLanguage;
    activeRecognition.continuous = false;
    activeRecognition.interimResults = true;
    activeRecognition.maxAlternatives = 1;
    activeRecognition.onresult = (event) => {
      if (interruptionRecognition !== activeRecognition || (!speechOutputActive && !chatStreamActive)) return;
      const transcript = getSpeechTranscript(event.results);
      if (!transcript) return;
      if (isStopSpeechCommand(transcript)) {
        setText('voice-transcript', 'VOICE COMMAND · STOPPING SPEECH');
        bargeInVoiceSession({ listen: true });
        return;
      }
      if (looksLikeSpeechEcho(transcript, spokenEchoSource())) return;
      const isFinal = speechResultsAreFinal(event.results);
      if (!isFinal) {
        if (!shouldAcceptInterimBargeIn(transcript)) return;
        setText('voice-transcript', `LIVE TRANSCRIPT · ${transcript}`);
        bargeInVoiceSession({ listen: true });
        return;
      }
      setText('voice-transcript', `LIVE TRANSCRIPT · ${transcript}`);
      bargeInVoiceSession({ listen: true, prompt: transcript });
    };
    activeRecognition.onerror = (event) => {
      if (interruptionRecognition !== activeRecognition) return;
      if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(event.error)) {
        setText('voice-transcript', 'VOICE INTERRUPT UNAVAILABLE · TAP STOP');
        interruptionRecognition = null;
      }
    };
    activeRecognition.onend = () => {
      if (interruptionRecognition !== activeRecognition) return;
      interruptionRecognition = null;
      if ((!speechOutputActive && !chatStreamActive) || !voiceSessionActive) return;
      scheduleSpeechInterruptionListener();
    };
    activeRecognition.start();
  } catch (error) {
    interruptionRecognition = null;
    console.warn('J.A.R.V.I.S. could not listen for speech interruptions.', error);
    setText('voice-transcript', 'VOICE INTERRUPT UNAVAILABLE · TAP STOP');
  }
}

function cancelSpeechPlayback() {
  speechGeneration += 1;
  speechActivityGeneration += 1;
  speechOutputActive = false;
  streamingSpeechStarted = false;
  streamedReplyText = '';
  streamingSpeechPump = false;
  speechSentenceQueue.cancel();
  streamingSentenceExtractor.reset();
  notifyStreamingSpeechWaiters();
  stopSpeechInterruptionListener();
  resetSpeechBoundaryPulse();
  stopCloudPlayback();
  activeSpeechUtterance = null;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  updateVoiceButton();
}

function bargeInVoiceSession({ listen = true, prompt = '' } = {}) {
  abortActiveChat('barge-in');
  chatStreamActive = false;
  cancelSpeechPlayback();
  void stopListeningAudioMonitor();
  setStreamingCursor(false);
  setChatBusy(false);
  if (!voiceSessionActive) {
    setAssistantMode('responding', 'VOICE OUTPUT STOPPED');
    returnToIdle(1_000);
    return;
  }
  setAssistantMode('listening', 'VOICE OUTPUT STOPPED · LISTENING');
  const nextPrompt = asText(prompt, 4_000);
  if (nextPrompt && !isStopSpeechCommand(nextPrompt)) {
    void talk(nextPrompt).finally(() => scheduleVoiceRestart(450));
    return;
  }
  if (listen) startVoiceRecognition();
}

async function speak(message, options = {}) {
  const spoken = speechText(message);
  if (!spoken || (!speakReplies && options.force !== true)) return false;

  cancelSpeechPlayback();
  const activityGeneration = ++speechActivityGeneration;
  speechOutputActive = true;
  updateVoiceButton();
  try {
    return await playSpeech(spoken);
  } finally {
    if (activityGeneration === speechActivityGeneration) {
      stopSpeechInterruptionListener();
      speechOutputActive = false;
      updateVoiceButton();
    }
  }
}

function coalesceQueuedSpeechUnit(first) {
  let combined = String(first ?? '').replace(/\s+/g, ' ').trim();
  while (speechSentenceQueue.size) {
    const next = speechSentenceQueue.snapshot()[0];
    const candidate = `${combined} ${next}`.replace(/\s+/g, ' ').trim();
    if (candidate.length > SPEECH_CHUNK_MAX) break;
    speechSentenceQueue.dequeue();
    combined = candidate;
  }
  return combined;
}

function peekCoalescedQueuedSpeech() {
  return coalesceSpeechSegments(speechSentenceQueue.snapshot())[0] || '';
}

function nextQueuedCloudChunk(chunks, index) {
  if (index < chunks.length - 1) return chunks[index + 1];
  const queued = peekCoalescedQueuedSpeech();
  if (!queued) return '';
  return chunkSpeechText(queued)[0] || '';
}

async function playSpeechChunk(chunk, generation, voice, nextChunk = '') {
  const cloud = await playCloudChunk(chunk, generation, nextChunk);
  if (cloud) return cloud;
  if (generation !== speechGeneration) return { played: false, error: 'canceled' };
  if (!speechSynthesisAvailable()) return { played: false, error: 'unavailable' };
  let resolvedVoice = voice;
  if (!resolvedVoice) {
    const voices = await loadSpeechVoices();
    if (generation !== speechGeneration) return { played: false, error: 'canceled' };
    resolvedVoice = resolveSpeechVoice(voices);
  }
  cloudVoiceHudActive = false;
  updateVoiceReadout(resolvedVoice);
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(chunk);
    activeSpeechUtterance = utterance;
    if (resolvedVoice) utterance.voice = resolvedVoice;
    utterance.lang = voiceLanguage || resolvedVoice?.lang || 'en-GB';
    utterance.rate = speechRate;
    utterance.pitch = speechPitch;
    attachSpeechBoundaryPulse(utterance, generation);

    let settled = false;
    let watchdog = null;
    const finish = (played, error = '') => {
      if (settled) return;
      settled = true;
      if (activeSpeechUtterance === utterance) activeSpeechUtterance = null;
      if (watchdog !== null) window.clearTimeout(watchdog);
      resetSpeechBoundaryPulse();
      resolve({
        played: played && generation === speechGeneration,
        error: String(error || '')
      });
    };
    utterance.onstart = () => {
      if (generation !== speechGeneration) return;
      setAssistantMode('speaking');
      scheduleSpeechInterruptionListener();
    };
    utterance.onend = () => finish(true);
    utterance.onerror = (event) => finish(false, event?.error || 'error');
    watchdog = window.setTimeout(() => {
      if (generation === speechGeneration && speechSynthesisBusy()) {
        window.speechSynthesis.cancel();
      }
      finish(true);
    }, speechChunkWatchdogMs(chunk, speechRate));
    speakUtterance(utterance);
  });
}

async function playSpeech(spoken) {
  const generation = ++speechGeneration;
  if (!speechPlaybackAvailable()) {
    setAssistantMode('error', 'BROWSER VOICE UNAVAILABLE');
    showToast('Spoken replies are unavailable in this browser.', 'error');
    return false;
  }

  try {
    ensureCloudAudioContext();
    updateVoiceReadout();
    const chunks = chunkSpeechText(spoken);
    if (!chunks.length) return false;

    for (let index = 0; index < chunks.length; index += 1) {
      if (generation !== speechGeneration) return false;
      const outcome = await playSpeechChunk(chunks[index], generation, null, chunks[index + 1] || '');
      const played = Boolean(outcome?.played);
      if (!played) {
        if (generation === speechGeneration) {
          const speechError = String(outcome?.error || '');
          setAssistantMode('idle');
          if (speechError && speechError !== 'canceled' && speechError !== 'interrupted') {
            setAssistantMode('error', 'BROWSER VOICE PLAYBACK FAILED');
            showToast('Spoken replies could not be played in this browser.', 'error');
          }
        }
        return false;
      }
      if (index < chunks.length - 1) {
        const continued = await waitForSpeechPause(SPEECH_CHUNK_PAUSE_MS, generation);
        if (!continued) return false;
      }
    }

    if (generation !== speechGeneration) return false;
    setAssistantMode('idle');
    return true;
  } catch (error) {
    if (generation !== speechGeneration) return false;
    console.warn('J.A.R.V.I.S. browser speech failed.', error);
    setAssistantMode('error', 'BROWSER VOICE UNAVAILABLE');
    showToast('Spoken replies could not be played in this browser.', 'error');
    return false;
  }
}


function setChatBusy(busy) {
  chatPending = Boolean(busy);
  const form = $('chat-form');
  const input = $('message');
  const send = form?.querySelector('button[type="submit"]');
  const mic = $('mic-button');
  const interrupt = $('chat-interrupt');
  if (form) form.setAttribute('aria-busy', String(chatPending));
  if (input) input.disabled = false;
  if (send) {
    send.disabled = chatPending && !chatStreamActive;
    send.setAttribute('aria-label', chatPending
      ? (chatStreamActive ? 'Interrupt and send a new message' : 'J.A.R.V.I.S. is responding')
      : 'Send message');
  }
  if (interrupt) interrupt.hidden = !(chatPending || chatStreamActive || speechOutputActive);
  if (mic) {
    mic.disabled = chatPending && !voiceSessionActive && !speechOutputActive;
    mic.setAttribute('aria-busy', String(chatPending));
  }
  syncResponseActions();
}

async function pumpStreamingSpeech() {
  if (streamingSpeechPump) return;
  streamingSpeechPump = true;
  const generation = speechGeneration;
  let completed = false;
  let playedChunks = 0;
  try {
    if (!speechPlaybackAvailable()) {
      if (generation === speechGeneration) speechSentenceQueue.cancel();
      return;
    }
    ensureCloudAudioContext();
    updateVoiceReadout();

    while (speechSentenceQueue.size) {
      if (generation !== speechGeneration) return;
      let sentence = speechSentenceQueue.dequeue();
      if (playedChunks > 0) sentence = coalesceQueuedSpeechUnit(sentence);
      const chunks = chunkSpeechText(sentence);
      for (let index = 0; index < chunks.length; index += 1) {
        if (generation !== speechGeneration) return;
        const outcome = await playSpeechChunk(chunks[index], generation, null, nextQueuedCloudChunk(chunks, index));
        if (generation !== speechGeneration) return;
        if (!outcome?.played) {
          speechSentenceQueue.cancel();
          return;
        }
        playedChunks += 1;
        if (index < chunks.length - 1) {
          const continued = await waitForSpeechPause(SPEECH_CHUNK_PAUSE_MS, generation);
          if (!continued) {
            if (generation === speechGeneration) speechSentenceQueue.cancel();
            return;
          }
        }
      }
      if (speechSentenceQueue.size) {
        const continued = await waitForSpeechPause(SPEECH_CHUNK_PAUSE_MS, generation);
        if (!continued) {
          if (generation === speechGeneration) speechSentenceQueue.cancel();
          return;
        }
      }
    }
    completed = true;
  } catch (error) {
    if (generation === speechGeneration) {
      speechSentenceQueue.cancel();
      console.warn('J.A.R.V.I.S. streamed speech playback failed.', error);
    }
  } finally {
    if (generation !== speechGeneration) return;
    if (!completed) speechSentenceQueue.cancel();
    streamingSpeechPump = false;
    notifyStreamingSpeechWaiters();
    if (generation === speechGeneration && !chatStreamActive && speechSentenceQueue.size === 0) {
      speechOutputActive = false;
      stopSpeechInterruptionListener();
      updateVoiceButton();
      setChatBusy(chatPending);
      setAssistantMode('idle');
    }
  }
}

function enqueueStreamingSpeech(sentence) {
  if (!speakReplies) return;
  const spoken = speechText(sentence);
  if (!spoken) return;
  if (!streamingSpeechStarted) {
    streamingSpeechStarted = true;
    speechSentenceQueue.reset();
    speechOutputActive = true;
    updateVoiceButton();
    if (voiceSessionActive) scheduleSpeechInterruptionListener();
  }
  speechSentenceQueue.enqueue(spoken);
  if (cloudAudioSource && !cloudPrefetch && canPrefetchCloudChunk()) {
    const queued = peekCoalescedQueuedSpeech() || spoken;
    prefetchCloudChunk(chunkSpeechText(queued)[0], speechGeneration);
  }
  void pumpStreamingSpeech();
}

function streamingSpeechIsIdle() {
  return !streamingSpeechPump && speechSentenceQueue.size === 0;
}

function releaseIdleStreamingSpeech() {
  if (!streamingSpeechIsIdle()) return;
  if (!streamingSpeechStarted) {
    if (!speechOutputActive) stopSpeechInterruptionListener();
    return;
  }
  speechOutputActive = false;
  streamingSpeechStarted = false;
  stopSpeechInterruptionListener();
  updateVoiceButton();
  setAssistantMode('idle');
}

function consumeStreamingSpeech(buffer, flush = false) {
  const extracted = streamingSentenceExtractor.push(buffer, { flush });
  extracted.sentences.forEach((sentence) => enqueueStreamingSpeech(sentence));
  return extracted.remainder;
}

async function finishStreamingSpeech() {
  if (!streamingSpeechStarted) return false;
  await waitForStreamingSpeechIdle();
  return true;
}

async function talk(message) {
  const prompt = asText(message, 4_000);
  if (!prompt) return;
  const turn = ++chatTurnGeneration;
  if (chatPending || chatStreamActive || speechOutputActive || speechSentenceQueue.size) {
    abortActiveChat('barge-in');
    chatStreamActive = false;
    cancelSpeechPlayback();
    setChatBusy(false);
  }

  const memoryCommand = parseRememberCommand(prompt);
  if (memoryCommand?.matched) {
    if (!memoryCommand.content) {
      respond('Certainly, Sir. What would you like me to remember?');
      return;
    }
    const canonical = canonicalMemoryText(memoryCommand.content);
    if (state.memories.some((item) => canonicalMemoryText(item.text) === canonical)) {
      respond('That is already in your memory vault, Sir.');
      return;
    }
    if (state.memories.length >= MAX_MEMORIES) {
      respond('Your memory vault is full. Remove an older entry before saving another, Sir.');
      return;
    }
    const memory = {
      id: createId(),
      text: memoryCommand.content,
      category: inferMemoryCategory(memoryCommand.content),
      pinned: false,
      createdAt: Date.now()
    };
    const nextMemories = [...state.memories, memory];
    if (!storage.set('memories', nextMemories)) {
      respond('I could not save that memory in this browser. No save has been confirmed, Sir.');
      return;
    }
    state.memories = cleanMemories(nextMemories);
    setText('memory-stat', String(state.memories.length));
    renderMemories();
    const synced = await syncMemoryUpsert(memory);
    respond(synced
      ? 'Saved to your J.A.R.V.I.S. memory vault, Sir. It will stay in sync across your devices.'
      : 'Saved to your J.A.R.V.I.S. memory vault on this browser, Sir. I could not reach the sync service, so this copy stays on this device for now.');
    return;
  }

  if (!isChatUnlocked()) {
    respond('Please enter the J.A.R.V.I.S. login password before chatting, Sir.', { speak: false });
    $('login-password')?.focus();
    return;
  }

  lastChatPrompt = prompt;
  lastTurnFailed = false;
  setChatBusy(true);
  const researchRequested = isResearchRequest(prompt);
  setAssistantMode(
    researchRequested ? 'researching' : 'thinking',
    researchRequested
      ? 'SEARCHING THE WEB · PARALLEL SEARCH'
      : 'ANALYSING YOUR REQUEST · PLEASE WAIT'
  );
  setText('response', researchRequested
    ? 'I’m searching the web now, Sir. I’ll ground the answer in current sources and provide links.'
    : 'One moment, Sir…');

  chatAbortReason = '';
  chatAbortController = new AbortController();
  const timeout = window.setTimeout(() => {
    chatAbortReason = 'timeout';
    chatAbortController?.abort();
  }, CHAT_TIMEOUT_MS);

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: chatAuthHeaders(),
      body: JSON.stringify({
        message: prompt,
        memories: selectRelevantMemories(state.memories, prompt, 10),
        history: conversationHistory.slice(-8),
        workspaceContext: buildWorkspaceContext(),
        stream: true
      }),
      signal: chatAbortController.signal
    });
    if (turn !== chatTurnGeneration) return;

    const mediaType = responseMediaType(response);
    let data = {};
    if (!response.ok || mediaType !== 'text/event-stream') {
      try {
        data = await response.json();
      } catch {
        throw new Error('The chat service returned an unreadable response.');
      }
      if (turn !== chatTurnGeneration) return;
    }

    if (response.status === 401) {
      loginPassword = '';
      if (chatAuthRequired === false) {
        chatAuthRequired = true;
        const loginForm = $('login-form');
        if (loginForm) loginForm.hidden = false;
      }
      setLoginStatus('Authentication failed. Enter the login password again.');
      $('login-password')?.focus();
    }
    if (!response.ok) {
      const serverMessage = typeof data.reply === 'string' ? data.reply : '';
      throw new Error(serverMessage || `The chat service returned error ${response.status}.`);
    }

    if (mediaType === 'text/event-stream') {
      chatStreamActive = true;
      streamedReplyText = '';
      speechSentenceQueue.reset();
      streamingSentenceExtractor.reset();
      streamingSpeechStarted = false;
      setChatBusy(true);
      if (voiceSessionActive) scheduleSpeechInterruptionListener();
      let sawFirstToken = false;
      const donePayload = await readChatSse(response, (token) => {
        if (turn !== chatTurnGeneration) return;
        if (!sawFirstToken) {
          sawFirstToken = true;
          const orb = $('assistant-orb');
          if (orb?.dataset.mode !== 'speaking') {
            setAssistantMode('responding', 'STREAMING RESPONSE');
          }
        }
        streamedReplyText += token;
        scheduleStreamingRender(streamedReplyText);
        consumeStreamingSpeech(token);
      });
      if (turn !== chatTurnGeneration) {
        cancelStreamingRender();
        return;
      }
      cancelStreamingRender();
      if (!donePayload) {
        const hadPartialReply = Boolean(String(streamedReplyText || '').trim());
        cancelSpeechPlayback();
        chatStreamActive = false;
        setStreamingCursor(false);
        lastTurnFailed = true;
        const failureReply = hadPartialReply
          ? 'The chat stream ended before the reply finished. Please try again.'
          : 'The chat stream ended before a reply arrived. Please try again.';
        if (voiceSessionActive) await respond(failureReply, { recordLastReply: false });
        else respond(failureReply, { recordLastReply: false });
        syncResponseActions();
        if (!speakReplies) {
          setAssistantMode('error');
          returnToIdle(3_500);
        }
        return;
      }
      consumeStreamingSpeech('', true);
      data = donePayload && typeof donePayload === 'object' ? donePayload : { reply: streamedReplyText };
    }

    if (turn !== chatTurnGeneration) return;
    const reply = typeof data.reply === 'string' ? data.reply.trim() : streamedReplyText.trim();
    const finalReply = reply || 'I received an empty response from the chat service. Please try again.';
    const replyOptions = reply
      ? { sources: data.sources }
      : { sources: data.sources, recordLastReply: false };
    updateTokenUsage(data.usage);
    if (reply) {
      conversationHistory = appendConversationTurn(conversationHistory, prompt, finalReply);
      storage.set('conversationHistory', conversationHistory);
      savedConversation = capSavedConversation([
        ...savedConversation,
        { role: 'user', content: prompt },
        { role: 'assistant', content: finalReply, sources: data.sources }
      ]);
      renderConversationLog(savedConversation);
    }
    if (mediaType === 'text/event-stream') {
      if (reply) lastReply = finalReply;
      streamedReplyText = '';
      setStreamingCursor(false);
      renderResponse(finalReply, data.sources);
      chatStreamActive = false;
      const alreadySpokeStream = streamingSpeechStarted;
      if (turn === chatTurnGeneration) releaseIdleStreamingSpeech();
      if (speakReplies && alreadySpokeStream) {
        if (voiceSessionActive) await finishStreamingSpeech();
        else void finishStreamingSpeech();
        if (turn !== chatTurnGeneration) return;
        if (turn === chatTurnGeneration) releaseIdleStreamingSpeech();
      } else if (!speakReplies) {
        setAssistantMode('responding');
        returnToIdle(1_100);
      } else if (voiceSessionActive) await respond(finalReply, replyOptions);
      else respond(finalReply, replyOptions);
    } else if (voiceSessionActive) await respond(finalReply, replyOptions);
    else respond(finalReply, replyOptions);
    lastTurnFailed = !reply;
    syncResponseActions();
  } catch (error) {
    if (turn !== chatTurnGeneration) return;
    cancelStreamingRender();
    chatStreamActive = false;
    setStreamingCursor(false);
    if (error?.name === 'AbortError') {
      if (chatAbortReason === 'barge-in') return;
      lastTurnFailed = true;
      if (voiceSessionActive) await respond('The request took too long and was stopped. Please try again.', { recordLastReply: false });
      else respond('The request took too long and was stopped. Please try again.', { recordLastReply: false });
    } else {
      console.error('J.A.R.V.I.S. chat request failed.', error);
      lastTurnFailed = true;
      const failureReply = `I’m afraid I could not reach the chat service. ${error?.message || 'Check your connection and try again.'}`;
      if (voiceSessionActive) await respond(failureReply, { recordLastReply: false });
      else respond(failureReply, { recordLastReply: false });
      if (!speakReplies) {
        setAssistantMode('error');
        returnToIdle(3_500);
      }
    }
    syncResponseActions();
  } finally {
    window.clearTimeout(timeout);
    if (turn === chatTurnGeneration) {
      cancelStreamingRender();
      chatAbortController = null;
      chatStreamActive = false;
      setStreamingCursor(false);
      setChatBusy(false);
      releaseIdleStreamingSpeech();
    }
  }
}

bind('login-form', 'submit', (event) => {
  event.preventDefault();
  void unlockSpeechAudio();
  const input = $('login-password');
  const password = typeof input?.value === 'string' ? input.value : '';
  if (!password) {
    setLoginStatus('Enter the existing J.A.R.V.I.S. login password.');
    return;
  }
  loginPassword = password;
  if (input) input.value = '';
  setLoginStatus('Chat unlocked. Loading saved conversation history…');
  void restoreSavedConversation();
  void restoreSavedMemories();
});

bind('chat-form', 'submit', (event) => {
  event.preventDefault();
  void unlockSpeechAudio();
  const input = $('message');
  const message = input?.value ?? '';
  if (!message.trim()) return;
  if (input) input.value = '';
  if (voiceSessionActive) {
    voiceUserTyping = false;
    clearVoiceTypingTimer();
    liveVoiceTranscript = '';
    const activeRecognition = recognition;
    recognition = null;
    if (activeRecognition) {
      try { activeRecognition.stop(); } catch (error) { console.warn('Voice stop for typed submit failed.', error); }
    }
  }
  void talk(message);
});

bind('chat-interrupt', 'click', () => {
  void unlockSpeechAudio();
  if (voiceSessionActive) {
    bargeInVoiceSession({ listen: true });
    return;
  }
  abortActiveChat('barge-in');
  chatTurnGeneration += 1;
  chatStreamActive = false;
  cancelSpeechPlayback();
  setStreamingCursor(false);
  setChatBusy(false);
  setAssistantMode('responding', 'RESPONSE STOPPED');
  returnToIdle(1_000);
});

function isCompactPhoneLayout() {
  return window.innerWidth <= 760;
}

function closeMobileDrawerIfOpen() {
  if (sidebar?.classList.contains('is-open')) setMobileNavigation(false, false);
}

function switchMobileView(targetId) {
  if (!isCompactPhoneLayout()) return;
  setMobileView(targetId);
  closeMobileDrawerIfOpen();
}

function revealChatComposer() {
  switchMobileView('command-centre');
}

function prefillChatInput(value) {
  revealChatComposer();
  const input = $('message');
  if (!input) return;
  input.value = String(value ?? '');
  const cursor = input.value.length;
  input.focus();
  if (typeof input.setSelectionRange === 'function') {
    try { input.setSelectionRange(cursor, cursor); } catch { /* Some mobile browsers reject selection on type=search-like fields. */ }
  }
}

function openCommandLibrary() {
  switchMobileView('command-library');
  $('command-library')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('command-search')?.focus({ preventScroll: true });
}

document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => {
    void unlockSpeechAudio();
    revealChatComposer();
    void talk(button.dataset.prompt ?? '');
  });
});

document.querySelectorAll('[data-prefill]').forEach((button) => {
  button.addEventListener('click', () => {
    void unlockSpeechAudio();
    prefillChatInput(button.dataset.prefill ?? 'Research ');
  });
});

function renderMemories() {
  const list = $('memory-list');
  if (!list) return;
  list.replaceChildren();
  const query = asText($('memory-search')?.value, 100).toLocaleLowerCase();
  const memories = state.memories
    .filter((memory) => !query || `${memory.text} ${memory.category}`.toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);
  setText('memory-count', `${state.memories.length} / ${MAX_MEMORIES} saved`);
  if (!state.memories.length) {
    list.append(createRecordRow('No saved memories yet. Say “Remember …” to save one.'));
    return;
  }
  if (!memories.length) {
    list.append(createRecordRow('No memories match your search.'));
    return;
  }
  memories.forEach((memory) => {
    const li = document.createElement('li');
    li.className = 'note-record';
    const content = document.createElement('div');
    content.className = 'record-main';
    const text = document.createElement('span');
    text.textContent = memory.text;
    const category = document.createElement('small');
    category.className = 'record-meta';
    category.textContent = `${memory.category}${memory.pinned ? ' · pinned for recall' : ''}`;
    content.append(text, category);
    const actions = document.createElement('div');
    actions.className = 'record-actions';
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.dataset.memoryAction = 'pin';
    pin.dataset.memoryId = memory.id;
    pin.textContent = memory.pinned ? 'Unpin' : 'Pin';
    pin.setAttribute('aria-label', `${memory.pinned ? 'Unpin' : 'Pin'} memory`);
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.dataset.memoryAction = 'edit';
    edit.dataset.memoryId = memory.id;
    edit.textContent = 'Edit';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.dataset.memoryAction = 'remove';
    remove.dataset.memoryId = memory.id;
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove memory: ${memory.text}`);
    actions.append(pin, edit, remove);
    li.append(content, actions);
    list.append(li);
  });
}

bind('memory-search', 'input', renderMemories);
bind('memory-form', 'submit', (event) => {
  event.preventDefault();
  const input = $('memory-input'); const value = asText(input?.value, 300);
  if (!value) return;
  if (state.memories.length >= MAX_MEMORIES) {
    respond(`Your memory list is full. Remove an older entry before adding another, Sir.`);
    return;
  }

  const canonical = canonicalMemoryText(value);
  if (state.memories.some((memory) => canonicalMemoryText(memory.text) === canonical)) {
    respond('That is already in your memory vault, Sir.');
    return;
  }
  const previous = state.memories;
  const memory = {
    id: createId(),
    text: value,
    category: MEMORY_CATEGORIES.includes($('memory-category')?.value)
      ? $('memory-category').value
      : inferMemoryCategory(value),
    pinned: false,
    createdAt: Date.now()
  };
  state.memories = [...previous, memory];
  if (!saveState('memories')) { state.memories = previous; renderMemories(); return; }
  if (input) input.value = '';
  setText('memory-stat', String(state.memories.length));
  renderMemories();
  void syncMemoryUpsert(memory);
});

bind('memory-list', 'click', (event) => {
  void handleMemoryAction(event);
});

bind('task-form', 'submit', (event) => {
  event.preventDefault();
  const input = $('task-input');
  const value = asText(input?.value, 160);
  if (!value) return;
  if (state.tasks.length >= MAX_TASKS) {
    respond('Your task list has reached its limit. Remove completed tasks first, Sir.');
    return;
  }

  state.tasks.push({ id: createId(), text: value, done: false });
  saveState('tasks');
  if (input) input.value = '';
  renderTasks();
});

bind('task-list', 'change', (event) => {
  const checkbox = event.target.closest?.('input[data-task]');
  if (!checkbox) return;
  const task = state.tasks.find((item) => item.id === checkbox.dataset.task);
  if (!task) return;

  task.done = checkbox.checked;
  saveState('tasks');
  renderTasks();
});

bind('task-list', 'click', (event) => {
  const button = event.target.closest?.('button[data-delete-task]');
  if (!button) return;

  state.tasks = state.tasks.filter((task) => task.id !== button.dataset.deleteTask);
  saveState('tasks');
  renderTasks();
});

bind('finance-form', 'submit', (event) => {
  event.preventDefault();
  const labelInput = $('finance-label');
  const amountInput = $('finance-amount');
  const label = asText(labelInput?.value, 80);
  const amount = Number(amountInput?.value);
  const type = $('finance-type')?.value === 'income' ? 'income' : 'expense';

  if (!label || !Number.isFinite(amount) || amount <= 0) {
    respond('Please enter a description and an amount greater than zero, Sir.');
    return;
  }
  if (state.transactions.length >= MAX_TRANSACTIONS) {
    respond('Your finance history has reached its limit. Remove older entries first, Sir.');
    return;
  }

  state.transactions.push({
    id: createId(),
    label,
    amount: Math.round(amount * 100) / 100,
    type
  });
  saveState('transactions');
  if (labelInput) labelInput.value = '';
  if (amountInput) amountInput.value = '';
  renderFinances();
});

bind('finance-list', 'click', (event) => {
  const button = event.target.closest?.('button[data-delete-finance]');
  if (!button) return;

  state.transactions = state.transactions.filter((transaction) => transaction.id !== button.dataset.deleteFinance);
  saveState('transactions');
  renderFinances();
});

function pad(value) {
  return String(value).padStart(2, '0');
}

function formatIcsLocalDate(date) {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}T${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function formatIcsUtcDate(date) {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`;
}

function escapeIcsText(value) {
  return String(value)
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

bind('calendar-form', 'submit', (event) => {
  event.preventDefault();
  const title = asText($('event-title')?.value, 100);
  const startValue = $('event-date')?.value;
  const start = startValue ? new Date(startValue) : null;

  if (!title || !start || !Number.isFinite(start.getTime())) {
    setText('calendar-message', 'Please enter a valid event title and date.');
    return;
  }

  const end = new Date(start.getTime() + 60 * 60 * 1000);
  const eventId = `${createId()}@jarvis.local`;
  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//JARVIS//Personal Assistant//EN',
    'CALSCALE:GREGORIAN',
    'BEGIN:VEVENT',
    `UID:${eventId}`,
    `DTSTAMP:${formatIcsUtcDate(new Date())}`,
    `DTSTART:${formatIcsLocalDate(start)}`,
    `DTEND:${formatIcsLocalDate(end)}`,
    `SUMMARY:${escapeIcsText(title)}`,
    'END:VEVENT',
    'END:VCALENDAR',
    ''
  ].join('\r\n');

  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'jarvis-event.ics';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
  setText('calendar-message', 'Calendar file created. Open the .ics file to add the event to your calendar. Times are exported as your device’s local time.');
});

bind('briefing-button', 'click', () => {
  void unlockSpeechAudio();
  setAssistantMode('thinking', 'ASSEMBLING YOUR LOCAL DAILY BRIEFING');
  const now = new Date();
  const pending = state.tasks.filter((task) => !task.done);
  const dueReminders = state.reminders.filter((reminder) => !reminder.sent);
  const balance = getBalance();
  const greeting = now.getHours() < 12 ? 'morning' : now.getHours() < 18 ? 'afternoon' : 'evening';
  const taskSummary = pending.length
    ? pending.map((task) => `• ${task.text}`).join('\n')
    : 'Your task list is clear.';
  const reminderSummary = dueReminders.length
    ? `\n\nYou have ${dueReminders.length} upcoming reminder${dueReminders.length === 1 ? '' : 's'}.`
    : '';

  setText(
    'briefing-output',
    `Good ${greeting}, Sir.\n\nYou have ${pending.length} open task${pending.length === 1 ? '' : 's'}.\n${taskSummary}\n\nYour tracked net balance is ${formatMoney(balance)}.${reminderSummary}\n\nWeather, email, live web research and synced calendar feeds are not connected, so I have excluded them rather than inventing updates.`
  );
  const briefing = $('briefing-output')?.textContent || '';
  if (speakReplies) speak(briefing);
  else {
    setAssistantMode('responding', 'LOCAL BRIEFING PREPARED');
    returnToIdle(1_400);
  }
});

function populateVoiceSelect() {
  const select = $('voice-output');
  if (!select) return;
  const english = String(voiceLanguage).toLowerCase().startsWith('en');
  const ranked = rankSpeechVoices(cachedSpeechVoices, voiceLanguage);
  while (select.firstChild) select.removeChild(select.firstChild);
  const autoOption = document.createElement('option');
  autoOption.value = '';
  if (!english && !ranked.length) {
    autoOption.textContent = `No matching ${voiceLanguage} voices`;
    autoOption.disabled = true;
    select.disabled = true;
  } else {
    autoOption.textContent = english ? 'Auto · best British male' : 'Auto · best matching voice';
    select.disabled = false;
  }
  select.append(autoOption);
  for (const voice of ranked) {
    const option = document.createElement('option');
    option.value = voice.name;
    option.textContent = `${voice.name} (${voice.lang})`;
    select.append(option);
  }
  const available = ranked.some((voice) => voice.name === voiceName);
  select.value = available ? voiceName : '';
}

function updateVoiceReadout(voice = resolveSpeechVoice(cachedSpeechVoices)) {
  const english = String(voiceLanguage).toLowerCase().startsWith('en');
  if (cloudVoiceHudActive && !cloudVoiceOff && !cloudVoiceCooldownActive() && !cloudVoiceUsesBrowserSelection() && english) {
    setText('voice-readout', `VOICE · ${CLOUD_VOICE_READOUT}`);
    return;
  }
  const resolved = voice || resolveSpeechVoice(cachedSpeechVoices);
  const label = resolved?.name || (english ? (voiceName || 'AUTO') : 'AUTO');
  setText('voice-readout', `VOICE · ${label}`);
}

function syncVoiceControls() {
  const rateInput = $('voice-rate');
  const pitchInput = $('voice-pitch');
  if (rateInput) rateInput.value = String(speechRate);
  if (pitchInput) pitchInput.value = String(speechPitch);
  setText('voice-rate-value', speechRate.toFixed(2));
  setText('voice-pitch-value', speechPitch.toFixed(2));
  populateVoiceSelect();
  updateVoiceReadout();
}

const voiceLanguageSelect = $('voice-language');
if (voiceLanguageSelect) {
  voiceLanguageSelect.value = voiceLanguage;
  voiceLanguageSelect.addEventListener('change', () => {
    const nextLanguage = voiceLanguageSelect.value;
    voiceLanguage = cleanVoiceLanguage(nextLanguage); storage.set('voiceLanguage', voiceLanguage);
    setText('assistant-activity', `VOICE LANGUAGE · ${voiceLanguage}`);
    populateVoiceSelect();
    updateVoiceReadout();
    abortCloudPrefetch();
  });
}

const voiceOutputSelect = $('voice-output');
if (voiceOutputSelect) {
  voiceOutputSelect.addEventListener('change', () => {
    voiceName = String(voiceOutputSelect.value || '').trim().slice(0, 180);
    storage.set('voiceName', voiceName);
    updateVoiceReadout();
    abortCloudPrefetch();
  });
}

const voiceRateInput = $('voice-rate');
if (voiceRateInput) {
  voiceRateInput.addEventListener('input', () => {
    speechRate = clampSpeechRate(voiceRateInput.value);
    storage.set('voiceRate', speechRate);
    setText('voice-rate-value', speechRate.toFixed(2));
    abortCloudPrefetch();
  });
}

const voicePitchInput = $('voice-pitch');
if (voicePitchInput) {
  voicePitchInput.addEventListener('input', () => {
    speechPitch = clampSpeechPitch(voicePitchInput.value);
    storage.set('voicePitch', speechPitch);
    setText('voice-pitch-value', speechPitch.toFixed(2));
    abortCloudPrefetch();
  });
}

bind('preview-voice', 'click', () => {
  void unlockSpeechAudio();
  void speak(VOICE_PREVIEW_LINE, { force: true });
});

syncVoiceControls();
void loadSpeechVoices();

bind('new-conversation', 'click', () => {
  void clearSavedConversation({
    confirmMessage: 'Start a new conversation? This clears the saved chat history.',
    successMessage: 'A new conversation is ready.',
    resetReadyState: true
  });
});

bind('clear-conversation', 'click', () => {
  void clearSavedConversation({
    confirmMessage: 'Clear the saved conversation history?',
    successMessage: 'Saved conversation history cleared.'
  });
});

bind('voice-toggle', 'click', () => {
  speakReplies = !speakReplies;
  storage.set('speakReplies', speakReplies);
  setText('voice-toggle', `Speak replies: ${speakReplies ? 'On' : 'Off'}`);
  const button = $('voice-toggle');
  if (button) button.setAttribute('aria-pressed', String(speakReplies));

  if (!speakReplies) {
    cancelSpeechPlayback();
    if (!recognition && !chatPending) setAssistantMode('idle');
  }
});

bind('speak-last', 'click', () => {
  if (!lastReply) {
    respond('There is no reply to read aloud yet, Sir.');
    return;
  }
  void unlockSpeechAudio();
  void speak(lastReply, { force: true });
});

bind('response-copy', 'click', () => {
  const text = currentCopyableReply();
  const button = $('response-copy');
  if (!text || !button || button.disabled) return;
  void copyHudCode(text, button);
});

bind('response-retry', 'click', () => {
  if (!lastTurnFailed || !lastChatPrompt || chatPending || chatStreamActive) return;
  void unlockSpeechAudio();
  void talk(lastChatPrompt);
});

function updateVoiceButton() {
  const button = $('mic-button');
  if (!button) return;
  const interrupt = $('chat-interrupt');
  if (interrupt) interrupt.hidden = !(chatPending || chatStreamActive || speechOutputActive);
  const interruptVisible = interrupt?.hidden === false;
  const stoppingSpeech = speechOutputActive && !voiceSessionActive;
  const stopping = voiceSessionActive || (stoppingSpeech && !interruptVisible);
  setText('mic-button', stopping ? 'STOP' : 'MIC');
  button.setAttribute('aria-pressed', String(voiceSessionActive || stoppingSpeech));
  button.setAttribute('aria-label', voiceSessionActive
    ? 'Stop voice conversation'
    : stoppingSpeech ? 'Stop speech playback' : 'Start voice conversation');
  button.title = voiceSessionActive
    ? 'Stop voice conversation'
    : stoppingSpeech ? 'Stop speech playback' : 'Start voice conversation';
  button.disabled = chatPending && !voiceSessionActive && !speechOutputActive;
}

function scheduleVoiceRestart(delay = 350) {
  if (!voiceSessionActive || chatPending || recognition || voiceUserTyping) return;
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = window.setTimeout(() => {
    voiceRestartTimer = null;
    startVoiceRecognition();
  }, delay);
}

function clearVoiceTypingTimer() {
  if (voiceTypingTimer !== null) window.clearTimeout(voiceTypingTimer);
  voiceTypingTimer = null;
}

function pauseVoiceRecognitionForTyping() {
  if (!voiceSessionActive) return;
  voiceUserTyping = true;
  liveVoiceTranscript = '';
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = null;
  const activeRecognition = recognition;
  recognition = null;
  if (activeRecognition) {
    try { activeRecognition.stop(); } catch (error) { console.warn('Voice pause for typing failed.', error); }
  }
  void stopListeningAudioMonitor();
  setText('voice-transcript', 'VOICE PAUSED · TYPING');
}

function scheduleVoiceResumeAfterTyping() {
  clearVoiceTypingTimer();
  voiceTypingTimer = window.setTimeout(() => {
    voiceTypingTimer = null;
    voiceUserTyping = false;
    const typed = $('message')?.value?.trim() || '';
    if (!voiceSessionActive || chatPending || typed) return;
    scheduleVoiceRestart(300);
  }, VOICE_TYPING_IDLE_MS);
}

function handleVoiceTypingActivity() {
  if (!voiceSessionActive) return;
  pauseVoiceRecognitionForTyping();
  scheduleVoiceResumeAfterTyping();
}

function stopVoiceSession() {
  voiceSessionActive = false;
  voiceInputPending = false;
  liveVoiceTranscript = '';
  voiceUserTyping = false;
  voiceRecognitionFailures = 0;
  voiceRecognitionLastError = '';
  clearVoiceTypingTimer();
  cancelSpeechPlayback();
  void stopListeningAudioMonitor();
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = null;
  const activeRecognition = recognition;
  recognition = null;
  if (activeRecognition) {
    try { activeRecognition.stop(); } catch (error) { console.warn('Voice stop failed.', error); }
  }
  updateVoiceButton();
  if (!chatPending) setAssistantMode('idle');
}

function startVoiceRecognition() {
  if (!voiceSessionActive || recognition || chatPending || voiceUserTyping) return;
  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionAPI) {
    stopVoiceSession();
    respond('Voice recognition is not available in this browser. Use a browser with speech recognition support, or type your command.');
    return;
  }

  try {
    const activeRecognition = new SpeechRecognitionAPI();
    recognition = activeRecognition;
    activeRecognition.lang = voiceLanguage;
    // One utterance per recognizer is more reliable on iPhone Safari. The session
    // itself stays active and starts a fresh recognizer after each assistant reply.
    activeRecognition.continuous = false;
    activeRecognition.interimResults = true;
    activeRecognition.maxAlternatives = 1;
    liveVoiceTranscript = '';
    voiceRecognitionLastError = '';
    setText('voice-transcript', 'LISTENING · SPEAK WHEN READY');
    voiceInputPending = true;
    updateVoiceButton();

    activeRecognition.onstart = () => {
      if (recognition !== activeRecognition) return;
      updateVoiceButton();
      setAssistantMode('listening');
      void startListeningAudioMonitor();
    };

    activeRecognition.onresult = (event) => {
      if (recognition !== activeRecognition) return;
      const transcript = getSpeechTranscript(event.results);
      liveVoiceTranscript = transcript;
      setText('voice-transcript', transcript ? `LIVE TRANSCRIPT · ${transcript}` : 'LISTENING · SPEAK WHEN READY');
    };

    activeRecognition.onerror = (event) => {
      if (recognition !== activeRecognition) return;
      const error = event.error || 'unknown';
      voiceRecognitionLastError = error;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        stopVoiceSession();
        respond('Microphone access is blocked. Allow microphone access for this website in iPhone Settings, then start a new voice session.');
        return;
      }
      if (error === 'no-speech') {
        setAssistantMode('listening', 'NO SPEECH DETECTED · LISTENING AGAIN');
      } else if (error !== 'aborted') {
        voiceRecognitionFailures += 1;
        if (speechRecognitionRetryDelayMs(voiceRecognitionFailures) == null) {
          stopVoiceSession();
          respond('Voice recognition kept failing, so I stopped listening. Tap MIC to try again, or type your command.');
          return;
        }
        setAssistantMode('responding', 'VOICE INPUT INTERRUPTED · RESTARTING');
      }
      if (error === 'audio-capture') micAudioMonitorDisabled = true;
      if (error !== 'no-speech') void stopListeningAudioMonitor();
      // For recoverable errors, onend below restarts the recognizer automatically.
    };

    activeRecognition.onend = () => {
      if (recognition !== activeRecognition) return;
      recognition = null;
      void stopListeningAudioMonitor();
      const transcript = liveVoiceTranscript.trim();
      liveVoiceTranscript = '';
      if (transcript) setText('voice-transcript', `HEARD · ${transcript}`);
      voiceInputPending = false;
      updateVoiceButton();

      if (!voiceSessionActive) {
        if (!chatPending) setAssistantMode('idle');
        return;
      }
      if (voiceUserTyping) return;

      if (transcript) {
        voiceRecognitionFailures = 0;
        voiceRecognitionLastError = '';
        setAssistantMode('thinking', 'PROCESSING YOUR VOICE REQUEST');
        void talk(transcript).finally(() => scheduleVoiceRestart(450));
      } else {
        const recoverableError = voiceRecognitionLastError
          && voiceRecognitionLastError !== 'no-speech'
          && voiceRecognitionLastError !== 'aborted';
        const delay = recoverableError
          ? speechRecognitionRetryDelayMs(voiceRecognitionFailures)
          : 300;
        if (delay == null) {
          stopVoiceSession();
          respond('Voice recognition kept failing, so I stopped listening. Tap MIC to try again, or type your command.');
          return;
        }
        scheduleVoiceRestart(delay);
      }
    };

    activeRecognition.start();
  } catch (error) {
    recognition = null;
    voiceInputPending = false;
    liveVoiceTranscript = '';
    void stopListeningAudioMonitor();
    console.warn('J.A.R.V.I.S. could not start voice recognition.', error);
    stopVoiceSession();
    respond('I could not start the microphone. Check Safari microphone permission and try again.');
  }
}

bind('mic-button', 'click', () => {
  void unlockSpeechAudio();
  if (voiceSessionActive) {
    if (speechOutputActive || chatPending || chatStreamActive || speechSentenceQueue.size) {
      bargeInVoiceSession({ listen: true });
      return;
    }
    stopVoiceSession();
    return;
  }
  if (speechOutputActive) {
    cancelSpeechPlayback();
    setAssistantMode('responding', 'VOICE OUTPUT STOPPED');
    returnToIdle(1_000);
    return;
  }

  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionAPI) {
    respond('Voice recognition is not available in this browser. Please use a browser with speech recognition support, or type your command.');
    return;
  }

  try {
    // Prime the audio output and stop any previous reply before opening the mic.
    cancelSpeechPlayback();

    voiceSessionActive = true;
    micAudioMonitorDisabled = false;
    updateVoiceButton();
    startVoiceRecognition();
  } catch (error) {
    console.warn('J.A.R.V.I.S. could not open a voice session.', error);
    stopVoiceSession();
    respond('I could not start the microphone. Check Safari microphone permission and try again.');
  }
});

bind('notification-permission', 'click', async () => {
  if (!('Notification' in window)) {
    respond('This browser does not support notifications. Reminders will still appear in the dashboard while it is open.');
    return;
  }

  try {
    const permission = await Notification.requestPermission();
    respond(permission === 'granted'
      ? 'Browser notifications are enabled, Sir.'
      : 'Notifications were not enabled. You can change this in your browser settings.');
  } catch (error) {
    console.warn('J.A.R.V.I.S. notification permission request failed.', error);
    respond('I could not request notification permission. Please check your browser settings.');
  }
});

bind('reminder-form', 'submit', (event) => {
  event.preventDefault();
  const textInput = $('reminder-text');
  const timeInput = $('reminder-time');
  const text = asText(textInput?.value, 120);
  const date = timeInput?.value ? new Date(timeInput.value) : null;

  if (!text || !date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now()) {
    respond('Please enter a reminder and choose a time in the future, Sir.');
    return;
  }
  if (state.reminders.length >= MAX_REMINDERS) {
    respond('Your reminder list has reached its limit. Remove an older reminder first, Sir.');
    return;
  }

  state.reminders.push({
    id: createId(),
    text,
    at: date.toISOString(),
    sent: false
  });
  saveState('reminders');
  if (textInput) textInput.value = '';
  if (timeInput) timeInput.value = '';
  renderReminders();
});

bind('reminder-list', 'click', (event) => {
  const button = event.target.closest?.('button[data-delete-reminder]');
  if (!button) return;

  state.reminders = state.reminders.filter((reminder) => reminder.id !== button.dataset.deleteReminder);
  saveState('reminders');
  renderReminders();
});

function checkDueReminders() {
  const now = Date.now();
  const due = state.reminders.filter((reminder) => !reminder.sent && Date.parse(reminder.at) <= now);
  if (!due.length) return;

  due.forEach((reminder) => { reminder.sent = true; });
  saveState('reminders');
  renderReminders();
  setAssistantMode('alert', `${due.length} REMINDER${due.length === 1 ? '' : 'S'} DUE`);

  let notified = false;
  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      due.forEach((reminder) => new Notification('J.A.R.V.I.S. reminder', { body: reminder.text }));
      notified = true;
    } catch (error) {
      console.warn('J.A.R.V.I.S. could not display a notification.', error);
    }
  }
  if (!notified) {
    const summary = due.length === 1
      ? `Reminder, Sir: ${due[0].text}`
      : `You have ${due.length} reminders, Sir: ${due.map((item) => item.text).join('; ')}.`;
    respond(summary);
  }
}
function startReminderChecks() {
  checkDueReminders();
  if (reminderTimer !== null) window.clearInterval(reminderTimer);
  reminderTimer = window.setInterval(checkDueReminders, 15_000);
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkDueReminders();
});

bind('message', 'focus', () => {
  if (!chatPending && !recognition) setAssistantMode('responding', 'COMMAND INPUT READY');
});
bind('message', 'input', () => {
  handleVoiceTypingActivity();
});
bind('message', 'keydown', () => {
  handleVoiceTypingActivity();
});
bind('message', 'blur', () => {
  if (voiceSessionActive) {
    clearVoiceTypingTimer();
    voiceUserTyping = false;
    const typed = $('message')?.value?.trim() || '';
    if (!typed && !chatPending) scheduleVoiceRestart(300);
  }
  if (!chatPending && !recognition) setAssistantMode('idle');
});

window.addEventListener('pagehide', () => {
  if (reminderTimer !== null) window.clearInterval(reminderTimer);
  voiceSessionActive = false;
  voiceInputPending = false;
  liveVoiceTranscript = '';
  voiceUserTyping = false;
  clearVoiceTypingTimer();
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = null;
  if (recognition) {
    const activeRecognition = recognition;
    recognition = null;
    activeRecognition.stop();
  }
  cancelSpeechPlayback();
  void stopListeningAudioMonitor();
});

if (typeof reducedMotionQuery.addEventListener === 'function') {
  reducedMotionQuery.addEventListener('change', handleReducedMotionChange);
} else if (typeof reducedMotionQuery.addListener === 'function') {
  reducedMotionQuery.addListener(handleReducedMotionChange);
}

const voiceToggle = $('voice-toggle');
if (voiceToggle) {
  setText('voice-toggle', `Speak replies: ${speakReplies ? 'On' : 'Off'}`);
  voiceToggle.setAttribute('aria-pressed', String(speakReplies));
}

updateClock();
window.setInterval(updateClock, 10_000);
render();
startReminderChecks();


/* Extended personal workspace: local-first productivity tools and command library. */
const extended = {
  notes: cleanNotes(storage.get('notes', [])),
  goals: cleanGoals(storage.get('goals', [])),
  habits: cleanHabits(storage.get('habits', [])),
  journal: cleanJournal(storage.get('journal', [])),
  focusSessions: cleanFocusSessions(storage.get('focusSessions', []))
};

function persistExtended(key) {
  if (!storage.set(key, extended[key])) showToast('Could not save this item. Check available browser storage.');
}

function localDateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function showToast(message, type = 'info') {
  const region = $('toast-region');
  if (!region) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.dataset.type = type;
  toast.textContent = String(message).slice(0, 240);
  region.append(toast);
  window.setTimeout(() => toast.remove(), 3_600);
}

function createRecordRow(text, meta = '') {
  const li = document.createElement('li');
  const wrapper = document.createElement('span');
  wrapper.textContent = text;
  li.append(wrapper);
  if (meta) {
    const small = document.createElement('small');
    small.className = 'record-meta';
    small.textContent = meta;
    li.append(small);
  }
  return li;
}

function renderNotes() {
  const list = $('note-list');
  if (!list) return;
  list.replaceChildren();
  const items = [...extended.notes].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 5);
  if (!items.length) {
    list.append(createRecordRow('No notes yet. Capture an idea above.'));
    return;
  }
  items.forEach((note) => {
    const li = document.createElement('li');
    li.className = 'note-record';
    const body = document.createElement('div');
    body.className = 'record-main';
    const title = document.createElement('b');
    title.textContent = `${note.pinned ? '◆ ' : ''}${note.title || 'Untitled note'}`;
    const excerpt = document.createElement('small');
    excerpt.textContent = note.body || '';
    body.append(title, excerpt);
    const actions = document.createElement('div');
    actions.className = 'record-actions';
    const pin = document.createElement('button');
    pin.type = 'button'; pin.textContent = note.pinned ? 'Unpin' : 'Pin'; pin.setAttribute('aria-label', `${note.pinned ? 'Unpin' : 'Pin'} ${note.title}`);
    pin.addEventListener('click', () => {
      note.pinned = !note.pinned; persistExtended('notes'); renderNotes();
    });
    const remove = document.createElement('button');
    remove.type = 'button'; remove.textContent = 'Remove'; remove.addEventListener('click', () => {
      extended.notes = extended.notes.filter((item) => item.id !== note.id); persistExtended('notes'); renderNotes();
    });
    actions.append(pin, remove); li.append(body, actions); list.append(li);
  });
}

bind('note-form', 'submit', (event) => {
  event.preventDefault();
  const title = asText($('note-title')?.value, 70);
  const body = asText($('note-body')?.value, 1_200);
  if (!title && !body) { showToast('Write a title or a note first.'); return; }
  if (extended.notes.length >= 250) { showToast('Your notes are full. Remove an older note first.'); return; }
  extended.notes.unshift({ id: createId(), title: title || 'Untitled note', body, createdAt: Date.now(), pinned: false });
  persistExtended('notes');
  $('note-title').value = ''; $('note-body').value = '';
  renderNotes(); showToast('Note saved on this device.');
});

function renderGoals() {
  const list = $('goal-list');
  if (!list) return;
  list.replaceChildren();
  if (!extended.goals.length) { list.append(createRecordRow('No goals added yet. Choose one meaningful target.')); return; }
  extended.goals.forEach((goal) => {
    const li = document.createElement('li'); li.className = 'goal-record';
    const main = document.createElement('div'); main.className = 'record-main';
    const heading = document.createElement('b'); heading.textContent = goal.title;
    const progress = document.createElement('div'); progress.className = 'progress-track';
    const bar = document.createElement('span'); bar.style.width = `${Math.max(0, Math.min(100, Number(goal.progress) || 0))}%`; progress.append(bar);
    const meta = document.createElement('small'); meta.textContent = `${Math.max(0, Math.min(100, Number(goal.progress) || 0))}% complete`;
    main.append(heading, progress, meta);
    const actions = document.createElement('div'); actions.className = 'record-actions';
    const advance = document.createElement('button'); advance.type = 'button'; advance.textContent = '+10%'; advance.setAttribute('aria-label', `Advance ${goal.title} by ten percent`);
    advance.addEventListener('click', () => { goal.progress = Math.min(100, (Number(goal.progress) || 0) + 10); persistExtended('goals'); renderGoals(); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.addEventListener('click', () => { extended.goals = extended.goals.filter((x) => x.id !== goal.id); persistExtended('goals'); renderGoals(); });
    actions.append(advance, remove); li.append(main, actions); list.append(li);
  });
}

bind('goal-form', 'submit', (event) => {
  event.preventDefault(); const title = asText($('goal-title')?.value, 90);
  if (!title) return;
  if (extended.goals.length >= 100) { showToast('Goal limit reached.'); return; }
  extended.goals.unshift({ id: createId(), title, progress: 0, createdAt: Date.now() });
  persistExtended('goals'); $('goal-title').value = ''; renderGoals(); showToast('Goal added.');
});

function habitStreak(habit) {
  const dates = new Set(Array.isArray(habit.completedDates) ? habit.completedDates : []);
  let cursor = new Date();
  if (!dates.has(localDateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let i = 0; i < 370; i += 1) {
    if (!dates.has(localDateKey(cursor))) break;
    streak += 1; cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function renderHabits() {
  const list = $('habit-list');
  if (!list) return;
  list.replaceChildren();
  if (!extended.habits.length) { list.append(createRecordRow('No habits yet. Start with one small daily action.')); return; }
  const today = localDateKey();
  extended.habits.forEach((habit) => {
    const li = document.createElement('li'); li.className = 'habit-record';
    const main = document.createElement('div'); main.className = 'record-main';
    const name = document.createElement('b'); name.textContent = habit.title;
    const meta = document.createElement('small'); meta.textContent = `${habitStreak(habit)} day streak · ${(habit.completedDates || []).length} total check-ins`;
    main.append(name, meta);
    const actions = document.createElement('div'); actions.className = 'record-actions';
    const done = document.createElement('button'); done.type = 'button';
    const completed = (habit.completedDates || []).includes(today);
    done.textContent = completed ? 'Done ✓' : 'Check in'; done.classList.toggle('completed', completed); done.disabled = completed;
    done.addEventListener('click', () => { habit.completedDates = [...new Set([...(habit.completedDates || []), today])].slice(-370); persistExtended('habits'); renderHabits(); showToast('Habit checked in for today.'); });
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.addEventListener('click', () => { extended.habits = extended.habits.filter((x) => x.id !== habit.id); persistExtended('habits'); renderHabits(); });
    actions.append(done, remove); li.append(main, actions); list.append(li);
  });
}

bind('habit-form', 'submit', (event) => {
  event.preventDefault(); const title = asText($('habit-title')?.value, 70);
  if (!title) return;
  if (extended.habits.length >= 100) { showToast('Habit limit reached.'); return; }
  extended.habits.unshift({ id: createId(), title, completedDates: [], createdAt: Date.now() });
  persistExtended('habits'); $('habit-title').value = ''; renderHabits(); showToast('Habit added.');
});

function renderJournal() {
  const list = $('journal-list'); if (!list) return;
  list.replaceChildren();
  if (!extended.journal.length) { list.append(createRecordRow('Your journal is empty.')); return; }
  extended.journal.slice(0, 4).forEach((entry) => {
    const li = document.createElement('li'); li.className = 'journal-record';
    const main = document.createElement('div'); main.className = 'record-main';
    const title = document.createElement('b'); title.textContent = entry.date || 'Journal entry';
    const text = document.createElement('small'); text.textContent = entry.text;
    main.append(title, text);
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove'; remove.addEventListener('click', () => { extended.journal = extended.journal.filter((x) => x.id !== entry.id); persistExtended('journal'); renderJournal(); });
    li.append(main, remove); list.append(li);
  });
}

bind('journal-form', 'submit', (event) => {
  event.preventDefault(); const text = asText($('journal-entry')?.value, 2_000);
  if (!text) { showToast('Write a few lines before saving.'); return; }
  const date = localDateKey();
  const existing = extended.journal.find((entry) => entry.date === date);
  if (existing) { existing.text = `${existing.text}\n\n${text}`.slice(0, 4_000); existing.updatedAt = Date.now(); }
  else extended.journal.unshift({ id: createId(), date, text, createdAt: Date.now() });
  extended.journal = extended.journal.slice(0, 365); persistExtended('journal'); $('journal-entry').value = ''; renderJournal(); showToast('Journal entry saved.');
});

/* Focus timer uses an absolute end time, so it remains accurate if a tab is backgrounded. */
let focusMinutes = 25;
let focusRemaining = focusMinutes * 60;
let focusEndsAt = 0;
let focusInterval = null;
let focusActive = false;
const savedFocus = storage.get('focusTimer', null);
if (savedFocus && Number.isFinite(savedFocus.endsAt) && savedFocus.endsAt > Date.now()) {
  focusMinutes = Math.max(1, Math.min(180, Number(savedFocus.minutes) || 25));
  focusEndsAt = savedFocus.endsAt; focusActive = true; focusRemaining = Math.ceil((focusEndsAt - Date.now()) / 1000);
} else if (savedFocus && Number.isFinite(savedFocus.remaining)) {
  focusMinutes = Math.max(1, Math.min(180, Number(savedFocus.minutes) || 25)); focusRemaining = Math.max(0, savedFocus.remaining);
}

function renderFocus() {
  const total = focusMinutes * 60;
  const remaining = Math.max(0, Math.min(total, focusRemaining));
  const clock = $('focus-clock');
  if (clock) clock.textContent = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const ring = document.querySelector('.focus-ring');
  if (ring) ring.style.background = `conic-gradient(var(--violet) ${((total - remaining) / total) * 360}deg, rgba(169,149,255,.12) 0deg)`;
  const status = $('focus-status'); if (status) status.textContent = focusActive ? 'SESSION IN PROGRESS' : remaining === 0 ? 'SESSION COMPLETE' : remaining < total ? 'PAUSED · READY TO RESUME' : 'READY TO FOCUS';
  const start = $('focus-start'); if (start) start.textContent = focusActive ? 'Pause session' : remaining < total && remaining > 0 ? 'Resume focus' : 'Start focus';
  const sessionsToday = extended.focusSessions.filter((session) => session.date === localDateKey()).length;
  setText('focus-sessions', sessionsToday);
}

function persistFocus() { storage.set('focusTimer', { minutes: focusMinutes, remaining: focusRemaining, endsAt: focusActive ? focusEndsAt : 0 }); }
function stopFocusInterval() { if (focusInterval !== null) window.clearInterval(focusInterval); focusInterval = null; }
function finishFocus() {
  stopFocusInterval(); focusActive = false; focusRemaining = 0; focusEndsAt = 0; persistFocus();
  extended.focusSessions.unshift({ id: createId(), date: localDateKey(), minutes: focusMinutes, completedAt: Date.now() });
  extended.focusSessions = extended.focusSessions.slice(0, 500); persistExtended('focusSessions'); renderFocus();
  showToast(`Focus session complete. ${focusMinutes} minutes well spent.`, 'success');
  if ('Notification' in window && Notification.permission === 'granted' && !document.hasFocus()) {
    try { new Notification('J.A.R.V.I.S. · Focus complete', { body: `Your ${focusMinutes}-minute focus session has finished.` }); } catch { /* local toast remains available */ }
  }
}
function tickFocus() {
  if (!focusActive) return;
  focusRemaining = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000));
  if (focusRemaining <= 0) { finishFocus(); return; }
  renderFocus();
}
function startFocus() {
  if (focusActive) {
    focusRemaining = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000)); focusActive = false; focusEndsAt = 0; stopFocusInterval(); persistFocus(); renderFocus(); showToast('Focus session paused.'); return;
  }
  if (focusRemaining <= 0 || focusRemaining > focusMinutes * 60) focusRemaining = focusMinutes * 60;
  focusEndsAt = Date.now() + focusRemaining * 1000; focusActive = true; persistFocus(); stopFocusInterval(); focusInterval = window.setInterval(tickFocus, 250); renderFocus(); showToast('Focus session started. Keep your attention here.');
}
bind('focus-start', 'click', startFocus);
bind('focus-reset', 'click', () => { stopFocusInterval(); focusActive = false; focusEndsAt = 0; focusRemaining = focusMinutes * 60; persistFocus(); renderFocus(); showToast('Focus timer reset.'); });
document.querySelectorAll('[data-focus-minutes]').forEach((button) => button.addEventListener('click', () => {
  if (focusActive) { showToast('Pause the current session before changing its length.'); return; }
  focusMinutes = Number(button.dataset.focusMinutes) || 25; focusRemaining = focusMinutes * 60;
  document.querySelectorAll('[data-focus-minutes]').forEach((item) => item.classList.toggle('active', item === button));
  persistFocus(); renderFocus();
}));
document.querySelectorAll('[data-focus-minutes]').forEach((button) => button.classList.toggle('active', Number(button.dataset.focusMinutes) === focusMinutes));
if (focusActive) { focusInterval = window.setInterval(tickFocus, 250); tickFocus(); }

/* 100 curated prompt actions. Selecting one sends a concrete task to the existing assistant. */

function renderCommandLibrary() {
  const grid = $('command-grid'); if (!grid) return;
  const query = asText($('command-search')?.value || '', 100).toLowerCase();
  const category = $('command-category')?.value || 'all';
  const filtered = commandPrompts.filter((item) => (category === 'all' || item.category === category) && `${item.title} ${item.category}`.toLowerCase().includes(query));
  const fragment = document.createDocumentFragment();
  filtered.forEach((item) => {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'command-card';
    const title = document.createElement('b'); title.textContent = item.title;
    const label = document.createElement('small'); label.textContent = item.category.toUpperCase();
    button.append(title, label); button.addEventListener('click', () => {
      const input = $('message'); if (input) input.value = item.prompt;
      revealChatComposer();
      $('command-centre')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      void talk(item.prompt);
    });
    fragment.append(button);
  });
  grid.replaceChildren(fragment);
  setText('command-results', `${filtered.length} of 100 commands`);
  const empty = $('command-empty'); if (empty) empty.hidden = filtered.length !== 0;
}
bind('command-search', 'input', renderCommandLibrary);
bind('command-category', 'change', renderCommandLibrary);
if (commandPrompts.length !== 100) console.error('J.A.R.V.I.S. command library count mismatch:', commandPrompts.length);
renderCommandLibrary();

/* Theme and keyboard controls. */
function applyTheme(theme) {
  const safe = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = safe;
  document.body.dataset.theme = safe;
  storage.set('theme', safe);
  const toggle = $('theme-toggle'); if (toggle) toggle.innerHTML = `<span>◐</span> Switch to ${safe === 'dark' ? 'light' : 'dark'} mode`;
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = safe === 'dark' ? '#07111e' : '#f1f5f8';
}
applyTheme(storage.get('theme', 'dark'));
bind('theme-toggle', 'click', () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'));
const shortcutButton = $('command-shortcut');
if (shortcutButton) shortcutButton.addEventListener('click', () => {
  openCommandLibrary();
});
document.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName));
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault(); openCommandLibrary();
  } else if (event.key === '/' && !typing) {
    event.preventDefault(); $('message')?.focus();
  } else if (event.key === 'Escape' && target?.id === 'command-search') {
    target.value = ''; renderCommandLibrary(); target.blur();
  }
});

/* Responsive navigation drawer: desktop keeps the persistent rail; mobile gets a full menu. */
const mobileMenuToggle = $('mobile-menu-toggle');
const mobileNavBackdrop = $('mobile-nav-backdrop');
const sidebar = $('sidebar');
const mainArea = document.querySelector('.main-area');
const mobileViewSections = [...mainArea.querySelectorAll(':scope > section, :scope > footer')];
const mobileWorkspaceModules = [...mainArea.querySelectorAll('.workspace-grid > .module')];
const mobileContentHeading = mainArea.querySelector('.content-section > .section-title');
const mobileCommandPanel = mainArea.querySelector('.command-panel');
const mobileSystemPanel = $('system-panel');
const mobileNavLinks = [...sidebar.querySelectorAll('.side-nav a[href^="#"]')];
function setMobileView(targetId) {
  const isCompact = window.innerWidth <= 760;
  if (!isCompact) {
    document.body.removeAttribute('data-mobile-view');
    mobileViewSections.forEach((section) => { section.hidden = false; });
    mobileWorkspaceModules.forEach((module) => { module.hidden = false; });
    mobileContentHeading.hidden = false;
    mobileCommandPanel.hidden = false;
    mobileSystemPanel.hidden = false;
    mobileNavLinks.forEach((link) => link.removeAttribute('aria-current'));
    return;
  }

  const target = $(targetId);
  if (!target || !mainArea.contains(target)) return;
  const targetSection = target.closest('section');
  const selectedModule = target.closest('.workspace-grid > .module');
  const isHome = targetId === 'command-centre';
  const isOverview = targetId === 'system-panel';
  document.body.dataset.mobileView = targetId;
  mobileViewSections.forEach((section) => {
    const showHome = (isHome || isOverview) && (section.id === 'command-centre' || section.classList.contains('hero-grid'));
    section.hidden = !(showHome || section === targetSection);
  });
  mobileWorkspaceModules.forEach((module) => { module.hidden = module !== selectedModule; });
  mobileContentHeading.hidden = Boolean(selectedModule);
  mobileCommandPanel.hidden = isOverview;
  mobileSystemPanel.hidden = !isOverview;
  mobileNavLinks.forEach((link) => {
    const selected = link.hash === `#${targetId}`;
    link.classList.toggle('active', selected);
    if (selected) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}
function setMobileNavigation(open, restoreFocus = true) {
  const isMobile = window.innerWidth <= 980;
  const wasOpen = sidebar?.classList.contains('is-open') === true;
  const shouldOpen = Boolean(open) && isMobile;
  sidebar?.classList.toggle('is-open', shouldOpen);
  document.body.classList.toggle('nav-open', shouldOpen);
  sidebar?.toggleAttribute('inert', isMobile && !shouldOpen);
  mainArea?.toggleAttribute('inert', isMobile && shouldOpen);
  if (mobileNavBackdrop) mobileNavBackdrop.hidden = !shouldOpen;
  if (mobileMenuToggle) {
    mobileMenuToggle.setAttribute('aria-expanded', String(shouldOpen));
    mobileMenuToggle.setAttribute('aria-label', shouldOpen ? 'Close navigation' : 'Open navigation');
  }
  if (shouldOpen) {
    sidebar?.querySelector('.side-nav a')?.focus({ preventScroll: true });
  } else if (wasOpen && restoreFocus) {
    mobileMenuToggle?.focus({ preventScroll: true });
  }
}
bind('mobile-menu-toggle', 'click', () => setMobileNavigation(!sidebar?.classList.contains('is-open')));
bind('mobile-nav-backdrop', 'click', () => setMobileNavigation(false));
document.querySelectorAll('.sidebar .nav-link').forEach((link) => link.addEventListener('click', () => {
  const target = link.hash ? document.querySelector(link.hash) : null;
  if (target) setMobileView(link.hash.slice(1));
  setMobileNavigation(false, false);
  if (target && window.innerWidth <= 980) {
    target.setAttribute('tabindex', '-1');
    window.requestAnimationFrame(() => target.focus({ preventScroll: true }));
  }
}));
sidebar.querySelector('.brand')?.addEventListener('click', () => {
  setMobileView('command-centre');
  setMobileNavigation(false, false);
  if (window.innerWidth <= 760) {
    const home = $('command-centre');
    home?.setAttribute('tabindex', '-1');
    window.requestAnimationFrame(() => home?.focus({ preventScroll: true }));
  }
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && sidebar?.classList.contains('is-open')) {
    event.preventDefault();
    setMobileNavigation(false);
    return;
  }
  if (event.key === 'Tab' && sidebar?.classList.contains('is-open')) {
    const focusable = [...sidebar.querySelectorAll('a[href], button:not([disabled])')]
      .filter((element) => element.getClientRects().length > 0);
    if (!focusable.length) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable.at(-1);
    if (event.shiftKey && (document.activeElement === first || !sidebar.contains(document.activeElement))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (document.activeElement === last || !sidebar.contains(document.activeElement))) {
      event.preventDefault();
      first.focus();
    }
  }
});
let lastViewportWidth = window.innerWidth;
window.addEventListener('resize', () => {
  const viewportWidth = window.innerWidth;
  if (viewportWidth === lastViewportWidth) return;
  lastViewportWidth = viewportWidth;
  setMobileView(document.body.dataset.mobileView || 'command-centre');
  const focusInSidebar = sidebar?.contains(document.activeElement) === true;
  setMobileNavigation(false, false);
  if (window.innerWidth <= 980 && focusInSidebar) mobileMenuToggle?.focus({ preventScroll: true });
});
setMobileNavigation(false);
setMobileView('command-centre');

/* Keep sidebar state aligned with the section currently in view. */
const desktopNavLinks = [...document.querySelectorAll('.side-nav a[href^="#"]')];
function setDesktopNavActive(targetId) {
  desktopNavLinks.forEach((link) => link.classList.toggle('active', link.getAttribute('href') === `#${targetId}`));
}
function activateCommandCentreAtTop() {
  if (window.innerWidth > 760 && window.scrollY < 80) {
    setDesktopNavActive('command-centre');
    return true;
  }
  return false;
}
let desktopNavScrollFrame = 0;
function onDesktopNavScroll() {
  if (desktopNavScrollFrame) return;
  desktopNavScrollFrame = window.requestAnimationFrame(() => {
    desktopNavScrollFrame = 0;
    activateCommandCentreAtTop();
  });
}
window.addEventListener('scroll', onDesktopNavScroll, { passive: true });
activateCommandCentreAtTop();
if ('IntersectionObserver' in window) {
  const targets = desktopNavLinks.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);
  const observer = new IntersectionObserver((entries) => {
    if (window.innerWidth <= 760) return;
    if (activateCommandCentreAtTop()) return;
    const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (!visible) return;
    setDesktopNavActive(visible.target.id);
  }, { rootMargin: '-20% 0px -65% 0px', threshold: [0, .15, .35] });
  targets.forEach((target) => observer.observe(target));
}

/* Portable JSON backup: only the app's own, known local keys are exported or restored. */
const backupKeys = BACKUP_KEYS;
bind('export-data', 'click', () => {
  const payload = { app: 'J.A.R.V.I.S.', version: 2, exportedAt: new Date().toISOString(), data: {} };
  backupKeys.forEach((key) => { const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`); if (raw !== null) { try { payload.data[key] = JSON.parse(raw); } catch { /* ignore corrupt key */ } } });
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = `jarvis-backup-${localDateKey()}.json`; a.style.display = 'none';
  document.body.append(a); a.click(); a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_500); showToast('Your local backup has been exported.');
});
bind('import-data-trigger', 'click', () => $('import-data-file')?.click());
bind('import-data-file', 'change', async (event) => {
  const file = event.target.files?.[0]; if (!file) return;
  if (file.size > 1_500_000) { showToast('Backup file is too large. Maximum size is 1.5 MB.'); event.target.value = ''; return; }
  try {
    const payload = JSON.parse(await file.text());
    if (payload?.app !== 'J.A.R.V.I.S.' || !payload.data || typeof payload.data !== 'object' || Array.isArray(payload.data)) throw new Error('This is not a J.A.R.V.I.S. backup.');
    if (!window.confirm('Restore this backup? Existing J.A.R.V.I.S. data on this device will be replaced.')) { event.target.value = ''; return; }
    const data = payload.data;
    const replaceSharedMemories = backupHasMemoriesArray(data)
      ? window.confirm(REPLACE_SHARED_MEMORIES_CONFIRM)
      : false;
    const memoryPlan = planBackupMemorySync(data, { replaceConfirmed: replaceSharedMemories });
    const values = {};
    if (memoryPlan.sync) {
      const incomingMemories = cleanMemories(memoryPlan.memories);
      values.memories = memoryPlan.replace
        ? incomingMemories
        : mergeMemoriesByIdOrText(cleanMemories(storage.get('memories', [])), incomingMemories);
    }
    if (Array.isArray(data.tasks)) values.tasks = cleanTasks(data.tasks);
    if (Array.isArray(data.transactions)) values.transactions = cleanTransactions(data.transactions);
    if (Array.isArray(data.reminders)) values.reminders = cleanReminders(data.reminders);
    if (Array.isArray(data.notes)) values.notes = cleanNotes(data.notes);
    if (Array.isArray(data.goals)) values.goals = cleanGoals(data.goals);
    if (Array.isArray(data.habits)) values.habits = cleanHabits(data.habits);
    if (Array.isArray(data.journal)) values.journal = cleanJournal(data.journal);
    if (Array.isArray(data.focusSessions)) values.focusSessions = cleanFocusSessions(data.focusSessions);
    if (Array.isArray(data.conversationHistory)) values.conversationHistory = cleanConversationHistory(data.conversationHistory);
    if (typeof data.speakReplies === 'boolean') values.speakReplies = data.speakReplies;
    if (data.theme === 'light' || data.theme === 'dark') values.theme = data.theme;
    if (typeof data.voiceLanguage === 'string') values.voiceLanguage = cleanVoiceLanguage(data.voiceLanguage);
    if (typeof data.voiceName === 'string') values.voiceName = data.voiceName.trim().slice(0, 180);
    if (data.voiceRate !== undefined) values.voiceRate = clampSpeechRate(data.voiceRate);
    if (data.voicePitch !== undefined) values.voicePitch = clampSpeechPitch(data.voicePitch);
    const restoredFocusTimer = cleanFocusTimer(data.focusTimer);
    if (restoredFocusTimer) values.focusTimer = restoredFocusTimer;
    const preservedMemories = memoryPlan.sync ? null : storage.get('memories', null);
    const restored = restoreBackupValues(values, {
      storage: localStorage,
      clearBackupKeys: () => clearBackupKeys(localStorage),
      set: (key, value) => storage.set(key, value)
    });
    if (!restored) {
      showToast('Could not restore this backup. Check available browser storage.', 'error');
      return;
    }
    if (!memoryPlan.sync && preservedMemories !== null) storage.set('memories', preservedMemories);
    if (memoryPlan.sync) {
      const memoriesSynced = await syncRestoredMemories(values.memories, { replace: memoryPlan.replace });
      if (!memoriesSynced) return;
    }
    showToast('Backup restored. Reloading your workspace…', 'success');
    window.setTimeout(() => window.location.reload(), 700);
  } catch (error) { showToast(error?.message || 'Could not read this backup.'); }
  finally { event.target.value = ''; }
});
bind('clear-data', 'click', () => {
  void clearAllLocalData();
});

applyLocalConversationFallback();
void syncChatAccessFromHealth();
renderMemories(); renderNotes(); renderGoals(); renderHabits(); renderJournal(); renderFocus();
window.addEventListener('pagehide', () => { if (focusActive) { focusRemaining = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000)); persistFocus(); } stopFocusInterval(); });
window.addEventListener('pageshow', () => {
  startReminderChecks();
  if (!focusActive) return;
  focusRemaining = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000));
  stopFocusInterval();
  if (focusRemaining <= 0) {
    finishFocus();
    return;
  }
  focusInterval = window.setInterval(tickFocus, 250);
  tickFocus();
});
