#!/bin/sh
# Entrypoint for the app, queue and scheduler containers.
#
# - Accepts php-fpm flags directly (e.g. `-F`), like the official image.
# - Makes sure Laravel's writable directories exist (a fresh named volume
#   mounted over storage/ starts empty in some setups).
# - Runs `php artisan optimize` when LARAVEL_OPTIMIZE is true (production).
set -eu

# is_true VALUE: succeeds for 1/true/yes/on (any case).
is_true() {
    case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
        1 | true | yes | on) return 0 ;;
        *) return 1 ;;
    esac
}

# ensure_storage_dirs [BASE]: create the directories Laravel writes to.
ensure_storage_dirs() {
    base="${1:-.}"
    for dir in \
        storage/app/public \
        storage/framework/cache/data \
        storage/framework/sessions \
        storage/framework/testing \
        storage/framework/views \
        storage/logs \
        bootstrap/cache; do
        if [ ! -d "$base/$dir" ]; then
            mkdir -p "$base/$dir" 2>/dev/null ||
                echo "laravel-entrypoint: warning: cannot create $base/$dir" >&2
        fi
    done
}

main() {
    # `docker run image -F` style: treat leading flags as php-fpm options.
    case "${1:-}" in
        -*) set -- php-fpm "$@" ;;
        "") set -- php-fpm ;;
    esac

    if [ -f artisan ]; then
        ensure_storage_dirs .
        if is_true "${LARAVEL_OPTIMIZE:-false}"; then
            echo "laravel-entrypoint: caching config, events, routes and views" >&2
            php artisan optimize --no-interaction
        fi
    fi

    exec "$@"
}

# Tests source this file with LARAVEL_ENTRYPOINT_SOURCED=1 to reach the helpers.
if [ "${LARAVEL_ENTRYPOINT_SOURCED:-0}" != "1" ]; then
    main "$@"
fi
