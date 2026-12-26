/** Build one complete utterance from every current Web Speech result. */
export function getSpeechTranscript(results) {
  if (!results || typeof results.length !== 'number') return '';
  const segments = [];
  for (let index = 0; index < results.length; index += 1) {
    const transcript = results[index]?.[0]?.transcript;
    if (typeof transcript === 'string' && transcript.trim()) segments.push(transcript.trim());
  }
  return segments.join(' ').replace(/\s+/g, ' ').trim();
}

/** Calm, composed delivery: slightly slower and lower than the browser defaults. */
export const JARVIS_SPEECH_RATE = 0.93;
export const JARVIS_SPEECH_PITCH = 0.88;
export const JARVIS_SPEECH_RATE_MIN = 0.7;
export const JARVIS_SPEECH_RATE_MAX = 1.2;
export const JARVIS_SPEECH_PITCH_MIN = 0.6;
export const JARVIS_SPEECH_PITCH_MAX = 1.2;
export const SPEECH_CHUNK_MIN = 180;
export const SPEECH_CHUNK_MAX = 220;
export const MAX_SPEECH_CHARS = 3_500;
export const SPEECH_CHUNK_PAUSE_MS = 160;
export const VOICE_PREVIEW_LINE = 'At your service, Sir. All systems are online.';

const PREFERRED_BRITISH_MALE_VOICES = [
  'google uk english male',
  'microsoft ryan online (natural)',
  'ryan',
  'microsoft george online (natural)',
  'george',
  'microsoft thomas online (natural)',
  'thomas',
  'daniel',
  'arthur',
  'oliver',
  'jamie',
  'malcolm'
];

const KNOWN_FEMALE_VOICES = [
  'serena',
  'kate',
  'stephanie',
  'martha',
  'fiona',
  'sonia',
  'libby',
  'hazel',
  'susan',
  'google uk english female'
];

const NOVELTY_VOICES = [
  'albert',
  'bad news',
  'bahh',
  'bells',
  'boing',
  'bubbles',
  'cellos',
  'good news',
  'jester',
  'organ',
  'superstar',
  'trinoids',
  'whisper',
  'wobble',
  'zarvox',
  'fred',
  'junior',
  'kathy',
  'ralph',
  'deranged',
  'hysterical',
  'pipe organ',
  'princess',
  'bruce',
  'agnes'
];

function voiceName(voice) {
  return String(voice?.name || '').toLowerCase();
}

function voiceLang(voice) {
  return String(voice?.lang || '').toLowerCase().replace(/_/g, '-');
}

function isEnglishVoice(voice) {
  const lang = voiceLang(voice);
  return lang === 'en' || lang.startsWith('en-');
}

function isBritishVoice(voice, preferredLang = 'en-GB') {
  const lang = voiceLang(voice);
  const preferred = String(preferredLang || 'en-GB').toLowerCase();
  return lang === preferred || lang === 'en-gb' || lang.startsWith('en-gb-');
}

