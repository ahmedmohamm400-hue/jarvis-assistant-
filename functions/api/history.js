import { isLoginPasswordValid } from "../../lib/auth.js";
import { getRateLimitStatus } from "../../lib/rate-limit.js";
import {
  clearConversationHistory,
  importLocalHistory,
  listConversationMessages
} from "../../lib/conversation-store.js";

const MAX_BODY_BYTES = 24 * 1024;

const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  }
});

function originAllowed(request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function authorize(request, env) {
  if (!originAllowed(request)) {
    return json({ error: "This endpoint only accepts requests from the J.A.R.V.I.S. website." }, 403);
  }

  const rateStatus = await getRateLimitStatus({ request, env }, "history");
  if (rateStatus === "unavailable") {
    return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
  }
  if (rateStatus === "limited") return json({ error: "Too many requests. Please wait a minute." }, 429);

  if (!env.JARVIS_LOGIN_PASSWORD) return json({ error: "Chat is not configured yet." }, 503);
  if (!(await isLoginPasswordValid(request, env))) {
    return json({ error: "Authentication failed." }, 401);
  }
  if (!env.JARVIS_DB) {
    return json({ error: "Conversation history is temporarily unavailable." }, 503);
  }
  return null;
}

async function readJsonBody(request) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return { error: json({ error: "Please send the request as JSON." }, 415) };
  }
  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return { error: json({ error: "The request is too large." }, 413) };
  }
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_BYTES) {
    return { error: json({ error: "The request is too large." }, 413) };
  }
  try {
    const body = JSON.parse(rawBody);
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { error: json({ error: "The request must be a JSON object." }, 400) };
    }
    return { body };
  } catch {
    return { error: json({ error: "Invalid request body." }, 400) };
  }
}

export async function onRequestGet({ request, env = {} }) {
  try {
    const denied = await authorize(request, env);
    if (denied) return denied;
    const messages = await listConversationMessages(env.JARVIS_DB);
    return json({ messages });
  } catch {
    return json({ error: "Conversation history could not be read." }, 500);
  }
}

export async function onRequestPost({ request, env = {} }) {
  try {
    const denied = await authorize(request, env);
    if (denied) return denied;
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const result = await importLocalHistory(env.JARVIS_DB, parsed.body.messages);
    return json(result);
  } catch {
    return json({ error: "Conversation history could not be saved." }, 500);
  }
}

export async function onRequestDelete({ request, env = {} }) {
  try {
    const denied = await authorize(request, env);
    if (denied) return denied;
    await clearConversationHistory(env.JARVIS_DB);
    return json({ messages: [] });
  } catch {
    return json({ error: "Conversation history could not be cleared." }, 500);
  }
}
