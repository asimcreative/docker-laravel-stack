# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.0.3] - 2026-12-21

### Security

- `.dockerignore` now leaves out private keys in `storage/` (`*.key`, for example the Laravel Passport keys) and local SQLite databases in `database/`. The production image copies the whole project, so both were baked into its layers although git ignores them. If you built and pushed such an image, replace the keys. The smoke test checks the production image for these files.

### Fixed

- Queue worker: the development worker used `--timeout=90`, the same as Laravel's default `retry_after` of 90 seconds, so with more than one worker a slow job could be started again while the first worker was still running it. Both workers now use `--timeout=60`. The stop grace period is 75 seconds instead of 60, so a job that starts just before a deploy can finish or time out by itself.

## [1.0.2] - 2026-12-17

### Fixed

- Production override: `queue` and `scheduler` now wait until `app` is healthy. All three mount the `app-storage` volume, and when they were created at the same time on a fresh volume, Docker could fail with `failed to mkdir .../app-storage/_data/app: file exists` while it filled the volume from the image. Found by the new CI smoke test.
- `npm test` now runs on Node.js 20. The quoted glob argument only works on Node.js 21 and newer, so the static checks failed to start on Node.js 20.

### Added

- CI on GitHub Actions: the static checks on Node.js 20, 22 and 24, and a smoke test (`tests/smoke/run.sh`) that builds the images, starts the stack against a fresh Laravel app and checks MySQL, Redis and `/up` through nginx.

## [1.0.1] - 2026-12-16

### Changed

- README: states plainly what the tests cover (static checks of the config files) and what they do not (no image is built and no container is started), and how to try the stack yourself before relying on it. The production override is described as a starting point to review, not a finished deployment.

## [1.0.0] - 2026-12-16

### Added

- PHP-FPM image (`php:8.4-fpm-alpine`, 8.3 supported) with pdo_mysql, mbstring, bcmath, intl, zip, gd, opcache, pcntl and redis (PECL), verified at build time.
- `www-data` re-mapped to the host UID/GID via `HOST_UID` / `HOST_GID` build args.
- Services: app, nginx, mysql 8.4, redis 7, queue worker, scheduler (`schedule:work`), Mailpit and an optional Vite `node` service (`vite` profile).
- Healthchecks for php-fpm, nginx, MySQL and Redis with `service_healthy` ordering.
- Xdebug in the development image, controlled by `XDEBUG_MODE` (off by default).
- `testing` database created on the first MySQL start.
- Production override: multi-stage build (Composer `--no-dev`, Vite build), OPcache without timestamp checks, `artisan optimize` on start, shared `storage/` volume, nginx image with `public/` baked in.
- Makefile targets: up, down, build, restart, ps, shell, artisan, composer, npm, vite, migrate, fresh, test, logs and prod-* equivalents.
- Static test suite (`npm test`) for compose files, env example, nginx config, Dockerfile, php.ini files, Makefile and entrypoint helpers.