function nameHasToken(name, token) {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|[^a-z])${escaped}(?:[^a-z]|$)`).test(name);
}

function preferredNameRank(voice) {
  const name = voiceName(voice);
  return PREFERRED_BRITISH_MALE_VOICES.findIndex((candidate) =>
    candidate.includes(' ') || candidate.includes('(')
      ? name.includes(candidate)
      : nameHasToken(name, candidate)
  );
}

function isNoveltyVoice(voice) {
  const name = voiceName(voice);
  return NOVELTY_VOICES.some((candidate) => nameHasToken(name, candidate) || name === candidate);
}

function isKnownFemaleVoice(voice) {
  const name = voiceName(voice);
  if (/\bfemale\b|\bwoman\b/.test(name)) return true;
  return KNOWN_FEMALE_VOICES.some((candidate) =>
    candidate.includes(' ') ? name.includes(candidate) : nameHasToken(name, candidate)
  );
}

function isMaleOrNeutralBritishVoice(voice) {
  return isBritishVoice(voice) && !isNoveltyVoice(voice) && !isKnownFemaleVoice(voice);
}

function qualityScore(voice) {
  const name = voiceName(voice);
  let score = 0;
  if (/\bneural\b/.test(name)) score += 8;
  if (/\bnatural\b/.test(name)) score += 7;
  if (/\bpremium\b/.test(name)) score += 6;
  if (/\benhanced\b/.test(name)) score += 5;
  if (/\bonline\b/.test(name)) score += 4;
  if (/\bstudio\b/.test(name)) score += 3;
  if (voice?.localService === false) score += 2;
  return score;
}

function maleHintScore(voice) {
  const name = voiceName(voice);
  if (isKnownFemaleVoice(voice)) return -800;
  if (/\bmale\b|\bman\b/.test(name)) return 400;
  return 0;
}

function languagePrefix(preferredLang) {
  return String(preferredLang || 'en-GB').toLowerCase().replace(/_/g, '-').split('-')[0];
}

function matchesPreferredLanguage(voice, preferredLang) {
  const lang = voiceLang(voice);
  const preferred = String(preferredLang || 'en-GB').toLowerCase().replace(/_/g, '-');
  return lang === preferred || lang.startsWith(`${preferred}-`) || lang.split('-')[0] === languagePrefix(preferred);
}

function scoreVoice(voice, preferredLang, voices = []) {
  if (isNoveltyVoice(voice)) return -1;

  const preferred = String(preferredLang || 'en-GB');
  if (!preferred.toLowerCase().startsWith('en')) {
    if (!matchesPreferredLanguage(voice, preferred)) return -1;
    let score = 200;
    if (voiceLang(voice) === preferred.toLowerCase().replace(/_/g, '-')) score += 50;
    score += qualityScore(voice) * 10;
    score += maleHintScore(voice);
    return score;
  }

  const nameRank = preferredNameRank(voice);
  const british = isBritishVoice(voice, preferred);
  const english = isEnglishVoice(voice);
  if (!english && nameRank < 0) return -1;

  const maleOrNeutralBritishExists = voices.some((candidate) => isMaleOrNeutralBritishVoice(candidate));
  if (isKnownFemaleVoice(voice) && maleOrNeutralBritishExists) return -1;

  let score = 0;
  if (nameRank >= 0 && british) score += 5_000 - nameRank * 400;
  else if (british) score += 500;
  else if (nameRank >= 0 && english) score += 2_000 - nameRank * 400;
  else if (english) score += 200;
  else return -1;

  score += qualityScore(voice) * 10;
  score += maleHintScore(voice);
  if (voiceLang(voice) === preferred.toLowerCase()) score += 5;
  return score;
}

function usableVoices(voices) {
  return Array.isArray(voices) ? voices.filter((voice) => voice && typeof voice === 'object') : [];
}

/** Prefer a calm British male voice when English (UK) is selected; otherwise match the chosen language. */
export function pickPreferredEnglishVoice(voices, preferredLang = 'en-GB') {
  const list = usableVoices(voices);
  if (!list.length) return null;

  let best = null;
  let bestScore = -1;
  for (const voice of list) {
    const score = scoreVoice(voice, preferredLang, list);
    if (score > bestScore) {
      best = voice;
      bestScore = score;
    }
  }
  return bestScore >= 0 ? best : null;
}

export function pickPreferredVoice(voices, preferredLang = 'en-GB') {
  return pickPreferredEnglishVoice(voices, preferredLang);
}

/** Rank English voices for the output dropdown, with British male voices first. */
export function rankEnglishSpeechVoices(voices, preferredLang = 'en-GB') {
  return usableVoices(voices)
    .filter((voice) => isEnglishVoice(voice) && !isNoveltyVoice(voice))
    .map((voice) => ({ voice, score: scoreVoice(voice, preferredLang, usableVoices(voices)) }))
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return String(left.voice.name || '').localeCompare(String(right.voice.name || ''));
    })
    .map((entry) => entry.voice);
}

/** Rank voices for the output dropdown in the selected language. */
export function rankSpeechVoices(voices, preferredLang = 'en-GB') {
  const preferred = String(preferredLang || 'en-GB');
  if (preferred.toLowerCase().startsWith('en')) {
    return rankEnglishSpeechVoices(voices, preferred);
  }
  const list = usableVoices(voices);
  return list
    .filter((voice) => matchesPreferredLanguage(voice, preferred) && !isNoveltyVoice(voice))
    .map((voice) => ({ voice, score: scoreVoice(voice, preferred, list) }))
    .filter((entry) => entry.score >= 0)
    .sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score;
      return String(left.voice.name || '').localeCompare(String(right.voice.name || ''));
    })
    .map((entry) => entry.voice);
}

export function voiceMatchesLanguage(voice, preferredLang = 'en-GB') {
  return matchesPreferredLanguage(voice, preferredLang);
}

export function clampSpeechRate(value, fallback = JARVIS_SPEECH_RATE) {
  const rate = Number(value);
  if (!Number.isFinite(rate)) return fallback;
  return Math.min(JARVIS_SPEECH_RATE_MAX, Math.max(JARVIS_SPEECH_RATE_MIN, Math.round(rate * 100) / 100));
}

export function clampSpeechPitch(value, fallback = JARVIS_SPEECH_PITCH) {
  const pitch = Number(value);
  if (!Number.isFinite(pitch)) return fallback;
  return Math.min(JARVIS_SPEECH_PITCH_MAX, Math.max(JARVIS_SPEECH_PITCH_MIN, Math.round(pitch * 100) / 100));
}

function lastSpeakableSentenceBoundary(text) {
  const slice = String(text ?? '');
  let sentenceStart = 0;
  let boundary = -1;
  for (let index = 0; index < slice.length; index += 1) {
    const character = slice[index];
    if (character !== '.' && character !== '!' && character !== '?') continue;
    if (character === '.' && isProtectedSentencePeriod(slice, index, sentenceStart)) continue;
    const next = slice[index + 1];
    if (next !== undefined && !/\s/.test(next)) continue;
    boundary = index;
    sentenceStart = index + 1;
  }
  return boundary;
}

function truncateSpeechAtSentence(text, maxLength) {
  if (text.length <= maxLength) return text;
  const slice = text.slice(0, maxLength);
  const boundary = lastSpeakableSentenceBoundary(slice);
  if (boundary >= Math.floor(maxLength * 0.45)) return slice.slice(0, boundary + 1).trim();
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trim();
}

/** Strip markup, expand spoken forms, and keep a clean sentence-bounded utterance. */
export function cleanSpeechText(message, maxLength = MAX_SPEECH_CHARS) {
  let text = String(message ?? '');
  text = text.replace(/```[\s\S]*?```/g, ' ');
  text = text.replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:)[^)\s]+\)/gi, '$1');
  text = text.replace(/(?:https?:\/\/|mailto:)\S+/gi, ' ');
  text = text.replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/gm, ' ');
  text = text.replace(/\|/g, ' ');
  text = text.replace(/^\s{0,3}#{1,6}[ \t]+([^\n]*)$/gm, (_match, heading) => {
    const trimmed = String(heading ?? '').replace(/[ \t]+$/g, '');
    if (!trimmed) return '';
    const last = trimmed[trimmed.length - 1];
    return last === '.' || last === '!' || last === '?' ? trimmed : `${trimmed}.`;
  });
  text = text.replace(/^\s{0,3}>\s?/gm, '');
  text = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, '');
  text = text.replace(/\[\d+\]/g, '');
  text = text.replace(/\p{Extended_Pictographic}/gu, '');
  text = text.replace(/[\uFE0F\u200D]/g, '');
  text = text.replace(/[*_~`]+/g, ' ');
  text = text.replace(/\bJ\.?\s*A\.?\s*R\.?\s*V\.?\s*I\.?\s*S\.?\b/gi, 'Jarvis');
  text = text.replace(/\be\.g\./gi, 'for example');
  text = text.replace(/€\s*(\d+(?:[.,]\d+)?)/g, '$1 euros');
  text = text.replace(/(\d+(?:[.,]\d+)?)\s*€/g, '$1 euros');
  text = text.replace(/£\s*(\d+(?:[.,]\d+)?)/g, '$1 pounds');
  text = text.replace(/(\d+(?:[.,]\d+)?)\s*£/g, '$1 pounds');
  text = text.replace(/\$\s*(\d+(?:[.,]\d+)?)/g, '$1 dollars');
  text = text.replace(/(\d+(?:[.,]\d+)?)\s*\$/g, '$1 dollars');
  text = text.replace(/¥\s*(\d+(?:[.,]\d+)?)/g, '$1 yen');
  text = text.replace(/€/g, ' euros ');
  text = text.replace(/£/g, ' pounds ');
  text = text.replace(/\$/g, ' dollars ');
  text = text.replace(/¥/g, ' yen ');
  text = text.replace(/&/g, ' and ');
  text = text.replace(/%/g, ' percent');
  text = text.replace(/\s+/g, ' ').trim();
  const limit = Number.isFinite(Number(maxLength)) ? Math.max(1, Number(maxLength)) : MAX_SPEECH_CHARS;
  return truncateSpeechAtSentence(text, limit);
}

