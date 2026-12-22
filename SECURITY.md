# Security policy

## Supported deployment

The actively maintained deployment is Cloudflare Pages. Deployment is manual: run the Cloudflare Pages workflow on `main` for Production, or on any other branch for a Preview.

## Reporting a vulnerability

Please do not report exploitable vulnerabilities in public issues or discussions. Use GitHub's private vulnerability reporting feature for this repository, or contact the repository owner privately through GitHub. Include the affected route or file, impact, and concise reproduction steps. Do not include real user data, API keys, session cookies, or other credentials.

## Secret handling

Provider credentials belong in Cloudflare Pages secrets or GitHub Actions secrets. Never commit secrets, local `.env` files, production exports, personal backups, or session data. Rotate any credential that is accidentally exposed.
