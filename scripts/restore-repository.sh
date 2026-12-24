#!/usr/bin/env bash
set -Eeuo pipefail

# Restores into a NEW directory. It never overwrites an existing working copy.
# Usage: bash scripts/restore-repository.sh /path/to/repository.bundle /new/restore/path [ref]

BUNDLE="${1:-}"
DEST="${2:-}"
REF="${3:-${JARVIS_RESTORE_REF:-main}}"

if [[ -z "$BUNDLE" || -z "$DEST" ]]; then
  echo "Usage: bash scripts/restore-repository.sh <repository.bundle> <new-destination> [git-ref]" >&2
  exit 2
fi
if [[ ! -f "$BUNDLE" ]]; then
  echo "Bundle not found: $BUNDLE" >&2
  exit 1
fi
if [[ -e "$DEST" ]]; then
  echo "Refusing restore: destination already exists: $DEST" >&2
  exit 1
fi

git bundle verify "$BUNDLE"
mkdir -p "$(dirname "$DEST")"
git clone "$BUNDLE" "$DEST"
if [[ -z "${3:-}" && -z "${JARVIS_RESTORE_REF:-}" ]] && ! git -C "$DEST" rev-parse --verify --quiet "$REF" >/dev/null; then
  REF="HEAD"
fi
git -C "$DEST" checkout --detach "$REF"
git -C "$DEST" fsck --full

echo "Repository restored and checked at: $DEST"
echo "This restores Git source and history only. Reconfigure provider secrets and restore external data separately."
