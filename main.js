import { commandPrompts } from './commands.js';
import { getSpeechTranscript, isStopSpeechCommand } from './voice-utils.js';
import { inferMemoryCategory, MEMORY_CATEGORIES, parseRememberCommand, selectRelevantMemories } from './memory-utils.js';
import { appendConversationTurn, cleanConversationHistory } from './conversation-utils.js';

/* J.A.R.V.I.S. dashboard controller
 * Keeps the existing HTML contract while making storage, forms, chat,
 * voice input, reminders, and calendar export more defensive.
 */

const $ = (id) => document.getElementById(id);
const STORAGE_PREFIX = 'jarvis_';
const MAX_MEMORIES = 200;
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
let chatPending = false;
let conversationHistory = cleanConversationHistory(storage.get('conversationHistory', []));
let sessionTokenUsage = 0;
const savedVoiceLanguage = storage.get('voiceLanguage', 'en-GB');
let voiceLanguage = ['en-GB', 'de-DE', 'ar-SA', 'so-SO'].includes(savedVoiceLanguage) ? savedVoiceLanguage : 'en-GB';
let browserVoiceURI = storage.get('browserVoiceURI', '');
const savedSpeechRate = Number(storage.get('speechRate', 0.94));
let speechRate = Number.isFinite(savedSpeechRate) ? Math.min(1.2, Math.max(0.8, savedSpeechRate)) : 0.94;
let speechGeneration = 0;
let speechRequestController = null;
let speechActivityGeneration = 0;
let speechOutputActive = false;
let speechAudioContext = null;
let currentSpeechSource = null;
let currentSpeechElement = null;
let currentSpeechUrl = '';
let recognition = null;
let interruptionRecognition = null;
let interruptionStartTimer = null;
let voiceInputPending = false;
let voiceSessionActive = false;
let voiceRestartTimer = null;
let reminderTimer = null;
let assistantModeTimer = null;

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

function isResearchRequest(message) {
  return /\b(research|look\s*up|search|find\s+(?:out|sources|information)|latest|current\s+(?:news|price|version|information)|compare\s+(?:sources|studies|products)|what\s+happened\s+today)\b/i.test(message);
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

function renderResponse(message, sources = []) {
  const element = $('response');
  if (!element) return;
  const text = String(message ?? '');
  element.replaceChildren();
  const linkPattern = /\[([^\]]{1,180})\]\((https:\/\/[^)\s]+)\)/g;
  let cursor = 0;
  let match;
  while ((match = linkPattern.exec(text))) {
    element.append(document.createTextNode(text.slice(cursor, match.index)));
    const href = safeExternalUrl(match[2]);
    if (href) {
      const link = document.createElement('a');
      link.href = href;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = match[1];
      element.append(link);
    } else {
      element.append(document.createTextNode(match[0]));
    }
    cursor = linkPattern.lastIndex;
  }
  element.append(document.createTextNode(text.slice(cursor)));

  const validSources = Array.isArray(sources)
    ? sources.map((source) => ({ title: asText(source?.title, 180), url: safeExternalUrl(source?.url) }))
        .filter((source) => source.url).slice(0, 6)
    : [];
  if (validSources.length) {
    const block = document.createElement('span');
    block.className = 'response-sources';
    block.append(document.createTextNode('\n\nSources: '));
    validSources.forEach((source, index) => {
      if (index) block.append(document.createTextNode(' · '));
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      link.textContent = source.title || new URL(source.url).hostname;
      block.append(link);
    });
    element.append(block);
  }
}

function unlockSpeechAudio() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) return Promise.resolve(false);
  try {
    if (!speechAudioContext || speechAudioContext.state === 'closed') speechAudioContext = new AudioContextClass();
    // Calling resume synchronously inside a real tap preserves iOS Safari's user activation.
    const resumed = speechAudioContext.state === 'suspended' ? speechAudioContext.resume() : Promise.resolve();
    return Promise.resolve(resumed).then(() => {
      if (speechAudioContext.state !== 'running') return false;
      const buffer = speechAudioContext.createBuffer(1, 1, speechAudioContext.sampleRate);
      const source = speechAudioContext.createBufferSource();
      source.buffer = buffer;
      source.connect(speechAudioContext.destination);
      source.start(0);
      return true;
    }).catch((error) => { console.warn('Audio output could not be unlocked.', error); return false; });
  } catch (error) {
    console.warn('Audio output could not be prepared.', error);
    return Promise.resolve(false);
  }
}

