#!/usr/bin/env bash
# Renders each clip in slots.json to deliver/clips/<id>.mp4. Usage: tools/render_all.sh [id ...]
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p deliver/clips
python3 - "$@" <<'PY' | while read -r id start end; do
import json, sys
want = set(sys.argv[1:])
for c in json.load(open("slots.json"))["clips"]:
    if not want or c["id"] in want:
        print(c["id"], c["start"], c["end"])
PY
  echo "== $id ($start-$end)"
  npx --yes hyperframes@0.9.107 render --start "$start" --end "$end" -q delivery -o "deliver/clips/$id.mp4" </dev/null 2>&1 | grep -E "rendered in|rror" || true
done
