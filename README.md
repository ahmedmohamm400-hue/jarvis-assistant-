# J.A.R.V.I.S. Personal Intelligence System

A responsive, local-first personal assistant dashboard for Cloudflare Pages.

## What is included

- A responsive command-centre layout with an animated J.A.R.V.I.S. orb, accessible controls, reduced-motion support and dark/light appearance. While researching, the orb draws a HUD radar sweep; while thinking, it draws concentric pulse ticks. `prefers-reduced-motion: reduce` keeps that telemetry static.
- Assistant chat with Groq first, then Google Gemini's free tier, then Cloudflare Workers AI. Conversation context stays bounded and requests are validated on the server. The dashboard requests Server-Sent Events so tokens can render as they arrive; existing JSON callers still receive a standard non-streaming reply. Streamed and final HUD replies render a safe Markdown subset (headings, emphasis, lists, links, and fenced code cards) with DOM nodes only.
- Live web research through Parallel, with Tavily as the free-tier backup. Results return HTTPS source links.
- Browser speech input, with spoken replies that try Google Cloud Neural2 (`en-GB-Neural2-B`) first and fall back to `window.speechSynthesis`. Cloud synthesis stays inside Google's 1 million Neural2 characters/month free tier by reserving at most 900,000 characters in D1 before each request. While listening, the HUD orb can follow live microphone amplitude through the built-in Web Audio API. Cloud playback drives the same audio-reactive orb through an `AnalyserNode`; browser speech still pulses the orb on speech boundaries when the browser exposes them. If Web Audio, microphone monitoring, or `onboundary` is unavailable, the existing procedural listening and speaking animation stays in place. `prefers-reduced-motion: reduce` keeps the orb calm and skips the analyser.
- Chat is open by default on production and preview. After a successful chat turn, the user message and assistant reply are saved in D1 so the conversation can be read later from another device.
- `GET /api/history` restores that saved conversation in the chat UI on page load. Existing browser-only history is imported once.
- `GET /api/memories` restores the Memory Vault on page load so saved facts stay in sync across devices. Existing browser-only memories are imported once.
- Password gates can be turned back on later with `JARVIS_REQUIRE_AUTH=true`. Until then, `/`, `/lab`, `/api/chat`, `/api/history`, `/api/memories`, `/api/tts`, and `/api/self-improve` do not ask for a password. Origin checks and D1 rate limiting stay in place.
- 100 searchable, categorised assistant command presets across planning, work, career, research, writing, learning, money, personal organisation, creative work and digital workflows.
- Local tasks and priorities, finance tracking, saved memories and reminders. The memory vault supports categories, search, editing, pinning, duplicate prevention and relevance-ranked recall, and syncs saved memories through D1 so they stay available on another device.
- Focus timer with 25/50/90-minute presets and daily session history.
- Quick notes with pinning, goal milestones, daily habit check-ins and streaks, and a daily journal.
- Daily briefing based on local tasks, reminders and recorded finances.
- Calendar event export as `.ics` files.
- JSON backup and restore, local data clearing, keyboard shortcuts and persisted appearance/speech preferences.

## Local development and verification

```sh
npm ci
npm run verify
npm run preview
```

`npm run verify` performs JavaScript syntax checks, runs the API, command-catalogue and UI regression tests, builds the Vite frontend, and compiles the Cloudflare Pages Function and route manifest.

## Cloudflare Pages

The Pages project is `jarvis-assistant`. The file-based Function at `functions/api/chat.js` handles `POST /api/chat`. `functions/api/history.js` handles `GET`, `POST` and `DELETE` on `/api/history`. `functions/api/memories.js` handles `GET`, `POST` and `DELETE` on `/api/memories`. `functions/api/tts.js` handles `POST /api/tts`. Stay on the Cloudflare Pages free plan. Do not add a payment method.

Set these as Cloudflare Pages secrets, not frontend variables:

- `GROQ_API_KEY` — first chat provider (`openai/gpt-oss-120b`).
- `GEMINI_API_KEY` — optional free-tier backup. If this secret is missing, chat skips Gemini and continues to Workers AI.
- `PARALLEL_API_KEY` — first live web research provider.
- `TAVILY_API_KEY` — optional free-tier search backup (1,000 searches a month). If this secret is missing, Tavily is skipped.
- `GOOGLE_TTS_API_KEY` — optional Google Cloud Text-to-Speech key for Neural2-B. If this secret is missing, `/api/tts` returns 503 and the dashboard uses the browser voice. Keep usage on the free Neural2 tier; the Function refuses synthesis after 900,000 characters in a calendar month.
- `JARVIS_LOGIN_PASSWORD` — used only when `JARVIS_REQUIRE_AUTH=true`. The dashboard then sends it as `Authorization: Bearer <password>`.
- `JARVIS_REQUIRE_AUTH` — optional opt-in flag. Leave it unset or `false` to keep production and preview open with no password prompts. Set it to `true` later to restore fail-closed password checks on chat, history, memories, and self-improve.
- `JARVIS_DISPATCH_TOKEN` — required Cloudflare Pages secret for `/api/self-improve`. The Function uses this token as `Authorization: Bearer <token>` when it dispatches the GitHub `self-improve.yml` workflow. Use a fine-grained token scoped to this repository with **Actions: write** only. Do not reuse `JARVIS_GITHUB_TOKEN` or put this value in frontend code.

