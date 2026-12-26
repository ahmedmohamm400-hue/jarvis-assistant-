/**
 * Explicit live-web lookup: the user asked Jarvis to search or research.
 * Bare "google" / "research" nouns are excluded so questions such as
 * "What is Google?" or "Tell me about cancer research" stay conversational.
 * Patterns stay linear-time and CodeQL ReDoS-safe.
 */
const EXPLICIT_RESEARCH_RE = new RegExp(
  String.raw`(?:\b(?:search(?:ing)?\s+(?:the\s+)?(?:web|internet|online)|web\s+search|look(?:ing)?\s+up)\b|\b(?:please\s+)?google\s+\S|\b(?:search|look)\s+(?:it\s+up\s+)?on\s+google\b|\bplease\s+google\b|(?:^|[.!?]\s+)google\s+\S|\b(?:do\s+)?research(?:ing)?\s+(?:on\s+)?\S|\bresearching\s+\S)`,
  'i'
);

/**
 * Bounded token used as an optional news/headline modifier.
 * Length is capped so these scans stay linear and CodeQL ReDoS-safe.
 */
const MOD = String.raw`[A-Za-z][\w'-]{0,24}`;
const MODS_0_2 = String.raw`(?:${MOD}\s+){0,2}`;
const MODS_0_3 = String.raw`(?:${MOD}\s+){0,3}`;
const GAP_0_6 = String.raw`(?:\s+${MOD}){0,6}`;

const NEWS_QUALIFIER =
  String.raw`(?:latest|breaking|current|live|recent|top|world|global|tech|sports|business|finance|local|daily|today'?s|up-to-the-minute|up\s+to\s+the\s+minute)`;

const HEADLINE_QUALIFIER =
  String.raw`(?:top|latest|today'?s|current|breaking|world|daily|recent|global|live)`;

/** Qualified news phrases such as "latest world news" or "up-to-the-minute news". */
const QUALIFIED_NEWS_RE = new RegExp(
  String.raw`\b${NEWS_QUALIFIER}\s+${MODS_0_2}news\b`,
  'i'
);

/** News requests and suffixes such as "news today", "news briefing", or "in the news". */
const NEWS_REQUEST_RE = new RegExp(
  String.raw`\b(?:news\s+(?:today|tonight|now|updates?|briefing|summary|roundup|headlines|on|about|from|in)|news\s+for\b(?!\s+(?:you|me|us|him|her|them)\b)|in\s+the\s+news|what(?:'s|\s+is)\s+the\s+news|(?:give|tell|show|get|fetch|check)\s+(?:me\s+)?(?:the\s+)?${MODS_0_3}(?:news|headlines)|any\s+${MODS_0_2}(?:news|headlines))\b`,
  'i'
);

/** Headlines and current-events phrasing. */
const HEADLINES_EVENTS_RE = new RegExp(
  String.raw`\b(?:${HEADLINE_QUALIFIER}\s+${MODS_0_2}headlines|headlines\s+(?:today|tonight|now|on|about|for|from|in)|current\s+(?:events|affairs)|latest\s+(?:updates?|developments?|stories))\b`,
  'i'
);

/**
 * "What's happening / what happened" only when anchored to today, right now,
 * or the world. Personal workspace questions are excluded separately.
 */
const HAPPENING_RE = new RegExp(
  String.raw`\b(?:what(?:'s|\s+is)\s+happening|what\s+happened)${GAP_0_6}\s+(?:today|tonight|right\s+now|in\s+the\s+world)\b`,
  'i'
);

const WORLD_HAPPENING_RE =
  /\b(?:what(?:'s|\s+is)\s+happening|what\s+happened)\s+in\s+the\s+world\b/i;

/** Personal workspace prompts that must not trigger live web search. */
const PERSONAL_GUARD_RE =
  /\b(?:my\s+(?:tasks?|reminders?|memories)|daily\s+briefing)\b/i;

/** Existing weather, score, and price live-info patterns, plus nearby variants. */
const LIVE_MARKET_WEATHER_RE =
  /\b(?:current\s+(?:price|news|weather|events|score)|what(?:'s|\s+is)\s+the\s+current\s+price|weather\s+(?:in|today|tonight|forecast)|today'?s\s+weather|live\s+(?:news|updates?|score)|stock\s+price\s+of)\b/i;

/** Natural weather and forecast questions that need a live lookup. */
const WEATHER_REQUEST_RE = new RegExp(
  String.raw`\b(?:what(?:'s|\s+is)\s+the\s+weather|how(?:'s|\s+is)\s+the\s+weather|is\s+it\s+going\s+to\s+rain|will\s+it\s+rain|temperature\s+in\s+\S{1,40}|forecast\s+for\s+\S{1,48}|weather\s+(?:this\s+weekend|tomorrow|like)|today'?s\s+forecast)\b`,
  'i'
);

const LIVE_INFO_PATTERNS = [
  QUALIFIED_NEWS_RE,
  NEWS_REQUEST_RE,
  HEADLINES_EVENTS_RE,
  HAPPENING_RE,
  WORLD_HAPPENING_RE,
  LIVE_MARKET_WEATHER_RE,
  WEATHER_REQUEST_RE
];

/** News, headlines, current events, and world-happening queries that need recency filters. */
const NEWS_SEARCH_PATTERNS = [
  QUALIFIED_NEWS_RE,
  NEWS_REQUEST_RE,
  HEADLINES_EVENTS_RE,
  HAPPENING_RE,
  WORLD_HAPPENING_RE
];

function isGuardedPersonalPrompt(text, allowedLiveTerms) {
  return PERSONAL_GUARD_RE.test(text) && !allowedLiveTerms.test(text);
}

function isLiveInfoRequest(text) {
  if (isGuardedPersonalPrompt(text, /\b(?:news|headlines|weather|forecast|temperature|rain|price|score)\b/i)) {
    return false;
  }
  return LIVE_INFO_PATTERNS.some((pattern) => pattern.test(text));
}

export function isExplicitResearchRequest(message) {
  return EXPLICIT_RESEARCH_RE.test(String(message ?? ''));
}

export function isResearchRequest(message) {
  const text = String(message ?? '');
  return isExplicitResearchRequest(text) || isLiveInfoRequest(text);
}

/**
 * True when the user is asking for news, headlines, current events, or what is
 * happening today / in the world. Weather, prices, and scores stay live-info
 * lookups without the news recency path. Patterns are the same bounded,
 * linear-time scans used by isResearchRequest.
 */
export function isNewsSearchRequest(message) {
  const text = String(message ?? '');
  if (isGuardedPersonalPrompt(text, /\b(?:news|headlines)\b/i)) {
    return false;
  }
  return NEWS_SEARCH_PATTERNS.some((pattern) => pattern.test(text));
}
