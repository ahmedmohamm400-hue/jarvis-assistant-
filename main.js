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
  ? value.map((item) => asText(item, 300)).filter(Boolean).slice(-MAX_MEMORIES)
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
let conversationHistory = [];
let speechGeneration = 0;
let recognition = null;
let voiceInputPending = false;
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

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = String(value);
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

function respond(message, options = {}) {
  const text = String(message ?? '').trim();
  if (!text) return;

  lastReply = text;
  renderResponse(text, options.sources);
  if (speakReplies && options.speak !== false) speak(text);
  else if (!options.preserveMode) {
    setAssistantMode('responding');
    returnToIdle(1_100);
  }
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

function speak(message) {
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    setText('assistant-activity', 'SPEECH OUTPUT IS NOT SUPPORTED BY THIS BROWSER');
    return false;
  }
  const spoken = speechText(message);
  if (!spoken) return false;

  try {
    const generation = ++speechGeneration;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(spoken);
    utterance.lang = 'en-GB';
    utterance.rate = 0.96;
    utterance.pitch = 0.96;
    const voices = window.speechSynthesis.getVoices();
    const preferredVoice = voices.find((voice) => /^en-GB$/i.test(voice.lang))
      || voices.find((voice) => /^en/i.test(voice.lang));
    if (preferredVoice) utterance.voice = preferredVoice;
    utterance.onstart = () => {
      if (generation === speechGeneration) setAssistantMode('speaking');
    };
    utterance.onend = () => {
      if (generation === speechGeneration) setAssistantMode('idle');
    };
    utterance.onerror = () => {
      if (generation === speechGeneration) setAssistantMode('idle');
    };
    window.speechSynthesis.speak(utterance);
    return true;
  } catch (error) {
    console.warn('J.A.R.V.I.S. speech output failed.', error);
    setAssistantMode('responding', 'VOICE OUTPUT COULD NOT START');
    return false;
  }
}

function updateClock() {
  const now = new Date();
  const time = now.toLocaleTimeString('en-GB', {
    hour: '2-digit',
    minute: '2-digit'
  });

  setText('clock', time);
  setText('time-stat', time);
  setText('date-stat', dateFormatter.format(now));
  setText(
    'greeting-time',
    now.getHours() < 12 ? 'morning' : now.getHours() < 18 ? 'afternoon' : 'evening'
  );
}

function getBalance() {
  const cents = state.transactions.reduce((total, transaction) => {
    const amount = Math.round(transaction.amount * 100);
    return total + (transaction.type === 'income' ? amount : -amount);
  }, 0);
  return cents / 100;
}

function renderMemories() {
  const list = $('memory-list');
  if (!list) return;

  list.innerHTML = state.memories.length
    ? state.memories.map((memory, index) => `
        <li>
          <span>${escapeHTML(memory)}</span>
          <button class="ghost" type="button" data-memory="${index}" aria-label="Remove memory ${index + 1}">Remove</button>
        </li>`).join('')
    : '<li class="empty">No saved memories yet.</li>';

  setText('memory-stat', state.memories.length);
}

function renderTasks() {
  const list = $('task-list');
  if (!list) return;

  list.innerHTML = state.tasks.length
    ? state.tasks.map((task) => `
        <li class="${task.done ? 'done' : ''}">
          <input class="task-check" type="checkbox" data-task="${escapeHTML(task.id)}" ${task.done ? 'checked' : ''} aria-label="Mark ${escapeHTML(task.text)} complete">
          <span class="task-text">${escapeHTML(task.text)}</span>
          <button class="ghost" type="button" data-delete-task="${escapeHTML(task.id)}" aria-label="Delete task">×</button>
        </li>`).join('')
    : '<li class="empty">No tasks yet.</li>';

  setText('task-stat', state.tasks.filter((task) => !task.done).length);
}

function renderFinances() {
  const balance = getBalance();
  setText('balance-stat', formatMoney(balance));
  setText('finance-total', formatMoney(balance));

  const totalElement = $('finance-total');
  if (totalElement) totalElement.style.color = balance < 0 ? '#e6bd70' : '#73dfb0';

  const list = $('finance-list');
  if (!list) return;

  list.innerHTML = state.transactions.length
    ? state.transactions.slice(-5).reverse().map((transaction) => `
        <li>
          <span>${escapeHTML(transaction.label)} · ${transaction.type === 'income' ? '+' : '−'}${formatMoney(transaction.amount)}</span>
          <button class="ghost" type="button" data-delete-finance="${escapeHTML(transaction.id)}" aria-label="Delete transaction">×</button>
        </li>`).join('')
    : '<li class="empty">No transactions recorded.</li>';
}

function renderReminders() {
  const list = $('reminder-list');
  if (!list) return;

  list.innerHTML = state.reminders.length
    ? state.reminders.map((reminder) => `
        <li>
          <span>${escapeHTML(reminder.text)} · ${escapeHTML(reminderDateFormatter.format(new Date(reminder.at)))}</span>
          <button class="ghost" type="button" data-delete-reminder="${escapeHTML(reminder.id)}" aria-label="Delete reminder">×</button>
        </li>`).join('')
    : '<li class="empty">No reminders set.</li>';
}

