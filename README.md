# J.A.R.V.I.S. Personal Assistant

A responsive personal-assistant dashboard deployed on Cloudflare Pages.

## Features

- Groq-backed J.A.R.V.I.S. chat through the same-origin `/api/chat` Pages Function.
- Optional live web research through Parallel, with secure source links rendered in the interface.
- In-session conversation context, plus device-local memories, tasks, reminders and finance entries.
- Browser speech recognition and speech synthesis where supported. Spoken replies are enabled by default, and the preference is saved on the current device.
- Local daily briefing, calendar event export (`.ics`), local clock and browser notifications while the dashboard is open.
- Responsive J.A.R.V.I.S. orb effects with a reduced-motion preference.

## Development

```sh
npm ci
npm run check
npm test
npm run build
npm run build:functions
npm run preview
```

`npm test` runs the API regression suite using Node's built-in test runner. `npm run check` performs JavaScript syntax validation. `npm run build:functions` compiles the Pages Function and emits its route metadata for Direct Upload. `npm run verify` runs all four checks in sequence.

## Cloudflare deployment

The Pages project is `jarvis-assistant`. The file-based Function at `functions/api/chat.js` handles `POST /api/chat`; Cloudflare Pages compiles the `functions/` directory during deployment.

Configure these as **Cloudflare Pages production secrets**, never in frontend files:

- `GROQ_API_KEY` — required for assistant replies.
- `PARALLEL_API_KEY` — required for live web research.

The GitHub Actions workflow deploys with Wrangler and expects `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. Direct Upload deployments must include both the compiled Pages Worker and its `_routes.json` routing configuration in addition to the static assets.

## Data and privacy

Memories, tasks, reminders, finance entries and the speak-replies preference are stored in the browser's local storage. Conversation context is kept in memory for the current page session only. These records are not encrypted cloud storage and do not synchronise between devices. Clearing the browser's site data removes local records.

API credentials remain server-side. The API validates JSON, request size, same-origin browser requests, and upstream timeouts. Research source links are restricted to HTTPS URLs. Speech and microphone support depend on the browser, device permissions and audio policies.

## Known operational limitation

The chat route is publicly reachable by design. Configure a Cloudflare rate-limiting rule for `POST /api/chat` in the Cloudflare dashboard to protect provider quotas against automated abuse; the application does not claim to implement a globally consistent per-IP rate limiter itself.
