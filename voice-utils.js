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
export const JARVIS_SPEECH_RATE = 0.94;
export const JARVIS_SPEECH_PITCH = 0.92;

const PREFERRED_BRITISH_MALE_VOICES = ['daniel', 'arthur', 'oliver', 'george', 'ryan'];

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

function preferredNameRank(voice) {
  const name = voiceName(voice);
  return PREFERRED_BRITISH_MALE_VOICES.findIndex((candidate) =>
    new RegExp(`(?:^|[^a-z])${candidate}(?:[^a-z]|$)`).test(name)
  );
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
  if (/\bfemale\b|\bwoman\b/.test(name)) return -6;
  if (/\bmale\b|\bman\b/.test(name)) return 3;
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

function scoreVoice(voice, preferredLang) {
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

  let score = 0;
  if (nameRank >= 0 && british) score += 1_000 - nameRank * 10;
  else if (british) score += 500;
  else if (nameRank >= 0 && english) score += 300 - nameRank * 10;
  else if (english) score += 200;
  else return -1;

  score += qualityScore(voice) * 10;
  score += maleHintScore(voice);
  if (voiceLang(voice) === preferred.toLowerCase()) score += 5;
  return score;
}

/** Prefer a calm British male voice when English (UK) is selected; otherwise match the chosen language. */
export function pickPreferredEnglishVoice(voices, preferredLang = 'en-GB') {
  const list = Array.isArray(voices) ? voices.filter((voice) => voice && typeof voice === 'object') : [];
  if (!list.length) return null;

  let best = null;
  let bestScore = -1;
  for (const voice of list) {
    const score = scoreVoice(voice, preferredLang);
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

export function isStopSpeechCommand(transcript) {
  const normalized = String(transcript ?? '')
    .toLocaleLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[.!?,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:hey|okay|ok) )?jarvis /, '');

  return /^(?:please )?(?:stop|stop talking|stop speaking|be quiet|quiet|pause|cancel|that's enough|thats enough|enough)(?: please)?$/.test(normalized);
}
