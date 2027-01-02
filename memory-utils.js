const MAX_MEMORY_CHARS = 300;
export const MAX_MEMORIES = 200;
const MEMORY_CATEGORIES = ['personal', 'preferences', 'work', 'goals', 'general'];
export const MEMORIES_IMPORTED_STORAGE_KEY = 'memoriesImported';

export function parseRememberCommand(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return null;
  if (/^(?:jarvis[, :]\s*)?remember$/i.test(text)) return { matched: true, content: '' };
  const match = text.match(/^(?:jarvis[, :]\s*)?remember(?:\s+that)?(?:\s*[:,–-]\s*|\s+)([\s\S]+)$/i);
  if (!match) return null;
  return { matched: true, content: match[1].trim().slice(0, MAX_MEMORY_CHARS) };
}

export function inferMemoryCategory(value) {
  const text = typeof value === 'string' ? value.toLowerCase() : '';
  if (/\b(prefer|like|dislike|favorite|favourite|always|never)\b/.test(text)) return 'preferences';
  if (/\b(goal|aim|plan|want to|working toward)\b/.test(text)) return 'goals';
  if (/\b(work|job|colleague|project|client|meeting)\b/.test(text)) return 'work';
  if (/\b(my name|live in|family|birthday|allergic|pronouns)\b/.test(text)) return 'personal';
  return 'general';
}

export function selectRelevantMemories(memories, message, limit = 10) {
  if (!Array.isArray(memories) || !Number.isFinite(limit) || limit <= 0) return [];
  const terms = new Set((typeof message === 'string' ? message.toLowerCase() : '')
    .match(/[\p{L}\p{N}]{3,}/gu) || []);
  const ranked = memories
    .map((memory, index) => {
      const text = typeof memory === 'string' ? memory : memory?.text;
      if (typeof text !== 'string' || !text.trim()) return null;
      const normalized = text.toLowerCase();
      const overlaps = [...terms].reduce((score, term) => score + (normalized.includes(term) ? 1 : 0), 0);
      const pinned = typeof memory === 'object' && memory?.pinned === true;
      const createdAt = typeof memory === 'object' && Number.isFinite(memory?.createdAt)
        ? memory.createdAt
        : index;
      return { text: text.trim(), score: overlaps * 10 + (pinned ? 1_000 : 0), createdAt, index };
    })
    .filter(Boolean);
  return ranked
    .sort((a, b) => b.score - a.score || b.createdAt - a.createdAt || b.index - a.index)
    .slice(0, Math.floor(limit))
    .map((memory) => memory.text);
}

export function canonicalMemoryText(value) {
  return typeof value === 'string' ? value.toLocaleLowerCase().replace(/\s+/g, ' ').trim() : '';
}

export function mergeMemoriesByIdOrText(existing, incoming) {
  const merged = [];
  const seenIds = new Set();
  const seenText = new Set();
  const take = (item) => {
    if (!item || typeof item !== 'object') return;
    const text = typeof item.text === 'string' ? item.text : '';
    const canonical = canonicalMemoryText(text);
    if (!canonical) return;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id && seenIds.has(id)) return;
    if (seenText.has(canonical)) return;
    if (id) seenIds.add(id);
    seenText.add(canonical);
    merged.push(item);
  };
  for (const item of Array.isArray(existing) ? existing : []) take(item);
  for (const item of Array.isArray(incoming) ? incoming : []) take(item);
  return merged;
}

export function shouldImportLocalMemories({ memories, localMemories, memoriesImported } = {}) {
  if (memoriesImported === true) return false;
  const serverCount = Array.isArray(memories) ? memories.length : 0;
  const localCount = Array.isArray(localMemories) ? localMemories.length : 0;
  return serverCount === 0 && localCount > 0;
}

export async function clearMemoriesAfterServerConfirm({
  loginPassword,
  chatUnlocked,
  deleteServerMemories,
  wipeLocal
} = {}) {
  if (loginPassword || chatUnlocked === true) {
    if (typeof deleteServerMemories !== 'function') {
      throw new Error('Server memory delete is required while the vault is unlocked.');
    }
    await deleteServerMemories();
  }
  if (typeof wipeLocal === 'function') wipeLocal();
}

export { MEMORY_CATEGORIES, MAX_MEMORY_CHARS };
