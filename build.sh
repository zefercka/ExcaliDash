#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
tag=tutor-0.7.0-1
for component in backend frontend; do
  docker build --platform linux/amd64 -t "excalidash-$component:$tag" -f "$component/Dockerfile" .
done
mkdir -p artifacts
docker save "excalidash-backend:$tag" "excalidash-frontend:$tag" | gzip > "artifacts/$tag.tar.gz"
