#!/usr/bin/env bash
# End-to-end smoke test: copies the stack into a fresh Laravel app, builds the
# images, starts the stack and checks that Laravel answers on /up.
#
#   tests/smoke/run.sh dev  /path/to/fresh-laravel-app
#   tests/smoke/run.sh prod /path/to/fresh-laravel-app
#
# Needs Docker with Compose v2 and curl. The app directory is modified (stack
# files copied in, .env rewritten) and its containers and volumes are removed
# at the end, so point it at a throwaway project.
set -euo pipefail

mode="${1:?usage: run.sh dev|prod APP_DIR}"
app="${2:?usage: run.sh dev|prod APP_DIR}"
stack="$(cd "$(dirname "$0")/../.." && pwd)"
port="${APP_PORT:-8080}"

case "$mode" in
    dev) compose=(docker compose) ;;
    prod) compose=(docker compose -f compose.yaml -f compose.prod.yaml) ;;
    *) echo "unknown mode: $mode" >&2; exit 2 ;;
esac

step() { printf '\n==> %s\n' "$*"; }

cleanup() {
    status=$?
    if [ "$status" -ne 0 ]; then
        step "failed, container status and logs"
        "${compose[@]}" ps -a || true
        "${compose[@]}" logs --no-color --tail=200 || true
    fi
    "${compose[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
    exit "$status"
}

step "copy the stack into $app"
cp -r "$stack/compose.yaml" "$stack/compose.override.yaml" "$stack/compose.prod.yaml" \
    "$stack/.dockerignore" "$stack/Makefile" "$stack/docker" "$app/"
cd "$app"
trap cleanup EXIT

step "merge .env.docker.example into .env"
# Drop every key the example sets (commented or not), then append the example.
while IFS= read -r key; do
    sed -i -E "/^#?[[:space:]]*${key}=/d" .env
done < <(grep -oE '^[A-Z0-9_]+=' "$stack/.env.docker.example" | tr -d '=')
cat "$stack/.env.docker.example" >> .env
set_env() { sed -i -E "s|^$1=.*|$1=$2|" .env; }
set_env DB_PASSWORD ci-db-password
set_env DB_ROOT_PASSWORD ci-root-password
set_env HOST_UID "$(id -u)"
set_env HOST_GID "$(id -g)"
set_env PHP_VERSION "${PHP_VERSION:-8.4}"
set_env APP_PORT "$port"
if [ "$mode" = prod ]; then
    set_env APP_ENV production
    set_env APP_DEBUG false
    # Files a real project may have; the image check below looks for them.
    touch storage/oauth-private.key database/database.sqlite
fi

step "build the $mode images"
"${compose[@]}" build

if [ "$mode" = prod ]; then
    step "no secrets or local databases in the image"
    # The marker proves that the container ran; without it an error would pass.
    found="$("${compose[@]}" run --rm --no-deps -T --entrypoint sh app -c \
        'ls -d .env auth.json storage/*.key database/*.sqlite* 2>/dev/null; echo checked')"
    [ "$found" = checked ] || { printf 'found in the image:\n%s\n' "$found" >&2; exit 1; }
    echo "none found"
fi

if [ "$mode" = dev ]; then
    step "composer install inside the app image"
    rm -rf vendor
    "${compose[@]}" run --rm --no-deps -T app composer install --no-interaction --prefer-dist --no-progress
fi

step "start the stack and wait for the healthchecks"
"${compose[@]}" up -d --wait --wait-timeout 300
"${compose[@]}" ps

step "migrate against MySQL"
"${compose[@]}" exec -T app php artisan migrate --force --no-interaction

step "check Redis from Laravel"
"${compose[@]}" exec -T app php artisan tinker --execute \
    'cache()->put("ci-smoke", "ok", 60); if (cache()->get("ci-smoke") !== "ok") { exit(1); } echo "redis ok", PHP_EOL;'

step "GET /up through nginx"
curl -fsS --retry 5 --retry-delay 2 --retry-all-errors "http://127.0.0.1:${port}/up" -o /dev/null
echo "/up returned 200"
curl -fsS "http://127.0.0.1:${port}/" -o /dev/null
echo "/ returned 200"

if [ "$mode" = dev ]; then
    step "files written in the container belong to the host user"
    "${compose[@]}" exec -T app touch storage/logs/ci-owner-check
    owner="$(stat -c %u storage/logs/ci-owner-check)"
    rm -f storage/logs/ci-owner-check
    [ "$owner" = "$(id -u)" ] || { echo "file owned by uid $owner, expected $(id -u)" >&2; exit 1; }
    echo "owned by uid $owner"
fi

step "smoke test passed ($mode)"
