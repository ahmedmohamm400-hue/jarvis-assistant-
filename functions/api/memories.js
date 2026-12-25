import {
  isAuthLockedOut,
  isLoginPasswordValid,
  isAuthRequired,
  loginLockoutKey,
  pruneExpiredAuthAttempts,
  recordAuthAttempt
} from "../../lib/auth.js";
import { getRateLimitStatus } from "../../lib/rate-limit.js";
import {
  boundMemoryReadLimit,
  clearMemories,
  deleteMemory,
  listMemories,
  replaceMemories,
  upsertMemories
} from "../../lib/memory-store.js";

const MAX_BODY_BYTES = 96 * 1024;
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

  const rateStatus = await getRateLimitStatus({ request, env }, "memories");
  if (rateStatus === "unavailable") {
    return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
  }
  if (rateStatus === "limited") return json({ error: "Too many requests. Please wait a minute." }, 429);

  const authRequired = isAuthRequired(env);
  if (authRequired && !env.JARVIS_LOGIN_PASSWORD) return json({ error: "Chat is not configured yet." }, 503);
  if (!env.JARVIS_DB) {
    return json({ error: "Request protection is temporarily unavailable. Please try again later." }, 503);
  }

  if (authRequired) {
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

function requestMediaType(request) {
  return String(request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase();
}

async function readJsonBody(request) {
  if (requestMediaType(request) !== "application/json") {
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
    return boundMemoryReadLimit(new URL(request.url).searchParams.get("limit"));
  } catch {
    return boundMemoryReadLimit(null);
  }
}

function storeError(error) {
  const status = Number(error?.status);
  if (status === 400 || status === 409) {
    return json({ error: error.message }, status);
  }
  return json({ error: GENERIC_SERVER_ERROR }, 500);
}

function memoriesFromBody(body) {
  if (Array.isArray(body.memories)) return { batch: true, value: body.memories };
  if (body.memory && typeof body.memory === "object" && !Array.isArray(body.memory)) {
    return { batch: false, value: body.memory };
  }
  if (typeof body.text === "string" || typeof body.content === "string") {
    return { batch: false, value: body };
  }
  return null;
}

async function readDeleteTarget(request) {
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return { error: json({ error: "Invalid request URL." }, 400) };
  }
  const queryAll = url.searchParams.get("all");
  const queryId = url.searchParams.get("id");
  if (queryAll === "1" || queryAll === "true") return { clearAll: true };
  if (queryId) return { id: queryId };

  if (requestMediaType(request) === "application/json") {
    const parsed = await readJsonBody(request);
    if (parsed.error) return parsed;
    if (parsed.body.clearAll === true) return { clearAll: true };
    if (typeof parsed.body.id === "string") return { id: parsed.body.id };
  }
  return { error: json({ error: "Provide a memory id or request a full clear." }, 400) };
}

export async function onRequestGet({ request, env = {} }) {
  try {
    const denied = await authorize(request, env, { requireOrigin: false });
    if (denied) return denied;
    const memories = await listMemories(env.JARVIS_DB, readLimit(request));
    return json({ memories });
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
    const payload = memoriesFromBody(parsed.body);
    if (!payload) return json({ error: "Send one memory or a memories array." }, 400);
    if (parsed.body.replace === true) {
      const memories = payload.batch ? payload.value : [payload.value];
      return json(await replaceMemories(env.JARVIS_DB, memories));
    }
    if (payload.batch && parsed.body.importLocal === true && payload.value.length === 0) {
      return json({ imported: false, memories: await listMemories(env.JARVIS_DB) });
    }
    const result = await upsertMemories(env.JARVIS_DB, payload.value, {
      allowExistingVault: parsed.body.importLocal !== true
    });
    return json(result);
  } catch (error) {
    return storeError(error);
  }
}

export async function onRequestDelete({ request, env = {} }) {
  try {
    const denied = await authorize(request, env, { requireOrigin: true });
    if (denied) return denied;
    const target = await readDeleteTarget(request);
    if (target.error) return target.error;
    if (target.clearAll) return json(await clearMemories(env.JARVIS_DB));
    return json(await deleteMemory(env.JARVIS_DB, target.id));
  } catch (error) {
    return storeError(error);
  }
}