function splitSentences(text) {
  return extractCompletedSentences(text, { flush: true }).sentences;
}

function splitLongSentence(sentence, maxChars) {
  const words = sentence.split(/\s+/).filter(Boolean);
  const chunks = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= maxChars) {
      current = next;
      continue;
    }
    if (current) chunks.push(current);
    if (word.length <= maxChars) {
      current = word;
      continue;
    }
    for (let index = 0; index < word.length; index += maxChars) {
      const piece = word.slice(index, index + maxChars);
      if (index + maxChars < word.length) chunks.push(piece);
      else current = piece;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Split cleaned speech into ~180–220 character sentence chunks, falling back on long sentences. */
export function chunkSpeechText(text, maxChars = SPEECH_CHUNK_MAX) {
  const cleaned = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const limit = Number.isFinite(Number(maxChars)) ? Math.max(SPEECH_CHUNK_MIN, Number(maxChars)) : SPEECH_CHUNK_MAX;
  const chunks = [];
  let current = '';

  for (const sentence of splitSentences(cleaned)) {
    if (sentence.length > limit) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      chunks.push(...splitLongSentence(sentence, limit));
      continue;
    }
    const next = current ? `${current} ${sentence}` : sentence;
    if (next.length <= limit) current = next;
    else {
      if (current) chunks.push(current);
      current = sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

function normalizeSpeechSegment(segment) {
  return String(segment ?? '').replace(/\s+/g, ' ').trim();
}

/** Merge short speech segments up to maxChars so Cloud TTS uses fewer, smoother requests. */
export function coalesceSpeechSegments(segments, maxChars = SPEECH_CHUNK_MAX) {
  const limit = Number.isFinite(Number(maxChars)) ? Math.max(1, Number(maxChars)) : SPEECH_CHUNK_MAX;
  const merged = [];
  let current = '';
  for (const segment of Array.isArray(segments) ? segments : []) {
    const text = normalizeSpeechSegment(segment);
    if (!text) continue;
    if (!current) {
      current = text;
      continue;
    }
    const next = `${current} ${text}`;
    if (next.length <= limit) current = next;
    else {
      merged.push(current);
      current = text;
    }
  }
  if (current) merged.push(current);
  return merged;
}

/**
 * Keep the first chunk intact for low-latency playback, then coalesce later
 * short chunks up to maxChars (~220).
 */
export function coalesceSpeechAfterFirstChunk(segments, maxChars = SPEECH_CHUNK_MAX) {
  const parts = (Array.isArray(segments) ? segments : [])
    .map((segment) => normalizeSpeechSegment(segment))
    .filter(Boolean);
  if (parts.length <= 1) return parts;
  return [parts[0], ...coalesceSpeechSegments(parts.slice(1), maxChars)];
}

export const SPEECH_RECOGNITION_RETRY_DELAYS_MS = Object.freeze([500, 1_000, 2_000, 4_000, 8_000]);

/**
 * Capped exponential backoff for repeated speech-recognition errors.
 * Returns null after the retry budget is exhausted so the session can stop.
 */
export function speechRecognitionRetryDelayMs(consecutiveErrors) {
  const count = Number(consecutiveErrors);
  if (!Number.isFinite(count) || count < 1) return SPEECH_RECOGNITION_RETRY_DELAYS_MS[0];
  if (count > SPEECH_RECOGNITION_RETRY_DELAYS_MS.length) return null;
  return SPEECH_RECOGNITION_RETRY_DELAYS_MS[count - 1];
}

export function speechChunkWatchdogMs(text, rate = JARVIS_SPEECH_RATE) {
  const length = String(text ?? '').length;
  const safeRate = clampSpeechRate(rate);
  // Conservative 8 chars/sec plus startup/pause headroom so slow speech is not cancelled mid-chunk.
  const estimated = Math.ceil((length / (8 * safeRate)) * 1_000) + 4_000;
  const scaledCap = Math.ceil((SPEECH_CHUNK_MAX / (8 * safeRate)) * 1_000) + 8_000;
  const ceiling = Math.max(32_000, scaledCap);
  return Math.min(ceiling, Math.max(3_200, estimated));
}

const SENTENCE_ABBREVIATIONS = new Set([
  'mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'sr', 'jr', 'st', 'vs', 'etc',
  'approx', 'dept', 'est', 'fig', 'gen', 'gov', 'inc', 'ltd', 'no', 'vol',
  'e.g', 'i.e', 'u.s', 'u.k', 'u.s.a', 'j.a.r.v.i.s', 'a.m', 'p.m'
]);

function wordBeforeIndex(text, index) {
  let start = index - 1;
  while (start >= 0 && /[A-Za-z.]/.test(text[start])) start -= 1;
  return text.slice(start + 1, index);
}

function isListNumberPeriod(text, index, sentenceStart = 0) {
  if (text[index] !== '.') return false;
  const before = String(text ?? '').slice(Math.max(0, sentenceStart), index).trim();
  return /^\d+$/.test(before);
}

function isProtectedSentencePeriod(text, index, sentenceStart = 0) {
  if (text[index] !== '.') return false;
  const previous = text[index - 1] || '';
  const next = text[index + 1] || '';
  if (/\d/.test(previous) && /\d/.test(next)) return true;
  if (isListNumberPeriod(text, index, sentenceStart)) return true;
  const word = wordBeforeIndex(text, index).toLowerCase();
  if (!word) return false;
  if (SENTENCE_ABBREVIATIONS.has(word)) return true;
  if (/^[a-z]$/.test(word)) return true;
  return /^(?:[a-z]\.)+[a-z]$/.test(word);
}

/**
 * Pull completed sentences from a streaming token buffer.
 * Splits on `.`, `!`, `?`, and newlines while leaving abbreviations,
 * dotted acronyms, and decimals intact. Pass `{ flush: true }` to emit the tail.
 */
export function extractCompletedSentences(buffer, options = {}) {
  const text = String(buffer ?? '');
  const flush = options === true || options?.flush === true;
  const sentences = [];
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '\n') {
      const sentence = text.slice(start, index).trim();
      if (sentence) sentences.push(sentence);
      start = index + 1;
      continue;
    }
    if (character !== '.' && character !== '!' && character !== '?') continue;
    if (character === '.' && isProtectedSentencePeriod(text, index, start)) continue;

    const next = text[index + 1];
    if (next === undefined) {
      if (!flush) continue;
      const sentence = text.slice(start).trim();
      if (sentence) sentences.push(sentence);
      start = text.length;
      continue;
    }
    if (!/\s/.test(next)) continue;
    const sentence = text.slice(start, index + 1).trim();
    if (sentence) sentences.push(sentence);
    start = index + 1;
  }

  let remainder = text.slice(start).replace(/^\s+/, '');
  if (flush) {
    const tail = remainder.trim();
    if (tail) sentences.push(tail);
    remainder = '';
  }
  return { sentences, remainder };
}

function trailingIncompleteFence(text) {
  const str = String(text ?? '');
  let count = 0;
  for (let index = str.length - 1; index >= 0 && str[index] === '`'; index -= 1) {
    count += 1;
  }
  if (count === 0 || count >= 3) return '';
  return str.slice(str.length - count);
}

function consumeFenceMarker(text, index) {
  if (text.slice(index, index + 3) !== '```') return 0;
  let length = 3;
  while (text[index + length] === '`') length += 1;
  return length;
}

/**
 * Stateful streaming extractor that omits fenced code from spoken sentences
 * while still allowing the chat UI to render the original reply.
 * Fence markers split across chunks (`` + `) and optional language tags are held
 * until the fence can be classified.
 */
export function createStreamingSentenceExtractor() {
  let inFence = false;
  let pendingTicks = '';
  let speakableBuffer = '';

  function takeSpeakableSentences(flush) {
    const extracted = extractCompletedSentences(speakableBuffer, { flush });
    speakableBuffer = extracted.remainder;
    return extracted.sentences;
  }

  return {
    push(chunk, options = {}) {
      const flush = options === true || options?.flush === true;
      let text = pendingTicks + String(chunk ?? '');
      pendingTicks = '';

      if (!flush) {
        const held = trailingIncompleteFence(text);
        if (held) {
          pendingTicks = held;
          text = text.slice(0, -held.length);
        }
      }

      const sentences = [];
      let index = 0;
      while (index < text.length) {
        const markerLength = consumeFenceMarker(text, index);
        if (inFence) {
          if (!markerLength) {
            index += 1;
            continue;
          }
          inFence = false;
          index += markerLength;
          speakableBuffer += ' ';
          continue;
        }
        if (markerLength) {
          sentences.push(...takeSpeakableSentences(false));
          inFence = true;
          index += markerLength;
          continue;
        }
        const nextFence = text.indexOf('```', index);
        const speakableEnd = nextFence === -1 ? text.length : nextFence;
        speakableBuffer += text.slice(index, speakableEnd);
        sentences.push(...takeSpeakableSentences(false));
        index = speakableEnd;
      }

      if (flush) {
        if (!inFence && pendingTicks) speakableBuffer += pendingTicks;
        pendingTicks = '';
        if (inFence) {
          speakableBuffer = '';
          inFence = false;
        } else {
          sentences.push(...takeSpeakableSentences(true));
        }
      }

      return { sentences, remainder: speakableBuffer };
    },
    reset() {
      inFence = false;
      pendingTicks = '';
      speakableBuffer = '';
    }
  };
}

/** In-memory sentence queue used to speak streamed replies without overlap. */
export function createSpeechSentenceQueue() {
  let items = [];
  let cancelled = false;
  return {
    enqueue(sentence) {
      if (cancelled) return false;
      const text = String(sentence ?? '').trim();
      if (!text) return false;
      items.push(text);
      return true;
    },
    dequeue() {
      return items.shift() || '';
    },
    get size() {
      return items.length;
    },
    get cancelled() {
      return cancelled;
    },
    snapshot() {
      return [...items];
    },
    cancel() {
      items = [];
      cancelled = true;
    },
    reset() {
      items = [];
      cancelled = false;
    }
  };
}

export function isStopSpeechCommand(transcript) {
  const normalized = String(transcript ?? '')
    .toLocaleLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[.!?,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:hey|okay|ok) )?jarvis /, '');

  return /^(?:please )?(?:stop|stop talking|stop speaking|be quiet|quiet|pause|cancel|hold on|holdon|that's enough|thats enough|enough)(?: please)?$/.test(normalized);
}

