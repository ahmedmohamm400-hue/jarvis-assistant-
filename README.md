# J.A.R.V.I.S. Personal Intelligence System

A responsive, local-first personal assistant dashboard for Cloudflare Pages.

## What is included

- A responsive command-centre layout with an animated J.A.R.V.I.S. orb, accessible controls, reduced-motion support and dark/light appearance.
- Assistant chat with Groq first, then Google Gemini's free tier, then Cloudflare Workers AI. Conversation context stays bounded and requests are validated on the server.
- Live web research through Parallel, with Tavily as the free-tier backup. Results return HTTPS source links.
- Browser speech input and spoken replies through `window.speechSynthesis`.
- Password-protected chat using the existing `JARVIS_LOGIN_PASSWORD` login secret. After a successful chat turn, the user message and assistant reply are saved in D1 so the conversation can be read later from another device.
- Authenticated `GET /api/history` restores that saved conversation in the chat UI after login. Existing browser-only history is imported once.
- Optional preview-only password bypass for `https://preview.jarvis-assistant-e9l.pages.dev` when `JARVIS_ALLOW_OPEN_PREVIEW=true` is set on the Pages preview environment. Production stays password-protected even if that flag is set. `/lab` self-improvement remains password-protected.
- 100 searchable, categorised assistant command presets across planning, work, career, research, writing, learning, money, personal organisation, creative work and digital workflows.
- Local tasks and priorities, finance tracking, saved memories and reminders. The memory vault supports categories, search, editing, pinning, duplicate prevention and relevance-ranked recall while keeping saved memories in this browser.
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

The Pages project is `jarvis-assistant`. The file-based Function at `functions/api/chat.js` handles `POST /api/chat`. `functions/api/history.js` handles authenticated `GET`, `POST` and `DELETE` on `/api/history`. Stay on the Cloudflare Pages free plan. Do not add a payment method.

Set these as Cloudflare Pages secrets, not frontend variables:

- `GROQ_API_KEY` — first chat provider (`openai/gpt-oss-120b`).
- `GEMINI_API_KEY` — optional free-tier backup. If this secret is missing, chat skips Gemini and continues to Workers AI.
- `PARALLEL_API_KEY` — first live web research provider.
- `TAVILY_API_KEY` — optional free-tier search backup (1,000 searches a month). If this secret is missing, Tavily is skipped.
- `JARVIS_LOGIN_PASSWORD` — required on `/api/chat` and `/api/history` in production. The dashboard sends it as `Authorization: Bearer <password>`, matching the existing lab login.
- `JARVIS_ALLOW_OPEN_PREVIEW` — optional preview-environment flag. Set it to `true` only on the Pages preview environment if `https://preview.jarvis-assistant-e9l.pages.dev` should open chat and history without the in-app password. The server still requires this flag **and** the exact preview hostname. Production (`https://jarvis-assistant-e9l.pages.dev`) ignores the flag and stays fail-closed. Do not put this value in frontend code.
- `JARVIS_DISPATCH_TOKEN` — required Cloudflare Pages secret for `/api/self-improve`. The Function uses this token as `Authorization: Bearer <token>` when it dispatches the GitHub `self-improve.yml` workflow. Use a fine-grained token scoped to this repository with **Actions: write** only. Do not reuse `JARVIS_GITHUB_TOKEN` or put this value in frontend code.

Bindings:

- `JARVIS_DB` — D1 database used by the fail-closed rate limiter, login lockout, and saved conversation history. If this binding is missing or D1 errors, chat and history requests are refused. Apply `migrations/0001_memory_platform.sql` and `migrations/0002_rate_limits.sql` to the `jarvis-memory` database before deploying code that depends on the `rate_limits`, `conversations`, and `conversation_messages` tables.
- `AI` — Workers AI binding used as the last chat fallback. Documented in `wrangler.toml` as `[ai] binding = "AI"`. Enable it later on the free plan in the Pages project bindings if it is not already present.

Chat uses Groq's `openai/gpt-oss-120b` model first, switches to high reasoning effort for complex/research questions, and caps generated completions at 2,048 tokens. If Groq fails, is rate-limited, or is out of quota, the Function tries Gemini `gemini-3.5-flash-lite`, then Workers AI `@cf/meta/llama-3.1-8b-instruct`. Conversation history is capped at 6,000 characters on the server. The dashboard displays provider-reported input/output token use for the current page session; it cannot read your account's remaining quota.

Spoken replies use the browser's built-in speech synthesis and follow the selected voice language. When English (UK) is selected, playback prefers a calm British male voice when one is available. They do not call a paid text-to-speech API.

The GitHub deploy workflow `.github/workflows/deploy-cloudflare.yml` is disabled. Leave it disabled while the live site is meant to stay offline. Do not deploy this app to Cloudflare Pages, Netlify, or anywhere else until the owner chooses to bring it back.

The repository's current Git history is about 1.1 MB. `node_modules/`, `dist/`, and generated Cloudflare bundles are excluded from Git, keeping dependencies and deployment output out of source history.

## Data, privacy and limitations

Notes, goals, habits, journal entries, tasks, reminders, finance records, focus sessions, memories and UI preferences are stored in this browser's local storage. After a successful authenticated chat turn, the user message and assistant reply are stored in the `jarvis-memory` D1 database. Unlock chat with the login password to load that saved conversation in the dashboard. Relevant memories and recent conversation history are sent to the configured AI provider with each chat request. Local conversation context remains in backup/restore. Use Export backup regularly if the local workspace data matters to you.

Speech and microphone access depend on browser support and device permissions. Calendar support is `.ics` export, not live calendar sync. Gmail, Google Calendar and weather are not connected to this standalone site.