function render() {
  renderMemories();
  renderTasks();
  renderFinances();
  renderReminders();
}

function setChatBusy(busy) {
  chatPending = busy;
  const form = $('chat-form');
  if (form) form.setAttribute('aria-busy', String(busy));

  const submitButton = $('chat-form')?.querySelector('button[type="submit"]');
  if (submitButton) {
    submitButton.disabled = busy;
    if (busy) submitButton.textContent = 'SENDING…';
    else submitButton.innerHTML = 'SEND <span>↗</span>';
  }

  document.querySelectorAll('[data-prompt]').forEach((button) => {
    button.disabled = busy;
  });
}

async function talk(message) {
  const prompt = asText(message, 4_000);
  if (!prompt || chatPending) return;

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
        memories: state.memories.slice(-10),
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
    conversationHistory.push({ role: 'user', content: prompt.slice(0, 1_000) }, { role: 'assistant', content: finalReply.slice(0, 1_000) });
    if (conversationHistory.length > 8) conversationHistory = conversationHistory.slice(-8);
    respond(finalReply, { sources: data.sources });
  } catch (error) {
    if (error?.name === 'AbortError') {
      respond('The request took too long and was stopped. Please try again.');
    } else {
      console.error('J.A.R.V.I.S. chat request failed.', error);
      respond(`I’m afraid I could not reach the chat service. ${error?.message || 'Check your connection and try again.'}`);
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
  const input = $('message');
  const message = input?.value ?? '';
  if (!message.trim() || chatPending) return;
  if (input) input.value = '';
  void talk(message);
});

document.querySelectorAll('[data-prompt]').forEach((button) => {
  button.addEventListener('click', () => void talk(button.dataset.prompt ?? ''));
});

bind('memory-form', 'submit', (event) => {
  event.preventDefault();
  const input = $('memory-input');
  const value = asText(input?.value, 300);
  if (!value) return;
  if (state.memories.length >= MAX_MEMORIES) {
    respond(`Your memory list is full. Remove an older entry before adding another, Sir.`);
    return;
  }

  state.memories.push(value);
  saveState('memories');
  if (input) input.value = '';
  renderMemories();
});

bind('memory-list', 'click', (event) => {
  const button = event.target.closest?.('button[data-memory]');
  if (!button) return;
  const index = Number(button.dataset.memory);
  if (!Number.isInteger(index) || index < 0 || index >= state.memories.length) return;

  state.memories.splice(index, 1);
  saveState('memories');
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

bind('voice-toggle', 'click', () => {
  speakReplies = !speakReplies;
  storage.set('speakReplies', speakReplies);
  setText('voice-toggle', `Speak replies: ${speakReplies ? 'On' : 'Off'}`);
  const button = $('voice-toggle');
  if (button) button.setAttribute('aria-pressed', String(speakReplies));

  if (!speakReplies && 'speechSynthesis' in window) {
    speechGeneration += 1;
    window.speechSynthesis.cancel();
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

bind('mic-button', 'click', () => {
  const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognitionAPI) {
    respond('Voice recognition is not supported by this browser. You can still type your commands.');
    return;
  }

  if (recognition) {
    recognition.stop();
    return;
  }

  try {
    speechGeneration += 1;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    recognition = new SpeechRecognitionAPI();
    recognition.lang = 'en-GB';
    recognition.continuous = false;
    const messageInput = $('message');
    if (messageInput) messageInput.value = '';
    recognition.interimResults = false;
    voiceInputPending = true;

    recognition.onstart = () => {
      setText('mic-button', 'STOP');
      setAssistantMode('listening');
      const button = $('mic-button');
      if (button) button.setAttribute('aria-pressed', 'true');
      lastReply = 'I’m listening, Sir.';
      renderResponse(lastReply);
    };

    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        const input = $('message');
        if (input) input.value = transcript;
      }
    };

    recognition.onerror = (event) => {
      voiceInputPending = false;
      if (event.error !== 'aborted' && event.error !== 'no-speech') {
        lastReply = 'Voice input was unavailable. Please check microphone permission and try again.';
        renderResponse(lastReply);
      }
    };

    recognition.onend = () => {
      const shouldSend = voiceInputPending;
      voiceInputPending = false;
      recognition = null;
      setText('mic-button', 'MIC');
      const button = $('mic-button');
      if (button) button.setAttribute('aria-pressed', 'false');

      const input = $('message');
      const transcript = input?.value?.trim();
      if (shouldSend && transcript) {
        if (input) input.value = '';
        void talk(transcript);
      } else {
        setAssistantMode('idle');
      }
    };

    recognition.start();
  } catch (error) {
    recognition = null;
    voiceInputPending = false;
    setText('mic-button', 'MIC');
    console.warn('J.A.R.V.I.S. could not start voice recognition.', error);
    respond('I could not start voice input. Please check microphone permission and try again.');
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
  if (recognition) {
    voiceInputPending = false;
    recognition.stop();
  }
  speechGeneration += 1;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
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
