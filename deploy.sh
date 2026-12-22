#!/usr/bin/env bash
set -euo pipefail
: "${TUTOR_DATA_VOLUME:?set the existing production volume}" "${OLD_COMPOSE:?original compose path}"
new=(docker compose -f docker-compose.tutor.yml)
[[ -f .env ]] || { echo "Missing existing production .env" >&2; exit 1; }
old=(docker compose -f "$OLD_COMPOSE")
"${new[@]}" config -q
for component in frontend backend; do
  docker image inspect "excalidash-$component:tutor-0.7.0-1" >/dev/null
done
id=$("${old[@]}" ps -q backend)
[[ -n "$id" && "$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/app/prisma"}}{{.Name}}{{end}}{{end}}' "$id")" == "$TUTOR_DATA_VOLUME" ]]
# Abort on an accidental change to the running instance's secrets.
docker inspect "$id" | python3 -c '
import json,subprocess,sys
env=dict(x.split("=",1) for x in json.load(sys.stdin)[0]["Config"]["Env"])
cfg=json.loads(subprocess.check_output(["docker","compose","-f","docker-compose.tutor.yml","config","--format","json"]))["services"]["backend"]["environment"]
for key in ["JWT_SECRET","CSRF_SECRET","API_KEY_HASH_PEPPER","AUTH_MODE","DATABASE_URL"]:
    if env.get(key)!=cfg.get(key): sys.exit("Check existing setting "+key)
'
for component in backend frontend; do
  docker tag "$(docker inspect -f '{{.Image}}' "$("${old[@]}" ps -q "$component")")" "excalidash-$component:pre-tutor"
done
"${old[@]}" stop frontend backend
if ! bash backup.sh; then "${old[@]}" start backend frontend; exit 1; fi
if ! "${new[@]}" up -d --wait --wait-timeout 420 --pull never; then
  echo "Deployment failed. Check logs and run bash rollback.sh." >&2
  exit 1
fi
