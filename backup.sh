#!/usr/bin/env bash
set -euo pipefail
umask 077
: "${TUTOR_DATA_VOLUME:?set the existing named volume}"
docker volume inspect "$TUTOR_DATA_VOLUME" >/dev/null
if [[ -n $(docker ps -q --filter "volume=$TUTOR_DATA_VOLUME") ]]; then
  echo "Stop writers before backing up the SQLite volume" >&2
  exit 1
fi
mkdir -p backups
file=$(mktemp backups/tutor-XXXXXXXX.tar)
docker run --rm --network none --user 0 --entrypoint tar -v "$TUTOR_DATA_VOLUME:/data:ro" excalidash-backend:tutor-0.7.0-1 -C /data -cf - . > "$file"
tar tf "$file" | grep -Fx './dev.db' >/dev/null
sha256sum "$file" > "$file.sha256"
echo "$file"
