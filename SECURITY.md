# Security policy

## Supported deployment

The maintained target is Cloudflare Pages. The live site is currently intended to stay offline. The GitHub deploy workflow is disabled and should stay disabled unless the owner chooses to publish again. Pull requests run verification only.

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in public issues or discussions. Use GitHub's private vulnerability reporting feature for this repository, or contact the repository owner privately through GitHub. Include the affected route or file, impact, and concise reproduction steps. Do not include real user data, API keys, session cookies, or other credentials.

## Secret handling

Provider credentials belong in Cloudflare Pages secrets or GitHub Actions secrets. Never commit secrets, local `.env` files, production exports, personal backups, or session data. Rotate any credential that is accidentally exposed.

Chat and conversation history require the existing `JARVIS_LOGIN_PASSWORD` secret on production. Saved messages are not publicly readable. A preview-only bypass can skip that password on `https://preview.jarvis-assistant-e9l.pages.dev` only when `JARVIS_ALLOW_OPEN_PREVIEW` is exactly `true` and the request hostname matches that preview host. Production ignores the flag and stays fail-closed. `/api/self-improve` always requires the login password. Repeated failed chat, history, or self-improvement logins share one lockout for the client IP: five failures in 15 minutes across the whole app. State-changing chat and history requests must send a matching `Origin` header. The rate limiter fails closed if the `JARVIS_DB` D1 binding is missing or unavailable. Self-improvement dispatch uses the Cloudflare Pages secret `JARVIS_DISPATCH_TOKEN`.
