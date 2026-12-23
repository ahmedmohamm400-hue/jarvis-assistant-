# J.A.R.V.I.S. Personal Intelligence System

A responsive, local-first personal assistant dashboard deployed on Cloudflare Pages.

## What is included

- A responsive command-centre layout with an animated J.A.R.V.I.S. orb, accessible controls, reduced-motion support and dark/light appearance.
- Groq-backed assistant chat with bounded session context and server-side request validation.
- Live web research through Parallel, returning HTTPS source links.
- Browser speech input and ElevenLabs spoken replies.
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

The Pages project is `jarvis-assistant`. The file-based Function at `functions/api/chat.js` handles `POST /api/chat`.

Set these as Cloudflare Pages production secrets, not frontend variables:

- `GROQ_API_KEY` — assistant responses. GitHub Copilot subscriptions are not runtime API credentials; J.A.R.V.I.S. requires a Groq API key.
- `PARALLEL_API_KEY` — live web research.
- `ELEVENLABS_API_KEY` — required for spoken replies; the app reports an error instead of switching to a browser voice when ElevenLabs is unavailable.

Set `ELEVENLABS_VOICE_ID` as an optional Cloudflare Pages production variable to use a voice from your ElevenLabs account. When omitted, the app uses its default ElevenLabs voice.

Chat uses Groq's `openai/gpt-oss-120b` model, switches to high reasoning effort for complex/research questions, and caps generated completions at 2,048 tokens. Conversation history is capped at 6,000 characters on the server. The dashboard displays provider-reported input/output token use for the current page session; it cannot read your account's remaining quota.

The repository's current Git history is about 1.1 MB. `node_modules/`, `dist/`, and generated Cloudflare bundles are excluded from Git, keeping dependencies and deployment output out of source history.

The GitHub Actions workflow deploys with Wrangler and expects `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. Direct Upload requires the static assets, compiled Pages Worker and `_routes.json` route configuration together.

## Data, privacy and limitations

Notes, goals, habits, journal entries, tasks, reminders, finance records, focus sessions, memories, conversation context, and UI preferences are stored in this browser's local storage. Relevant memories and recent conversation history are sent to the configured AI provider with each chat request. Data is not encrypted cloud storage and does not synchronise across devices. Use Export backup regularly if the local data matters to you.

Speech and microphone access depend on browser support and device permissions. Calendar support is `.ics` export, not live calendar sync. Gmail, Google Calendar and weather are not connected to this standalone site. The API route should have a Cloudflare rate-limiting rule configured to protect provider quotas against automated abuse.
