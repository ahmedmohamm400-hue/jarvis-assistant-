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

/** Prefer a clear English voice, especially British English, when the browser offers one. */
export function pickPreferredEnglishVoice(voices, preferredLang = 'en-GB') {
  const list = Array.isArray(voices) ? voices.filter((voice) => voice && typeof voice === 'object') : [];
  if (!list.length) return null;
  const preferred = String(preferredLang || 'en-GB');
  const exact = list.find((voice) => voice.lang === preferred);
  if (exact) return exact;
  const preferredPrefix = preferred.slice(0, 2).toLowerCase();
  const sameLanguage = list.find((voice) => String(voice.lang || '').toLowerCase().startsWith(`${preferredPrefix}-`)
    || String(voice.lang || '').toLowerCase() === preferredPrefix);
  if (sameLanguage) return sameLanguage;
  return list.find((voice) => String(voice.lang || '').toLowerCase().startsWith('en')) || null;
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