Bindings:

- `JARVIS_DB` — D1 database used by the fail-closed rate limiter, login lockout, saved conversation history, the Memory Vault, and the monthly TTS character cap. If this binding is missing or D1 errors, chat, history, memory, and cloud TTS requests are refused. Production deploys apply `migrations/0001_memory_platform.sql`, `migrations/0002_rate_limits.sql`, `migrations/0003_conversation_messages_index.sql`, `migrations/0004_rate_limits_index.sql`, and `migrations/0005_tts_usage.sql` to the `jarvis-memory` database automatically. The `0003` and `0004` indexes are idempotent and stay on the D1 free tier. Memory Vault sync reuses the existing `memories` table from `0001`. Cloud TTS stores one monthly counter row in `tts_usage`.
- `AI` — Workers AI binding used as the last chat fallback. Documented in `wrangler.toml` as `[ai] binding = "AI"`. Enable it later on the free plan in the Pages project bindings if it is not already present.

Chat uses Groq's `openai/gpt-oss-120b` model first, switches to high reasoning effort for complex/research questions, and caps generated completions at 2,048 tokens. Streamed Groq reasoning chunks keep the first-token timer alive without showing that reasoning text in the reply. If Groq fails, is rate-limited, or is out of quota, the Function tries Gemini `gemini-3.5-flash-lite` with free-tier `:streamGenerateContent?alt=sse` streaming, then Workers AI `@cf/meta/llama-3.1-8b-instruct`. Clients may request `stream: true` or `Accept: text/event-stream` to receive `delta` events and a final `done` payload; omitting both keeps the original JSON response. Conversation history is capped at 6,000 characters on the server. The dashboard displays provider-reported input/output token use for the current page session; it cannot read your account's remaining quota.

Spoken replies follow the selected voice language. English replies try `POST /api/tts` (`en-GB-Neural2-B`) and play the returned MP3 through the Web Audio API; any non-OK cloud response falls back to the browser's built-in speech synthesis. When English (UK) is selected, the browser fallback prefers a calm British male voice when one is available. Cloud synthesis uses Google Cloud's Neural2 free tier only: the Function reserves characters in D1 before calling Google, caps usage at 900,000 characters per month, and never bills past that allowance. During a streamed reply, speech starts as soon as the first complete sentence arrives, later sentences queue without overlapping, and tapping the mic or speaking again barges in without ending an active voice session. Barge-in aborts any in-flight `/api/tts` fetch and stops cloud playback. The HUD orb waveform, rings, and core glow follow smoothed microphone levels while listening, cloud-audio analyser levels or speech-boundary pulses while speaking, then fall back to the procedural animation when live audio data is missing. Microphone analyser tracks are stopped when listening ends, on barge-in, and on page hide so the browser mic indicator does not stay on.

Pushes to `main` deploy production automatically through `.github/workflows/deploy-cloudflare.yml`. That workflow runs `npm run verify`, applies D1 migrations with `npx wrangler d1 migrations apply jarvis-memory --remote`, then deploys Cloudflare Pages. Stay on the Cloudflare Pages free plan.

The repository's current Git history is about 1.1 MB. `node_modules/`, `dist/`, and generated Cloudflare bundles are excluded from Git, keeping dependencies and deployment output out of source history.

## Data, privacy and limitations

Notes, goals, habits, journal entries, tasks, reminders, finance records, focus sessions and UI preferences are stored in this browser's local storage. After a successful chat turn, the user message and assistant reply are stored in the `jarvis-memory` D1 database. Saved memories are stored in the same D1 database and cached in local storage. The dashboard loads that saved conversation and Memory Vault on page load. Relevant memories and recent conversation history are sent to the configured AI provider with each chat request. Local conversation context remains in backup/restore. Use Export backup regularly if the local workspace data matters to you.

Speech and microphone access depend on browser support and device permissions. Calendar support is `.ics` export, not live calendar sync. Gmail, Google Calendar and weather are not connected to this standalone site.
