/** Small, bounded local conversation context for the chat API. */
export const MAX_CONVERSATION_MESSAGES = 8;
export const MAX_SAVED_CONVERSATION_ENTRIES = 100;

export function capSavedConversation(messages) {
  if (!Array.isArray(messages)) return [];
  return messages.slice(-MAX_SAVED_CONVERSATION_ENTRIES);
}
const MAX_MESSAGE_CHARS = 1_000;
export function cleanConversationHistory(value) {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && (item.role === 'user' || item.role === 'assistant') && typeof item.content === 'string')
    .map((item) => ({ role: item.role, content: item.content.trim().slice(0, MAX_MESSAGE_CHARS) }))
    .filter((item) => item.content).slice(-MAX_CONVERSATION_MESSAGES);
}
export function appendConversationTurn(history, prompt, reply) {
  return cleanConversationHistory([...cleanConversationHistory(history), { role: 'user', content: String(prompt ?? '') }, { role: 'assistant', content: String(reply ?? '') }]);
}

export const HISTORY_IMPORTED_STORAGE_KEY = 'historyImported';

export function shouldImportLocalHistory({ messages, localHistory, historyImported } = {}) {
  if (historyImported === true) return false;
  const serverCount = Array.isArray(messages) ? messages.length : 0;
  const localCount = Array.isArray(localHistory) ? localHistory.length : 0;
  return serverCount === 0 && localCount > 0;
}

export async function clearConversationAfterServerConfirm({
  loginPassword,
  chatUnlocked,
  deleteServerHistory,
  wipeLocal
} = {}) {
  if (loginPassword || chatUnlocked === true) {
    if (typeof deleteServerHistory !== 'function') {
      throw new Error('Server history delete is required while chat is unlocked.');
    }
    await deleteServerHistory();
  }
  if (typeof wipeLocal === 'function') wipeLocal();
}
