# J.A.R.V.I.S. 2.0 — architecture and rollout

## Existing system (inspected 22 December 2026)

- Vite frontend: `index.html`, `main.js`, `style.css`, `commands.js`, `voice-utils.js`.
- Cloudflare Pages Functions: `functions/api/chat.js`.
- AI: Groq `openai/gpt-oss-120b`, then Gemini free tier, then Workers AI; live research: Parallel then Tavily; speech: browser `speechSynthesis`.
- The current UI stores notes, tasks, finance, reminders and memories in browser `localStorage`; `conversationHistory` is an in-memory array and resets on page reload.
- Chat requires the existing `JARVIS_LOGIN_PASSWORD` secret. Origin checks alone are not an authentication boundary. The D1 rate limiter fails closed if `JARVIS_DB` is missing or unavailable.

## Target architecture

1. **D1 is the source of truth.** Store structured memories, conversations/messages, document metadata/chunks, login sessions, rate-limit attempts and tool approval/audit events. The initial schema is `migrations/0001_memory_platform.sql`.
2. **Vectorize is a rebuildable index.** Keep original text and ownership in D1; store embeddings and minimal filtering metadata in Vectorize. If the index is lost, rebuild it from D1. Never treat vector metadata as the canonical record.
3. **Workers AI embeddings.** Use the multilingual `@cf/baai/bge-m3` model for mixed-language recall. Confirm the returned embedding dimension in a live binding call before creating the Vectorize index; the configured index dimension must match the model output.
4. **Context retrieval.** Retrieve a small set of relevant memories and document chunks by semantic score, then hydrate authoritative text and status from D1. Apply owner/category filters, recency and token budgets. Mark inferred facts as inferred; allow superseding and deletion.
5. **Authentication first.** Add a single-owner sign-in, short-lived HttpOnly/Secure/SameSite session cookie, server-side session hashes in D1, rate-limited login attempts, same-origin/CSRF checks and fail-closed protection for private APIs. Do not put an app password or API secret in browser JavaScript or localStorage.
6. **Knowledge pipeline.** Store original files in R2; extract text, split into bounded chunks, hash for deduplication, record provenance in D1, and index chunks in Vectorize. Cite document title and page/section when available.
7. **Tool gateway.** Keep Composio credentials server-side. Separate read-only tools from write tools; require explicit approval for external sends, event changes, purchases or other consequential actions. Record approvals and outcomes without storing full secrets or sensitive payloads.

## Bindings and secrets

Pages bindings: `JARVIS_DB` (D1) and `AI` (Workers AI). Later options remain `JARVIS_MEMORY_INDEX` (Vectorize) and `DOCUMENTS` (R2). Secrets: `GROQ_API_KEY`, `GEMINI_API_KEY`, `PARALLEL_API_KEY`, `TAVILY_API_KEY`, `JARVIS_LOGIN_PASSWORD` and `JARVIS_SESSION_SECRET`. Keep all of them in Cloudflare Pages secrets.

The app must continue in its current local-first mode until the database, bindings and authentication secrets are verified. Do not expose a half-configured memory API.

## Rollout gates

- PR CI: `npm ci` + `npm run verify`.
- Unit tests for auth expiry/revocation, D1 CRUD, duplicate-memory updates, owner isolation, semantic retrieval, deletion/re-indexing and conversation persistence.
- Preview deployment with test credentials and non-production database.
- Apply D1 migrations, bind production resources, set secrets, then deploy.
- Verify iPhone Safari voice twice consecutively and check local backup/restore before production promotion.

## Data migration

Preserve the current local backup format. Add an explicit, authenticated import path that normalises existing browser memories and optional notes into D1; do not silently upload all browser data. Let the user preview and approve the import.