function respond(message, options = {}) {
  const text = String(message ?? '').trim();
  if (!text) return Promise.resolve(false);

  lastReply = text;
  renderResponse(text, options.sources);
  if (speakReplies && options.speak !== false) return speak(text);
  if (!options.preserveMode) {
    setAssistantMode('responding');
    returnToIdle(1_100);
  }
  return Promise.resolve(false);
}

function speechText(message) {
  return String(message ?? '')
    .replace(/```[\s\S]*?```/g, ' code omitted ')
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[`*_#>]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 3_500);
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
  if (!speechOutputActive || !voiceSessionActive || recognition || interruptionRecognition) return;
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
      if (interruptionRecognition !== activeRecognition || !speechOutputActive) return;
      const transcript = getSpeechTranscript(event.results);
      if (!isStopSpeechCommand(transcript)) return;
      setText('voice-transcript', 'VOICE COMMAND · STOPPING SPEECH');
      cancelSpeechPlayback();
      setAssistantMode('listening', 'VOICE OUTPUT STOPPED · LISTENING');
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
      if (!speechOutputActive || !voiceSessionActive) return;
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
  stopSpeechInterruptionListener();
  speechRequestController?.abort();
  speechRequestController = null;
  if (currentSpeechSource) { try { currentSpeechSource.stop(); } catch {} currentSpeechSource = null; }
  if (currentSpeechElement) { currentSpeechElement.pause(); currentSpeechElement.removeAttribute('src'); currentSpeechElement.load?.(); currentSpeechElement = null; }
  if (currentSpeechUrl) { URL.revokeObjectURL(currentSpeechUrl); currentSpeechUrl = ''; }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  updateVoiceButton();
}

async function speak(message) {
  const spoken = speechText(message);
  if (!spoken || !speakReplies) return false;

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
      speechRequestController = null;
      updateVoiceButton();
    }
  }
}

async function playSpeechMedia(audioBlob, generation) {
  let audio = null;
  try {
    currentSpeechUrl = URL.createObjectURL(audioBlob);
    audio = new Audio(currentSpeechUrl);
    currentSpeechElement = audio;
    audio.preload = 'auto';
    audio.onplay = () => {
      if (generation !== speechGeneration) return;
      setAssistantMode('speaking');
      scheduleSpeechInterruptionListener();
    };
    const playback = new Promise((resolve) => {
      let settled = false;
      const finish = (played) => {
        if (settled) return;
        settled = true;
        const isCurrent = generation === speechGeneration;
        if (isCurrent) {
          currentSpeechElement = null;
          if (currentSpeechUrl) URL.revokeObjectURL(currentSpeechUrl);
          currentSpeechUrl = '';
          if (!played) setAssistantMode('idle');
        }
        resolve(played && isCurrent);
      };
      audio.onended = () => finish(true);
      audio.onerror = () => finish(false);
      audio.onpause = () => {
        if (generation !== speechGeneration) finish(false);
      };
    });
    await audio.play();
    if (await playback) {
      setAssistantMode('idle');
      return true;
    }
    return false;
  } catch (error) {
    if (generation !== speechGeneration) return false;
    console.warn('J.A.R.V.I.S. media playback failed.', error);
    if (currentSpeechElement === audio) {
      currentSpeechElement = null;
      if (currentSpeechUrl) URL.revokeObjectURL(currentSpeechUrl);
      currentSpeechUrl = '';
    }
    return false;
  }
}

async function playSpeech(spoken) {
  const generation = ++speechGeneration;
  speechRequestController = new AbortController();

  let audioBlob = null;
  try {
    const response = await fetch('/api/tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: spoken }), signal: speechRequestController.signal
    });
    if (!response.ok) throw new Error(`Speech service returned ${response.status}.`);
    audioBlob = await response.blob();
    if (generation !== speechGeneration) return false;
    if (!audioBlob.size || !audioBlob.type.startsWith('audio/')) throw new Error('Speech service returned invalid audio.');
  } catch (error) {
    if (generation !== speechGeneration || error?.name === 'AbortError') return false;
    console.warn('J.A.R.V.I.S. premium speech request failed; using browser speech.', error);
    showToast('ElevenLabs voice is unavailable. Using browser speech instead.');
  }

  if (audioBlob && generation === speechGeneration && voiceSessionActive) {
    if (await playSpeechMedia(audioBlob, generation)) return true;
    if (generation !== speechGeneration) return false;
  }

  if (audioBlob && generation === speechGeneration) {
    // First choice: a context primed directly by the user's microphone/send tap.
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!speechAudioContext && AudioContextClass) speechAudioContext = new AudioContextClass();
      if (speechAudioContext) {
        if (speechAudioContext.state === 'suspended') await speechAudioContext.resume();
        if (speechAudioContext.state !== 'running') throw new Error(`AudioContext is ${speechAudioContext.state}.`);
        const bytes = await audioBlob.arrayBuffer();
        const audioBuffer = await speechAudioContext.decodeAudioData(bytes);
        if (generation !== speechGeneration) return false;
        const source = speechAudioContext.createBufferSource();
        source.buffer = audioBuffer;
        source.connect(speechAudioContext.destination);
        currentSpeechSource = source;
        const playback = new Promise((resolve) => {
          source.onended = () => {
            const isCurrent = generation === speechGeneration;
            if (isCurrent) { currentSpeechSource = null; setAssistantMode('idle'); }
            resolve(isCurrent);
          };
          source.start(0);
          setAssistantMode('speaking');
          scheduleSpeechInterruptionListener();
        });
        return await playback;
      }
      throw new Error('Web Audio is not supported.');
    } catch (error) {
      if (generation !== speechGeneration) return false;
      console.warn('J.A.R.V.I.S. Web Audio playback failed; trying media playback.', error);
    }

    // Let the browser decode MP3 independently if Web Audio cannot play it.
    if (await playSpeechMedia(audioBlob, generation)) return true;
    if (generation !== speechGeneration) return false;
  }

  // Final choice: the operating system's speech engine.
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    setText('assistant-activity', 'VOICE OUTPUT IS NOT SUPPORTED BY THIS BROWSER');
    return false;
  }
  try {
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = voiceLanguage; utterance.rate = speechRate; utterance.pitch = 0.92;
    const voices = window.speechSynthesis.getVoices();
    const languagePrefix = voiceLanguage.split('-')[0].toLowerCase();
    const preferredVoice = voices.find((voice) => voice.voiceURI === browserVoiceURI)
      || voices.find((voice) => voice.lang.toLowerCase() === voiceLanguage.toLowerCase())
      || voices.find((voice) => voice.lang.toLowerCase().startsWith(`${languagePrefix}-`));
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.onstart = () => {
      if (generation !== speechGeneration) return;
      setAssistantMode('speaking');
      scheduleSpeechInterruptionListener();
    };
    return await new Promise((resolve) => {
      utterance.onend = () => {
        const isCurrent = generation === speechGeneration;
        if (isCurrent) setAssistantMode('idle');
        resolve(isCurrent);
      };
      utterance.onerror = () => {
        const isCurrent = generation === speechGeneration;
        if (isCurrent) setAssistantMode('idle');
        resolve(false);
      };
      window.speechSynthesis.speak(utterance);
    });
  } catch (error) {
    console.warn('J.A.R.V.I.S. browser speech fallback failed.', error);
    setAssistantMode('responding', 'VOICE OUTPUT COULD NOT START');
    return false;
  }
}


function setChatBusy(busy) {
  chatPending = Boolean(busy);
  const form = $('chat-form');
  const input = $('message');
  const send = form?.querySelector('button[type="submit"]');
  const mic = $('mic-button');
  if (form) form.setAttribute('aria-busy', String(chatPending));
  if (input) input.disabled = chatPending;
  if (send) {
    send.disabled = chatPending;
    send.setAttribute('aria-label', chatPending ? 'J.A.R.V.I.S. is responding' : 'Send message');
  }
  if (mic) {
    mic.disabled = chatPending && !voiceSessionActive && !speechOutputActive;
    mic.setAttribute('aria-busy', String(chatPending));
  }
}

async function talk(message) {
  const prompt = asText(message, 4_000);
  if (!prompt || chatPending) return;

  const memoryCommand = parseRememberCommand(prompt);
  if (memoryCommand?.matched) {
    if (!memoryCommand.content) {
      respond('Certainly, Sir. What would you like me to remember?');
      return;
    }
    const canonical = memoryCommand.content.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    if (state.memories.some((item) => item.text.toLocaleLowerCase().replace(/\s+/g, ' ').trim() === canonical)) {
      respond('That is already in your memory vault, Sir.');
      return;
    }
    if (state.memories.length >= MAX_MEMORIES) {
      respond('Your memory vault is full. Remove an older entry before saving another, Sir.');
      return;
    }
    const nextMemories = [...state.memories, {
      id: createId(),
      text: memoryCommand.content,
      category: inferMemoryCategory(memoryCommand.content),
      pinned: false,
      createdAt: Date.now()
    }];
    if (!storage.set('memories', nextMemories)) {
      respond('I could not save that memory in this browser. No save has been confirmed, Sir.');
      return;
    }
    state.memories = cleanMemories(nextMemories);
    setText('memory-stat', String(state.memories.length));
    renderMemories();
    respond('Saved to your J.A.R.V.I.S. memory vault on this browser, Sir. It will remain available here on future visits. Cloud synchronisation is not enabled yet.');
    return;
  }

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

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);

  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: prompt,
        memories: selectRelevantMemories(state.memories, prompt, 10),
        history: conversationHistory.slice(-8)
      }),
      signal: controller.signal
    });

    let data = {};
    try {
      data = await response.json();
    } catch {
      throw new Error('The chat service returned an unreadable response.');
    }

    if (!response.ok) {
      const serverMessage = typeof data.reply === 'string' ? data.reply : '';
      throw new Error(serverMessage || `The chat service returned error ${response.status}.`);
    }

    const reply = typeof data.reply === 'string' ? data.reply.trim() : '';
    const finalReply = reply || 'I received an empty response from the chat service. Please try again.';
    updateTokenUsage(data.usage);
    conversationHistory = appendConversationTurn(conversationHistory, prompt, finalReply);
    storage.set('conversationHistory', conversationHistory);
    if (voiceSessionActive) await respond(finalReply, { sources: data.sources });
    else respond(finalReply, { sources: data.sources });
  } catch (error) {
    if (error?.name === 'AbortError') {
      if (voiceSessionActive) await respond('The request took too long and was stopped. Please try again.');
      else respond('The request took too long and was stopped. Please try again.');
    } else {
      console.error('J.A.R.V.I.S. chat request failed.', error);
      const failureReply = `I’m afraid I could not reach the chat service. ${error?.message || 'Check your connection and try again.'}`;
      if (voiceSessionActive) await respond(failureReply);
      else respond(failureReply);
      setAssistantMode('error');
      returnToIdle(3_500);
    }
  } finally {
    window.clearTimeout(timeout);
    setChatBusy(false);
  }
}

bind('chat-form', 'submit', (event) => {
  event.preventDefault();
  void unlockSpeechAudio();
  const input = $('message');
  const message = input?.value ?? '';
  if (!message.trim() || chatPending) return;
  if (input) input.value = '';
  void talk(message);
});

document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => { void unlockSpeechAudio(); void talk(button.dataset.prompt ?? ''); });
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

  const canonical = value.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
  if (state.memories.some((memory) => memory.text.toLocaleLowerCase().replace(/\s+/g, ' ').trim() === canonical)) {
    respond('That is already in your memory vault, Sir.');
    return;
  }
  const previous = state.memories;
  state.memories = [...previous, {
    id: createId(),
    text: value,
    category: MEMORY_CATEGORIES.includes($('memory-category')?.value)
      ? $('memory-category').value
      : inferMemoryCategory(value),
    pinned: false,
    createdAt: Date.now()
  }];
  if (!saveState('memories')) { state.memories = previous; renderMemories(); return; }
  if (input) input.value = '';
  setText('memory-stat', String(state.memories.length));
  renderMemories();
});

bind('memory-list', 'click', (event) => {
  const button = event.target.closest?.('button[data-memory-action]');
  if (!button) return;
  const memory = state.memories.find((item) => item.id === button.dataset.memoryId);
  if (!memory) return;
  const previous = state.memories;
  if (button.dataset.memoryAction === 'pin') {
    state.memories = state.memories.map((item) => item.id === memory.id ? { ...item, pinned: !item.pinned } : item);
  } else if (button.dataset.memoryAction === 'edit') {
    const updated = window.prompt('Edit this saved memory:', memory.text);
    if (updated === null) return;
    const text = asText(updated, 300);
    if (!text) {
      respond('A memory cannot be empty, Sir.');
      return;
    }
    const canonical = text.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
    if (state.memories.some((item) => item.id !== memory.id && item.text.toLocaleLowerCase().replace(/\s+/g, ' ').trim() === canonical)) {
      respond('That memory is already saved, Sir.');
      return;
    }
    state.memories = state.memories.map((item) => item.id === memory.id
      ? { ...item, text, category: inferMemoryCategory(text), createdAt: Date.now() }
      : item);
  } else if (button.dataset.memoryAction === 'remove') {
    state.memories = state.memories.filter((item) => item.id !== memory.id);
  } else return;
  if (!saveState('memories')) state.memories = previous;
  setText('memory-stat', String(state.memories.length));
  renderMemories();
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

function renderBrowserVoices() {
  const select = $('browser-voice');
  if (!select || !('speechSynthesis' in window)) return;
  const current = browserVoiceURI;
  const voices = window.speechSynthesis.getVoices();
  select.replaceChildren();
  const automatic = document.createElement('option'); automatic.value = ''; automatic.textContent = 'Automatic for selected language'; select.append(automatic);
  voices.forEach((voice) => {
    const option = document.createElement('option'); option.value = voice.voiceURI;
    option.textContent = `${voice.name} · ${voice.lang}`; select.append(option);
  });
  select.value = voices.some((voice) => voice.voiceURI === current) ? current : '';
}

const browserVoiceSelect = $('browser-voice');
if (browserVoiceSelect) {
  renderBrowserVoices();
  if ('speechSynthesis' in window) window.speechSynthesis.addEventListener?.('voiceschanged', renderBrowserVoices);
  browserVoiceSelect.addEventListener('change', () => {
    browserVoiceURI = browserVoiceSelect.value;
    storage.set('browserVoiceURI', browserVoiceURI);
  });
}
const speechRateControl = $('speech-rate');
if (speechRateControl) {
  speechRateControl.value = String(speechRate);
  setText('speech-rate-value', `${speechRate.toFixed(2)}×`);
  speechRateControl.addEventListener('input', () => {
    const next = Number(speechRateControl.value);
    if (!Number.isFinite(next)) return;
    speechRate = Math.min(1.2, Math.max(0.8, next));
    storage.set('speechRate', speechRate);
    setText('speech-rate-value', `${speechRate.toFixed(2)}×`);
  });
}

const voiceLanguageSelect = $('voice-language');
if (voiceLanguageSelect) {
  voiceLanguageSelect.value = voiceLanguage;
  voiceLanguageSelect.addEventListener('change', () => {
    const nextLanguage = voiceLanguageSelect.value;
    if (!['en-GB', 'de-DE', 'ar-SA', 'so-SO'].includes(nextLanguage)) return;
    voiceLanguage = nextLanguage; storage.set('voiceLanguage', voiceLanguage);
    setText('assistant-activity', `VOICE LANGUAGE · ${voiceLanguage}`);
  });
}

bind('clear-conversation', 'click', () => {
  if (!window.confirm('Clear saved conversation context on this device?')) return;
  conversationHistory = [];
  if (storage.set('conversationHistory', [])) respond('Conversation context cleared from this device.', { speak: false });
  else respond('I could not clear the saved conversation context. Please check browser storage.', { speak: false });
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
  speak(lastReply);
});

function updateVoiceButton() {
  const button = $('mic-button');
  if (!button) return;
  const stoppingSpeech = speechOutputActive && !voiceSessionActive;
  const stopping = voiceSessionActive || stoppingSpeech;
  setText('mic-button', stopping ? 'STOP' : 'MIC');
  button.setAttribute('aria-pressed', String(stopping));
  button.setAttribute('aria-label', voiceSessionActive
    ? 'Stop voice conversation'
    : stoppingSpeech ? 'Stop speech playback' : 'Start voice conversation');
  button.title = voiceSessionActive
    ? 'Stop voice conversation'
    : stoppingSpeech ? 'Stop speech playback' : 'Start voice conversation';
  button.disabled = chatPending && !voiceSessionActive && !speechOutputActive;
}

function scheduleVoiceRestart(delay = 350) {
  if (!voiceSessionActive || chatPending || recognition) return;
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = window.setTimeout(() => {
    voiceRestartTimer = null;
    startVoiceRecognition();
  }, delay);
}

function stopVoiceSession() {
  voiceSessionActive = false;
  voiceInputPending = false;
  cancelSpeechPlayback();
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
  if (!voiceSessionActive || recognition || chatPending) return;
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
    const messageInput = $('message');
    if (messageInput) messageInput.value = '';
    setText('voice-transcript', 'LISTENING · SPEAK WHEN READY');
    voiceInputPending = true;
    updateVoiceButton();

    activeRecognition.onstart = () => {
      if (recognition !== activeRecognition) return;
      updateVoiceButton();
      setAssistantMode('listening');
    };

    activeRecognition.onresult = (event) => {
      if (recognition !== activeRecognition) return;
      const transcript = getSpeechTranscript(event.results);
      if (transcript && messageInput) messageInput.value = transcript;
      setText('voice-transcript', transcript ? `LIVE TRANSCRIPT · ${transcript}` : 'LISTENING · SPEAK WHEN READY');
    };

    activeRecognition.onerror = (event) => {
      if (recognition !== activeRecognition) return;
      const error = event.error || 'unknown';
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        stopVoiceSession();
        respond('Microphone access is blocked. Allow microphone access for this website in iPhone Settings, then start a new voice session.');
      } else if (error === 'no-speech') {
        setAssistantMode('listening', 'NO SPEECH DETECTED · LISTENING AGAIN');
      } else if (error !== 'aborted') {
        setAssistantMode('responding', 'VOICE INPUT INTERRUPTED · RESTARTING');
      }
      // For recoverable errors, onend below restarts the recognizer automatically.
    };

    activeRecognition.onend = () => {
      if (recognition !== activeRecognition) return;
      recognition = null;
      const transcript = messageInput?.value?.trim() || '';
      if (transcript) setText('voice-transcript', `HEARD · ${transcript}`);
      voiceInputPending = false;
      updateVoiceButton();

      if (!voiceSessionActive) {
        if (!chatPending) setAssistantMode('idle');
        return;
      }

      if (transcript) {
        if (messageInput) messageInput.value = '';
        setAssistantMode('thinking', 'PROCESSING YOUR VOICE REQUEST');
        void talk(transcript).finally(() => scheduleVoiceRestart(450));
      } else {
        scheduleVoiceRestart(300);
      }
    };

    activeRecognition.start();
  } catch (error) {
    recognition = null;
    voiceInputPending = false;
    console.warn('J.A.R.V.I.S. could not start voice recognition.', error);
    stopVoiceSession();
    respond('I could not start the microphone. Check Safari microphone permission and try again.');
  }
}

bind('mic-button', 'click', () => {
  void unlockSpeechAudio();
  if (voiceSessionActive) {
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
bind('message', 'blur', () => {
  if (!chatPending && !recognition) setAssistantMode('idle');
});

window.addEventListener('pagehide', () => {
  if (reminderTimer !== null) window.clearInterval(reminderTimer);
  voiceSessionActive = false;
  voiceInputPending = false;
  if (voiceRestartTimer !== null) window.clearTimeout(voiceRestartTimer);
  voiceRestartTimer = null;
  if (recognition) {
    const activeRecognition = recognition;
    recognition = null;
    activeRecognition.stop();
  }
  cancelSpeechPlayback();
});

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
  notes: (Array.isArray(storage.get('notes', [])) ? storage.get('notes', []) : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: asText(x.id, 100) || createId(), title: asText(x.title, 70), body: asText(x.body, 1_200), createdAt: Number(x.createdAt) || Date.now(), pinned: x.pinned === true })).slice(-250),
  goals: (Array.isArray(storage.get('goals', [])) ? storage.get('goals', []) : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: asText(x.id, 100) || createId(), title: asText(x.title, 90), progress: Math.max(0, Math.min(100, Number(x.progress) || 0)), createdAt: Number(x.createdAt) || Date.now() })).filter((x) => x.title).slice(-100),
  habits: (Array.isArray(storage.get('habits', [])) ? storage.get('habits', []) : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: asText(x.id, 100) || createId(), title: asText(x.title, 70), completedDates: Array.isArray(x.completedDates) ? x.completedDates.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(-370) : [], createdAt: Number(x.createdAt) || Date.now() })).filter((x) => x.title).slice(-100),
  journal: (Array.isArray(storage.get('journal', [])) ? storage.get('journal', []) : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: asText(x.id, 100) || createId(), date: asText(x.date, 20), text: asText(x.text, 4_000), createdAt: Number(x.createdAt) || Date.now() })).filter((x) => x.text).slice(-365),
  focusSessions: (Array.isArray(storage.get('focusSessions', [])) ? storage.get('focusSessions', []) : []).filter((x) => x && typeof x === 'object').map((x) => ({ id: asText(x.id, 100) || createId(), date: asText(x.date, 20), minutes: Math.max(1, Math.min(180, Number(x.minutes) || 25)), completedAt: Number(x.completedAt) || Date.now() })).slice(-500)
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
  $('command-library')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('command-search')?.focus({ preventScroll: true });
});
document.addEventListener('keydown', (event) => {
  const target = event.target;
  const typing = target instanceof HTMLElement && (target.isContentEditable || ['INPUT','TEXTAREA','SELECT'].includes(target.tagName));
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault(); $('command-library')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); $('command-search')?.focus({ preventScroll: true });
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
window.addEventListener('resize', () => {
  setMobileView(document.body.dataset.mobileView || 'command-centre');
  const focusInSidebar = sidebar?.contains(document.activeElement) === true;
  setMobileNavigation(false, false);
  if (window.innerWidth <= 980 && focusInSidebar) mobileMenuToggle?.focus({ preventScroll: true });
});
setMobileNavigation(false);
setMobileView('command-centre');

/* Keep sidebar state aligned with the section currently in view. */
if ('IntersectionObserver' in window) {
  const navLinks = [...document.querySelectorAll('.side-nav a[href^="#"]')];
  const targets = navLinks.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);
  const observer = new IntersectionObserver((entries) => {
    if (window.innerWidth <= 760) return;
    const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (!visible) return;
    navLinks.forEach((link) => link.classList.toggle('active', link.getAttribute('href') === `#${visible.target.id}`));
  }, { rootMargin: '-20% 0px -65% 0px', threshold: [0, .15, .35] });
  targets.forEach((target) => observer.observe(target));
}

