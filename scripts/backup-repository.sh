#!/usr/bin/env bash
set -Eeuo pipefail

# Creates a full Git-history bundle and a source snapshot outside the repository.
# Run from any directory inside the repository: bash scripts/backup-repository.sh

REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "Run this script from inside a Git repository." >&2
  exit 1
}
cd "$REPO_ROOT"

if [[ -n "$(git status --porcelain)" ]]; then
  echo "Refusing backup: working tree is not clean. Commit or deliberately preserve changes first." >&2
  git status --short >&2
  exit 1
fi

BACKUP_ROOT="${JARVIS_BACKUP_ROOT:-$(dirname "$REPO_ROOT")/jarvis-backups}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
COMMIT="$(git rev-parse HEAD)"
BRANCH="$(git branch --show-current)"
RECOVERY_TAG="${JARVIS_RECOVERY_TAG:-recovery-known-good-$(date -u +%Y-%m-%d)}"
DEST="$BACKUP_ROOT/$STAMP-$COMMIT"

mkdir -p "$DEST"
# Bundle contains Git objects and all local refs (branches and tags), unlike a source ZIP.
git bundle create "$DEST/repository.bundle" --all
git bundle verify "$DEST/repository.bundle"
# Use a portable tar stream and gzip rather than relying on a tar.gz archive format name.
git archive --format=tar "$COMMIT" | gzip -n > "$DEST/source.tar.gz"

cat > "$DEST/backup-info.txt" <<EOF
J.A.R.V.I.S. repository recovery backup
UTC timestamp: $STAMP
Repository: $(git config --get remote.origin.url || printf 'origin remote not configured')
Original branch: $BRANCH
Commit: $COMMIT
Recovery tag: $RECOVERY_TAG
Working tree: clean
Contents: repository.bundle (full Git history and refs), source.tar.gz (source snapshot)
Secrets: intentionally excluded; restore credentials separately through the relevant provider.
EOF

if command -v sha256sum >/dev/null 2>&1; then
  (cd "$DEST" && sha256sum repository.bundle source.tar.gz backup-info.txt > SHA256SUMS && sha256sum --check SHA256SUMS)
elif command -v shasum >/dev/null 2>&1; then
  (cd "$DEST" && shasum -a 256 repository.bundle source.tar.gz backup-info.txt > SHA256SUMS && shasum -a 256 --check SHA256SUMS)
else
  echo "No SHA-256 utility found (need sha256sum or shasum)." >&2
  exit 1
fi

echo "Backup verified: $DEST"
echo "Store a second copy of this directory in a separate trusted location."
