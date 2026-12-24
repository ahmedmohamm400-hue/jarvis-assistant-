# Security policy

## Supported deployment

The maintained target is Cloudflare Pages. The live site is currently intended to stay offline. The GitHub deploy workflow is disabled and should stay disabled unless the owner chooses to publish again. Pull requests run verification only.

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in public issues or discussions. Use GitHub's private vulnerability reporting feature for this repository, or contact the repository owner privately through GitHub. Include the affected route or file, impact, and concise reproduction steps. Do not include real user data, API keys, session cookies, or other credentials.

## Secret handling

Provider credentials belong in Cloudflare Pages secrets or GitHub Actions secrets. Never commit secrets, local `.env` files, production exports, personal backups, or session data. Rotate any credential that is accidentally exposed.

Password gates are currently off by default on production and preview. Chat, conversation history, Memory Vault sync, and self-improvement do not ask for `JARVIS_LOGIN_PASSWORD` unless `JARVIS_REQUIRE_AUTH` is exactly `true`. Origin checks, D1 rate limiting, the per-IP self-improvement dispatch cap, and a global cap of 10 self-improvement dispatches per 24 hours remain in place. When auth is re-enabled, repeated failed logins share one lockout for the client IP: five failures in 15 minutes across the whole app. State-changing chat, history, and memory requests must send a matching `Origin` header. The rate limiter fails closed if the `JARVIS_DB` D1 binding is missing or unavailable. Self-improvement dispatch uses the Cloudflare Pages secret `JARVIS_DISPATCH_TOKEN`.
