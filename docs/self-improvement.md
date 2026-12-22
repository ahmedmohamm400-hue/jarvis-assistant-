# J.A.R.V.I.S. autonomous self-improvement

## Behaviour

The Self-Improvement Lab dispatches `.github/workflows/self-improve.yml`. The workflow asks Groq for a unified diff, applies a strict application-file allowlist, rejects dangerous additions, runs the repository's complete `npm run verify` suite, opens a feature PR, waits for its Cloudflare preview, health-checks the preview, merges the verified PR, then waits for and health-checks the production deployment. If the production deployment fails or the health endpoint fails, it calls the Cloudflare Pages rollback endpoint for the last known successful production deployment.

The model may edit only `index.html`, `main.js`, `commands.js`, `voice-utils.js`, `memory-utils.js`, and `style.css`. It cannot edit backend functions, authentication, deployment workflows, tests, dependencies, migrations, secrets, or the self-improvement engine itself. Changes that add dynamic code execution, cookie access, external network destinations, unsafe HTML injection, or non-`/api/` network calls are rejected.

## Required configuration

### Cloudflare Pages production and preview secrets

- `JARVIS_LOGIN_PASSWORD`: a strong, unique master password. Do not use a password already disclosed in a chat.
- `JARVIS_GITHUB_TOKEN`: a fine-grained GitHub token scoped only to this repository, with **Actions: write** permission, so the protected Pages Function can dispatch the workflow.

The existing `JARVIS_DB` D1 binding must be present in production and preview. It is used for failed-attempt throttling and the tool audit record.

### GitHub Actions repository secrets

- `GROQ_API_KEY`: the Groq API key used only by the code-generation step. It is not exposed to tests or deployment steps.
- `JARVIS_GITHUB_TOKEN`: the same repository-scoped fine-grained token used by the Pages Function, with **Contents: read/write**, **Pull requests: read/write**, and **Actions: read/write**, **Checks: read**, and **Commit statuses: read** permissions. Using this token ensures GitHub CI and Cloudflare Git-integration webhooks run for the generated branch and pull request.
- `CLOUDFLARE_API_TOKEN`: Cloudflare API token with Pages Read and Pages Write permissions for this account/project.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account identifier.

The workflow uses the repository-scoped `JARVIS_GITHUB_TOKEN` for branch/PR creation and merging so GitHub CI and Cloudflare preview webhooks are triggered normally.

Do not put passwords, API keys, personal records or other secrets in an improvement request. The request is sent to GitHub Actions and the code-generation provider.

## Important operational limits

- This is full autonomy inside a deliberately narrow application-code boundary, not arbitrary shell access or unrestricted self-modification.
- The current implementation is disabled until all required secrets and bindings are configured. Missing configuration returns HTTP 503; no workflow is dispatched.
- Preview verification occurs before merge. Production is changed only after the preview is healthy. Cloudflare Pages keeps previous immutable deployments available for rollback.
- The workflow does not modify its own workflow, security/authentication code, backend API handlers, package manifests or lockfile.
- Cloudflare API list/rollback endpoints are documented at https://developers.cloudflare.com/pages/configuration/api/ and https://developers.cloudflare.com/api/pages/deployments/methods/rollback/.