/* Portable JSON backup: only the app's own, known local keys are exported or restored. */
const backupKeys = ['memories','tasks','transactions','reminders','speakReplies','notes','goals','habits','journal','focusSessions','focusTimer','theme'];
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
    if (Array.isArray(data.memories)) storage.set('memories', cleanMemories(data.memories));
    if (Array.isArray(data.tasks)) storage.set('tasks', cleanTasks(data.tasks));
    if (Array.isArray(data.transactions)) storage.set('transactions', cleanTransactions(data.transactions));
    if (Array.isArray(data.reminders)) storage.set('reminders', cleanReminders(data.reminders));
    for (const key of ['notes','goals','habits','journal','focusSessions']) {
      if (Array.isArray(data[key])) storage.set(key, data[key].filter((x) => x && typeof x === 'object').slice(-500));
    }
    if (typeof data.speakReplies === 'boolean') storage.set('speakReplies', data.speakReplies);
    if (data.theme === 'light' || data.theme === 'dark') storage.set('theme', data.theme);
    if (data.focusTimer && typeof data.focusTimer === 'object') {
      const minutes = Math.max(1, Math.min(180, Number(data.focusTimer.minutes) || 25));
      const remaining = Math.max(0, Math.min(minutes * 60, Number(data.focusTimer.remaining) || 0));
      const endsAt = Number(data.focusTimer.endsAt);
      storage.set('focusTimer', { minutes, remaining, endsAt: Number.isFinite(endsAt) && endsAt > Date.now() ? endsAt : 0 });
    }
    showToast('Backup restored. Reloading your workspace…', 'success');
    window.setTimeout(() => window.location.reload(), 700);
  } catch (error) { showToast(error?.message || 'Could not read this backup.'); }
  finally { event.target.value = ''; }
});
bind('clear-data', 'click', () => {
  if (!window.confirm('Clear all J.A.R.V.I.S. data stored in this browser? This cannot be undone. Export a backup first if you need one.')) return;
  for (const key of backupKeys) localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
  showToast('Local J.A.R.V.I.S. data cleared. Reloading…'); window.setTimeout(() => window.location.reload(), 700);
});

renderMemories(); renderNotes(); renderGoals(); renderHabits(); renderJournal(); renderFocus();
window.addEventListener('pagehide', () => { if (focusActive) { focusRemaining = Math.max(0, Math.ceil((focusEndsAt - Date.now()) / 1000)); persistFocus(); } stopFocusInterval(); });
