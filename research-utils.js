/** Explicit live-web lookup: the user asked Jarvis to search or research. */
const EXPLICIT_RESEARCH_RE =
  /\b(?:search(?:ing)?\s+(?:the\s+)?(?:web|internet|online)|web\s+search|look(?:ing)?\s*up|research(?:ing)?|google)\b/i;

/** Implicit live-info intent that still needs current sources, without a bare "search"/"today" match. */
const LIVE_INFO_RE =
  /\b(?:latest\s+news|breaking\s+news|current\s+(?:price|news|weather|events|score)|what(?:'s|\s+is)\s+the\s+current\s+price|weather\s+in|live\s+(?:news|updates?|score)|news\s+(?:on|about))\b/i;

export function isExplicitResearchRequest(message) {
  return EXPLICIT_RESEARCH_RE.test(String(message ?? ''));
}

export function isResearchRequest(message) {
  const text = String(message ?? '');
  return isExplicitResearchRequest(text) || LIVE_INFO_RE.test(text);
}
