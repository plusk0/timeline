#!/usr/bin/env bash
# Builds dist/timeline-<version>.zip: only what is needed to run the app (e.g. from a USB stick).
# Usage: scripts/make-release.sh v1.0.0   (packs the committed state of HEAD)
set -euo pipefail
version="${1:?usage: $0 <version>}"
cd "$(dirname "$0")/.."
mkdir -p dist
out="dist/timeline-${version}.zip"
rm -f "$out"
git archive --format=zip --prefix="timeline-${version}/" -o "$out" HEAD \
  index.html Timeline.cmd README.md LICENSE css js examples docs
echo "$out ($(du -h "$out" | cut -f1))"
