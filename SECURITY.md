# Security policy

## Supported deployment

The actively maintained deployment is Cloudflare Pages. Pushes to `main` run verification and deploy to Production. Run the Cloudflare Pages workflow manually on another branch to deploy a Preview. The workflow fails unless the required Cloudflare credentials are configured.

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in public issues or discussions. Use GitHub's private vulnerability reporting feature for this repository, or contact the repository owner privately through GitHub. Include the affected route or file, impact, and concise reproduction steps. Do not include real user data, API keys, session cookies, or other credentials.

## Secret handling

Provider credentials belong in Cloudflare Pages secrets or GitHub Actions secrets. Never commit secrets, local `.env` files, production exports, personal backups, or session data. Rotate any credential that is accidentally exposed.
