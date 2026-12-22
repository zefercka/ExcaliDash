#!/usr/bin/env bash
set -euo pipefail
: "${OLD_COMPOSE:?original compose path}" "${TUTOR_DATA_VOLUME:?existing volume}"
for component in backend frontend; do
  docker image inspect "excalidash-$component:pre-tutor" >/dev/null
done
docker compose -f "$OLD_COMPOSE" -f - config -q <<'EOF'
services:
  backend:
    image: excalidash-backend:pre-tutor
  frontend:
    image: excalidash-frontend:pre-tutor
EOF
docker compose -f docker-compose.tutor.yml stop frontend backend
docker compose -f "$OLD_COMPOSE" -f - up -d --wait --pull never --no-build <<'EOF'
services:
  backend:
    image: excalidash-backend:pre-tutor
  frontend:
    image: excalidash-frontend:pre-tutor
EOF
