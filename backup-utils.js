import { cleanConversationHistory } from './conversation-utils.js';
import { clampSpeechPitch, clampSpeechRate } from './voice-utils.js';

export const STORAGE_PREFIX = 'jarvis_';
export const VOICE_LANGUAGES = ['en-GB', 'de-DE', 'ar-SA', 'so-SO'];
export const BACKUP_KEYS = [
  'memories',
  'tasks',
  'transactions',
  'reminders',
  'speakReplies',
  'notes',
  'goals',
  'habits',
  'journal',
  'focusSessions',
  'focusTimer',
  'theme',
  'conversationHistory',
  'voiceLanguage',
  'voiceName',
  'voiceRate',
  'voicePitch'
];

const asText = (value, maxLength) =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const createId = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

export function cleanNotes(value) {
  return Array.isArray(value)
    ? value
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: asText(item.id, 100) || createId(),
          title: asText(item.title, 70),
          body: asText(item.body, 1_200),
          createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
          pinned: item.pinned === true
        }))
        .slice(-250)
    : [];
}

export function cleanGoals(value) {
  return Array.isArray(value)
    ? value
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: asText(item.id, 100) || createId(),
          title: asText(item.title, 90),
          progress: Math.max(0, Math.min(100, Number(item.progress) || 0)),
          createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now()
        }))
        .filter((item) => item.title)
        .slice(-100)
    : [];
}

export function cleanHabits(value) {
  return Array.isArray(value)
    ? value
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: asText(item.id, 100) || createId(),
          title: asText(item.title, 70),
          completedDates: Array.isArray(item.completedDates)
            ? item.completedDates.filter((date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)).slice(-370)
            : [],
          createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now()
        }))
        .filter((item) => item.title)
        .slice(-100)
    : [];
}

export function cleanJournal(value) {
  return Array.isArray(value)
    ? value
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: asText(item.id, 100) || createId(),
          date: asText(item.date, 20),
          text: asText(item.text, 4_000),
          createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now()
        }))
        .filter((item) => item.text)
        .slice(-365)
    : [];
}

export function cleanFocusSessions(value) {
  return Array.isArray(value)
    ? value
        .filter((item) => item && typeof item === 'object')
        .map((item) => ({
          id: asText(item.id, 100) || createId(),
          date: asText(item.date, 20),
          minutes: Math.max(1, Math.min(180, Number(item.minutes) || 25)),
          completedAt: Number.isFinite(Number(item.completedAt)) ? Number(item.completedAt) : Date.now()
        }))
        .slice(-500)
    : [];
}

export function cleanVoiceLanguage(value) {
  return VOICE_LANGUAGES.includes(value) ? value : 'en-GB';
}

export function cleanFocusTimer(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const minutes = Math.max(1, Math.min(180, Number(value.minutes) || 25));
  const remaining = Math.max(0, Math.min(minutes * 60, Number(value.remaining) || 0));
  const endsAt = Number(value.endsAt);
  return {
    minutes,
    remaining,
    endsAt: Number.isFinite(endsAt) && endsAt > Date.now() ? endsAt : 0
  };
}

export function sanitizeBackupData(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const cleaned = {};
  if (Array.isArray(data.notes)) cleaned.notes = cleanNotes(data.notes);
  if (Array.isArray(data.goals)) cleaned.goals = cleanGoals(data.goals);
  if (Array.isArray(data.habits)) cleaned.habits = cleanHabits(data.habits);
  if (Array.isArray(data.journal)) cleaned.journal = cleanJournal(data.journal);
  if (Array.isArray(data.focusSessions)) cleaned.focusSessions = cleanFocusSessions(data.focusSessions);
  if (Array.isArray(data.conversationHistory)) cleaned.conversationHistory = cleanConversationHistory(data.conversationHistory);
  if (typeof data.speakReplies === 'boolean') cleaned.speakReplies = data.speakReplies;
  if (data.theme === 'light' || data.theme === 'dark') cleaned.theme = data.theme;
  if (typeof data.voiceLanguage === 'string') cleaned.voiceLanguage = cleanVoiceLanguage(data.voiceLanguage);
  if (typeof data.voiceName === 'string') cleaned.voiceName = data.voiceName.trim().slice(0, 180);
  if (data.voiceRate !== undefined) cleaned.voiceRate = clampSpeechRate(data.voiceRate);
  if (data.voicePitch !== undefined) cleaned.voicePitch = clampSpeechPitch(data.voicePitch);
  const focusTimer = cleanFocusTimer(data.focusTimer);
  if (focusTimer) cleaned.focusTimer = focusTimer;
  return cleaned;
}

