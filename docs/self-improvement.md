# J.A.R.V.I.S. autonomous self-improvement

## Behaviour

The lab page (`/lab.html`) dispatches `self-improve.yml`. It generates a patch, filters it, runs `npm run verify` and opens a draft PR. It never merges or deploys. The filter is not a security boundary: review every diff.

The model may edit only `index.html`, `main.js`, `commands.js`, `voice-utils.js`, `memory-utils.js`, and `style.css`. It cannot edit backend functions, authentication, deployment workflows, tests, dependencies, migrations, secrets, or the self-improvement engine itself. Changes that add dynamic code execution, cookie access, external network destinations, unsafe HTML injection, or non-`/api/` network calls are rejected.

## Required configuration

### Cloudflare Pages production and preview secrets

- `JARVIS_LOGIN_PASSWORD`: used only when `JARVIS_REQUIRE_AUTH=true`. Leave auth off unless passwords are being restored.
- `JARVIS_DISPATCH_TOKEN`: fine-grained token for this repository only, with **Actions: write** and nothing else.

The existing `JARVIS_DB` D1 binding must be present in production and preview. It is used for failed-attempt throttling and the tool audit record.

### GitHub Actions repository secrets

- `GROQ_API_KEY`: the Groq API key used only by the code-generation step. It is not exposed to tests or deployment steps.
- `JARVIS_GITHUB_TOKEN`: a separate repository-scoped token (never stored in Cloudflare), with **Contents: read/write**, **Pull requests: read/write**, and **Actions: read/write**, **Checks: read**, and **Commit statuses: read** permissions. Using this token ensures GitHub CI and Cloudflare Git-integration webhooks run for the generated branch and pull request.
- `CLOUDFLARE_API_TOKEN`: Cloudflare API token with Pages Read and Pages Write permissions for this account/project.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account identifier.

The workflow uses the repository-scoped `JARVIS_GITHUB_TOKEN` for branch/PR creation and merging so GitHub CI and Cloudflare preview webhooks are triggered normally.

Do not put passwords, API keys, personal records or other secrets in an improvement request. The request is sent to GitHub Actions and the code-generation provider.

## Important operational limits

- This is full autonomy inside a deliberately narrow application-code boundary, not arbitrary shell access or unrestricted self-modification.
- The current implementation is disabled until all required secrets and bindings are configured. Missing configuration returns HTTP 503; no workflow is dispatched.
- Each client IP may dispatch three self-improvement workflows per 10 minutes. Across all clients, D1 also caps dispatches at 10 per 24 hours. Malformed requests do not consume the global daily cap. A GitHub dispatch that fails or returns a non-204 status rolls back the reserved daily and per-IP quota.
- A person reviews and merges. After a merge to `main`, production deploys automatically through `.github/workflows/deploy-cloudflare.yml`, including D1 migrations via `npx wrangler d1 migrations apply jarvis-memory --remote`.
- The workflow does not modify its own workflow, security/authentication code, backend API handlers, package manifests or lockfile.
- Self-improvement never deploys. Production deploys happen only after `main` is updated, through the Cloudflare deploy workflow.
