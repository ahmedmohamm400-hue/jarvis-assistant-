import {
  isAuthLockedOut,
  isLoginPasswordValid,
  isOpenPreviewEnabled,
  loginLockoutKey,
  pruneExpiredAuthAttempts,
  recordAuthAttempt
} from "../../lib/auth.js";
import { getRateLimitStatus } from "../../lib/rate-limit.js";
import {
  boundReadLimit,
  clearConversationHistory,
  importLocalHistory,
  listConversationMessages
} from "../../lib/conversation-store.js";

const MAX_BODY_BYTES = 24 * 1024;
const GENERIC_SERVER_ERROR = "The server could not complete the request.";

const json = (payload, status = 200) => new Response(JSON.stringify(payload), {
  status,
  headers: {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, max-age=0",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  }
});

export function onRequest() {
  return new Response(JSON.stringify({ error: "Method not allowed." }), {
    status: 405,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      Allow: "GET, POST, DELETE",
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function originAllowed(request, { requireOrigin = false } = {}) {
  const origin = request.headers.get("Origin");
  if (!origin) return !requireOrigin;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function authorize(request, env, { requireOrigin = false } = {}) {
  if (!originAllowed(request, { requireOrigin })) {
    return json({ error: "This endpoint only accepts requests from the J.A.R.V.I.S. website." }, 403);
  }

  const rateStatus = await getRateLimitStatus({ request, env }, "history");
  if (rateStatus === "unavailable") {
    return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
  }
  if (rateStatus === "limited") return json({ error: "Too many requests. Please wait a minute." }, 429);

  const openPreview = isOpenPreviewEnabled(env, request);
  if (!openPreview && !env.JARVIS_LOGIN_PASSWORD) return json({ error: "Chat is not configured yet." }, 503);
  if (!env.JARVIS_DB) {
    return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
  }

  if (!openPreview) {
    let ipHash;
    try {
      ipHash = await loginLockoutKey(request);
      await pruneExpiredAuthAttempts(env.JARVIS_DB, ipHash);
      if (await isAuthLockedOut(env.JARVIS_DB, ipHash)) {
        return json({ error: "Too many failed attempts. Try again in 15 minutes." }, 429);
      }
    } catch {
      return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
    }

    const passwordValid = await isLoginPasswordValid(request, env);
    try {
      await recordAuthAttempt(env.JARVIS_DB, ipHash, passwordValid);
    } catch {
      return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
    }
    if (!passwordValid) return json({ error: "Authentication failed." }, 401);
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

function readLimit(request) {
  try {
    return boundReadLimit(new URL(request.url).searchParams.get("limit"));
  } catch {
    return boundReadLimit(null);
  }
}

export async function onRequestGet({ request, env = {} }) {
  try {
    const denied = await authorize(request, env, { requireOrigin: false });
    if (denied) return denied;
    const messages = await listConversationMessages(env.JARVIS_DB, readLimit(request));
    return json({ messages });
  } catch {
    return json({ error: GENERIC_SERVER_ERROR }, 500);
  }
}

export async function onRequestPost({ request, env = {} }) {
  try {
    const denied = await authorize(request, env, { requireOrigin: true });
    if (denied) return denied;
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed.error;
    const result = await importLocalHistory(env.JARVIS_DB, parsed.body.messages);
    return json(result);
  } catch {
    return json({ error: GENERIC_SERVER_ERROR }, 500);
  }
}

export async function onRequestDelete({ request, env = {} }) {
  try {
    const denied = await authorize(request, env, { requireOrigin: true });
    if (denied) return denied;
    await clearConversationHistory(env.JARVIS_DB);
    return json({ messages: [] });
  } catch {
    return json({ error: GENERIC_SERVER_ERROR }, 500);
  }
}