export function listJarvisStorageKeys(storage) {
  const keys = [];
  if (!storage || typeof storage.length !== 'number' || typeof storage.key !== 'function') return keys;
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (typeof key === 'string' && key.startsWith(STORAGE_PREFIX)) keys.push(key);
  }
  return keys;
}

export function clearJarvisStorage(storage) {
  for (const key of listJarvisStorageKeys(storage)) storage.removeItem(key);
}

export function clearBackupKeys(storage) {
  if (!storage || typeof storage.removeItem !== 'function') return;
  for (const key of BACKUP_KEYS) storage.removeItem(`${STORAGE_PREFIX}${key}`);
}

export function snapshotJarvisStorage(storage) {
  const snapshot = {};
  if (!storage || typeof storage.getItem !== 'function') return snapshot;
  for (const key of listJarvisStorageKeys(storage)) {
    const value = storage.getItem(key);
    if (typeof value === 'string') snapshot[key] = value;
  }
  return snapshot;
}

export function restoreJarvisStorageSnapshot(storage, snapshot) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    clearJarvisStorage(storage);
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return true;
    for (const [key, value] of Object.entries(snapshot)) {
      if (typeof key === 'string' && key.startsWith(STORAGE_PREFIX) && typeof value === 'string') {
        storage.setItem(key, value);
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function restoreBackupValues(values, { clearBackupKeys: clearKeys, set, storage } = {}) {
  if (typeof clearKeys !== 'function' || typeof set !== 'function') return false;
  const snapshot = storage ? snapshotJarvisStorage(storage) : null;
  const rollback = () => {
    if (storage && snapshot) restoreJarvisStorageSnapshot(storage, snapshot);
  };
  try {
    clearKeys();
    if (!values || typeof values !== 'object' || Array.isArray(values)) return true;
    for (const key of BACKUP_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(values, key)) continue;
      try {
        if (!set(key, values[key])) {
          rollback();
          return false;
        }
      } catch {
        rollback();
        return false;
      }
    }
    return true;
  } catch {
    rollback();
    return false;
  }
}

export function collectBackupPayload(storage) {
  const payload = { app: 'J.A.R.V.I.S.', version: 2, exportedAt: new Date().toISOString(), data: {} };
  for (const key of BACKUP_KEYS) {
    const raw = storage.getItem(`${STORAGE_PREFIX}${key}`);
    if (raw === null) continue;
    try { payload.data[key] = JSON.parse(raw); } catch { /* ignore corrupt key */ }
  }
  return payload;
}

export const REPLACE_SHARED_MEMORIES_CONFIRM =
  'Replace shared memories synced across all devices with this backup? Shared memories synced across all devices will be replaced. Cancel to merge new memories from this backup instead.';

export function backupHasMemoriesArray(data) {
  return Boolean(data && typeof data === 'object' && !Array.isArray(data) && Array.isArray(data.memories));
}

export function planBackupMemorySync(data, { replaceConfirmed = false } = {}) {
  if (!backupHasMemoriesArray(data)) {
    return { sync: false, replace: false, memories: null };
  }
  return {
    sync: true,
    replace: replaceConfirmed === true,
    memories: data.memories
  };
}