function normalizeSpeechCompare(value) {
  return String(value ?? '')
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when heard speech is speaker bleed from the active spoken sentence, including short phrases. */
export function looksLikeSpeechEcho(transcript, spokenText) {
  const heard = normalizeSpeechCompare(transcript);
  const spoken = normalizeSpeechCompare(spokenText);
  if (!heard || !spoken) return false;
  if (spoken === heard || spoken.startsWith(`${heard} `) || spoken.endsWith(` ${heard}`) || spoken.includes(` ${heard} `)) {
    return true;
  }
  if (heard.length >= 8 && spoken.includes(heard)) return true;
  const heardTokens = heard.split(' ').filter(Boolean);
  if (!heardTokens.length || heardTokens.length > 4) return false;
  const spokenTokens = spoken.split(' ').filter(Boolean);
  if (heardTokens.length === 1) return spokenTokens.includes(heardTokens[0]);
  for (let index = 0; index <= spokenTokens.length - heardTokens.length; index += 1) {
    if (heardTokens.every((token, offset) => spokenTokens[index + offset] === token)) return true;
  }
  return false;
}

/** Interim barge-in needs a real phrase, not a one-syllable blip, unless it is a stop command. */
export function shouldAcceptInterimBargeIn(transcript) {
  if (isStopSpeechCommand(transcript)) return true;
  const heard = normalizeSpeechCompare(transcript);
  if (!heard) return false;
  const tokens = heard.split(' ').filter(Boolean);
  return tokens.length >= 2 || heard.length >= 8;
}

export function speechResultsAreFinal(results) {
  if (!results || typeof results.length !== 'number' || results.length < 1) return false;
  return results[results.length - 1]?.isFinal === true;
}
