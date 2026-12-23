/** Small, bounded local conversation context for the chat API. */
export const MAX_CONVERSATION_MESSAGES = 8;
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
