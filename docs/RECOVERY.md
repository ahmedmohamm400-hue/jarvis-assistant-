# J.A.R.V.I.S. Backup and Recovery Protocol

## Safety rule
No risky refactor, dependency upgrade, deployment change, database migration, or destructive operation begins until a fresh backup has been created and verified. Work on feature branches and use pull requests; do not experiment directly on `main`.

## Current known-good checkpoint
- Tag: `recovery-known-good-2026-12-22`
- Commit: `573e02da7da5d4e21a5c27f25ebf16d951cbe99d`
- Meaning: Git source state after PR #8 was merged. This is a source checkpoint, not proof that the current live deployment or external services are healthy.

## Create a local full-history backup
From a clean checkout of the repository, run:

```bash
bash scripts/backup-repository.sh
```

The script refuses to run with uncommitted changes. It creates a timestamped directory outside the repository containing:
- `repository.bundle`: Git objects, commit history, branches and tags.
- `source.tar.gz`: a convenient source snapshot of the current commit.
- `backup-info.txt`: non-secret recovery metadata.
- `SHA256SUMS`: checksums, verified before the script finishes.

Set `JARVIS_BACKUP_ROOT` to choose another backup location. Copy the completed directory to a second, separate trusted storage location. A backup kept only on the same machine is not disaster recovery.

## Restore without overwriting the current project
Use a new, empty destination:

```bash
bash scripts/restore-repository.sh \
  /path/to/backup/repository.bundle \
  /path/to/new-jarvis-recovery \
  recovery-known-good-2026-12-22
```

The restore script verifies the bundle, clones it into a new directory, checks out the selected ref, and runs `git fsck --full`. It refuses to overwrite an existing destination. Validate the recovered project with `npm ci` and `npm run verify` before deploying it.

## Before each risky change
1. Confirm `main` is healthy and record the live deployment URL and current deployment identifier.
2. Ensure the working tree is clean; create and verify a fresh bundle using the backup script.
3. Copy the backup to independent storage and confirm its checksum.
4. Record the current production commit, deployment settings, database identifiers, migration state, and required secret *names*.
5. Never put API tokens, passwords, private keys, or `.env` values into backups, commits, logs, or this runbook.
6. Make the change on a feature branch; require CI and review before merging.
7. Deploy to preview/staging first where available. Confirm a rollback route before production deployment.

## Recovery sequence
1. Stop further deployments and changes.
2. Identify the last known-good commit/tag and matching backup.
3. Restore the bundle into a new directory using the restore script.
4. Install dependencies and run `npm run verify`.
5. Restore provider configuration through authenticated provider dashboards/connectors; inject secrets from a secure secret manager.
6. Restore external data only from a separately verified database backup. Do not assume a Git rollback reverses D1, KV, Vectorize, or other persistent state.
7. Deploy the recovered build, then run smoke tests against the live application.
8. Record the incident, restored commit, deployment ID, and any data loss or migration actions.

## What this protocol does not yet back up
Cloudflare Pages configuration, D1 database contents, KV, Vectorize, environment secrets, and live deployment artifacts require separate provider-level exports and restore tests. The connected Cloudflare API currently returns authentication errors, so those resources have not been inspected or backed up. Do not treat this repository backup as protection for those services.

## Recovery drill
Before calling this system fully operational, perform a drill in a separate directory: create a fresh backup, verify checksums, restore to a new directory, run `npm ci` and `npm run verify`, and compare the restored commit to the intended checkpoint. Do not test by overwriting production or the active working copy.
