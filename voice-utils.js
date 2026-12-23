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
