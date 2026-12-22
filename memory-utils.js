const MAX_MEMORY_CHARS = 300;

export function parseRememberCommand(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  if (/^(?:jarvis[, :]\s*)?remember$/i.test(text)) return { matched: true, content: '' };
  const match = text.match(/^(?:jarvis[, :]\s*)?remember(?:\s+that)?(?:\s*[:,–-]\s*|\s+)([\s\S]+)$/i);
  if (!match) return null;
  return { matched: true, content: match[1].trim().slice(0, MAX_MEMORY_CHARS) };
}
