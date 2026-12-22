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
