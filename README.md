# Docker Laravel Stack: Docker Compose for Laravel 12 and 13 with Nginx, MySQL and Redis

docker-laravel-stack is a free, open-source Docker Compose setup for Laravel developers that runs PHP-FPM, Nginx, MySQL, Redis, Mailpit, a queue worker and the scheduler with one `make up`, plus an optional production override. Built by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

Get it: `git clone https://github.com/asimcreative/docker-laravel-stack.git`, then copy the files into your Laravel project (see [Quick start](#quick-start-existing-laravel-project)).

[![CI](https://github.com/asimcreative/docker-laravel-stack/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/docker-laravel-stack/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

A drop-in Docker Compose stack for Laravel 12 and 13. Copy a handful of files into your project, run `make up`, and you get PHP-FPM, Nginx, MySQL, Redis, Mailpit, a queue worker and the scheduler. Files you create inside the containers are owned by your own user, and Xdebug stays off until you turn it on. An optional production override builds lean images with OPcache tuned and no dev tooling.

> **What is tested:** CI builds the images with `docker compose build`, starts the stack against a fresh Laravel app and waits for every healthcheck, runs the migrations against MySQL, writes and reads the Redis cache from Laravel, and gets a 200 from `/up` through nginx. It does this for the development stack (PHP 8.3 with Laravel 12, PHP 8.4 with Laravel 13) and for the production override (PHP 8.4 with Laravel 12 and 13), on GitHub's Ubuntu runners. It does not cover Docker Desktop on macOS or Windows, Xdebug, mail delivery to Mailpit, the Vite dev server, a queue job being processed, TLS, or your own app's dependencies. Treat the production override as a starting point to review, not a finished deployment.

```
browser ──▶ nginx :8080 ──▶ app (php-fpm 8.4) ──▶ mysql 8.4
                               │                 └▶ redis 7
                 queue worker ─┤ scheduler        mailpit (SMTP 1025, UI 8025)
                               └ node / vite (optional)
```

## Sample output

From the CI smoke test (development stack, PHP 8.4, Laravel 13, a fresh Laravel app in a folder named `app`, GitHub's Ubuntu runner): `docker compose ps` after `docker compose up -d --wait`, then the remaining checks of `tests/smoke/run.sh`. Image pull and build logs are left out.

```text
NAME              IMAGE                    COMMAND                  SERVICE     CREATED          STATUS                    PORTS
app-app-1         laravel-app:dev          "laravel-entrypoint …"   app         22 seconds ago   Up 11 seconds (healthy)   9000/tcp
app-mailpit-1     axllent/mailpit:latest   "/mailpit"               mailpit     22 seconds ago   Up 22 seconds (healthy)   127.0.0.1:1025->1025/tcp, 127.0.0.1:8025->8025/tcp, 1110/tcp
app-mysql-1       mysql:8.4                "docker-entrypoint.s…"   mysql       22 seconds ago   Up 22 seconds (healthy)   127.0.0.1:3306->3306/tcp, 33060/tcp
app-nginx-1       nginx:alpine             "/docker-entrypoint.…"   nginx       22 seconds ago   Up 5 seconds (healthy)    127.0.0.1:8080->80/tcp
app-queue-1       laravel-app:dev          "laravel-entrypoint …"   queue       22 seconds ago   Up 11 seconds             9000/tcp
app-redis-1       redis:7-alpine           "docker-entrypoint.s…"   redis       22 seconds ago   Up 22 seconds (healthy)   127.0.0.1:6379->6379/tcp
app-scheduler-1   laravel-app:dev          "laravel-entrypoint …"   scheduler   22 seconds ago   Up 11 seconds             9000/tcp

==> migrate against MySQL

   INFO  Preparing database.

  Creating migration table ....................................... 7.33ms DONE

   INFO  Running migrations.

  0001_01_01_000000_create_users_table .......................... 21.84ms DONE
  0001_01_01_000001_create_cache_table .......................... 12.34ms DONE
  0001_01_01_000002_create_jobs_table ........................... 22.76ms DONE


==> check Redis from Laravel
redis ok

==> GET /up through nginx
/up returned 200
/ returned 200

==> files written in the container belong to the host user
owned by uid 1001

==> smoke test passed (dev)
```

## Features

- **PHP-FPM on Alpine** (`php:8.4-fpm-alpine`, or 8.3) with `pdo_mysql`, `mbstring`, `bcmath`, `intl`, `zip`, `gd` (freetype, jpeg, webp), `opcache`, `pcntl` and `redis` (from PECL). The build fails if any of them is missing.
- **No root-owned files.** The image maps `www-data` to your host UID/GID through build args, and the containers run as that user.
- **Separate queue and scheduler containers** (`queue:work` / `schedule:work`). They run under `init`, so a worker finishes its current job before it stops.
- **Healthchecks** on php-fpm (FastCGI ping), nginx, MySQL and Redis. Dependent services wait until those report healthy.
- **Named volumes** for MySQL and Redis data, plus a shared `storage/` volume in production.
- **Xdebug switched by an env var.** `XDEBUG_MODE=off` by default, and you can change it per command.
- **A `testing` database** is created on first start, so tests stay out of your development data.
- **Localhost-only ports by default.** MySQL, Redis and Mailpit are not exposed to your network.
- **An optional production override:** multi-stage build (Composer `--no-dev`, Vite build), OPcache without timestamp checks, `artisan optimize` on start, no bind mounts, and only nginx published.
- **A Makefile** with `up`, `down`, `shell`, `artisan`, `composer`, `npm`, `migrate`, `fresh`, `test`, `logs` and more, plus plain `docker compose` equivalents for Windows.

## Requirements

- Docker Engine 24+ with the Compose v2 plugin (`docker compose version`), or Docker Desktop. BuildKit, the default builder, is required.
- A Laravel 12 or 13 project (PHP 8.3 or newer).
- `make` (optional): preinstalled on most Linux and macOS systems. On Windows, see [Without make](#without-make-windows).
- Windows: Docker Desktop with the WSL 2 backend. Keep the project **inside the WSL filesystem** (for example `~/code/myapp`, not `/mnt/c/...`); bind mounts from the Windows drive are many times slower.

## What's in the box

```
compose.yaml               shared services (app, queue, scheduler, nginx, mysql, redis)
compose.override.yaml      development: bind mounts, ports, Xdebug, mailpit, node
compose.prod.yaml          production: baked images, storage volume, nginx on :80
.env.docker.example        every variable the stack reads
.dockerignore              keeps .env, vendor, node_modules out of images
Makefile                   shortcuts (make help)
docker/
  php/Dockerfile           stages: base, dev, vendor, assets, prod, web
  php/php-dev.ini          development overrides
  php/php-prod.ini         production overrides (OPcache tuned)
  php/xdebug.ini           Xdebug settings read from env vars
  php/php-fpm.d/zz-app.conf  FPM pool: ping for healthcheck, clear_env = no
  php/entrypoint.sh        storage dirs, optional artisan optimize
  nginx/default.conf       Laravel server block
  mysql/initdb/            creates the `testing` database on first start
```

## Quick start (existing Laravel project)

1. **Copy the stack into your project root.** From a clone of this repository:

   ```bash
   cp -r compose.yaml compose.override.yaml compose.prod.yaml .dockerignore Makefile docker/ /path/to/your-app/
   ```

   If your project already has a `.dockerignore` or `Makefile`, merge the two by hand.

2. **Add the stack settings to your `.env`.** Append the contents of `.env.docker.example` and remove any older duplicates (`DB_*`, `REDIS_*`, `MAIL_*`, `APP_URL`):

   ```bash
   cat .env.docker.example >> /path/to/your-app/.env
   ```

   Then set at least these:

   | Variable | What to put there |
   |---|---|
   | `DB_PASSWORD` | any password; it is used when the database is created |
   | `DB_ROOT_PASSWORD` | a different password for MySQL root |
   | `DB_USERNAME` | any name except `root` |
   | `HOST_UID` / `HOST_GID` | output of `id -u` / `id -g` (Linux, WSL). The defaults are fine for Docker Desktop on macOS/Windows |

   Laravel's default `.env` uses SQLite. Replace `DB_CONNECTION=sqlite` with the MySQL block from the example.

3. **Build, install dependencies and start:**

   ```bash
   docker compose build
   docker compose run --rm --no-deps app composer install
   make up            # or: docker compose up -d
   make migrate       # or: docker compose exec app php artisan migrate
   ```

4. Open <http://localhost:8080>. Mailpit is at <http://localhost:8025>.

`make ps` shows the health of each container. The first MySQL start takes 20 to 40 seconds while it initialises the data volume.

## Configuration

All values are read from your project's `.env`, which Compose loads automatically.

| Variable | Default | Purpose |
|---|---|---|
| `COMPOSE_PROJECT_NAME` | folder name | Prefix for container, network and volume names |
| `HOST_UID` / `HOST_GID` | `1000` | UID/GID that `www-data` is mapped to inside the PHP image. Rebuild after changing |
| `PHP_VERSION` | `8.4` | PHP image line (`8.3` or `8.4`). Rebuild after changing |
| `NODE_VERSION` | `24` | Node image used by the `node` service and the production asset build |
| `APP_IMAGE` / `APP_IMAGE_TAG` | `laravel-app` / `latest` | Names of the built images (dev images are tagged `:dev`) |
| `BIND_ADDRESS` | `127.0.0.1` | Host address that development ports bind to |
| `APP_PORT` | `8080` (dev), `80` (prod) | Host port for nginx |
| `FORWARD_DB_PORT` | `3306` | MySQL on the host, for GUI clients (dev only) |
| `FORWARD_REDIS_PORT` | `6379` | Redis on the host (dev only) |
| `FORWARD_MAILPIT_PORT` | `1025` | Mailpit SMTP on the host (dev only) |
| `FORWARD_MAILPIT_DASHBOARD_PORT` | `8025` | Mailpit web UI (dev only) |
| `VITE_PORT` | `5173` | Vite dev server (dev only) |
| `XDEBUG_MODE` | `off` | `off`, `debug`, `coverage`, `develop`, `profile`, `trace` or a combination |
| `XDEBUG_CLIENT_HOST` | `host.docker.internal` | Where your IDE listens |
| `XDEBUG_CLIENT_PORT` | `9003` | IDE port |
| `XDEBUG_START_WITH_REQUEST` | `trigger` | `trigger` (browser extension / `XDEBUG_TRIGGER`) or `yes` |
| `DB_DATABASE` / `DB_USERNAME` / `DB_PASSWORD` | required | Created by the MySQL container on first start and used by Laravel |
| `DB_ROOT_PASSWORD` | required | MySQL root password (container only) |

Laravel itself must point at the service names: `DB_HOST=mysql`, `REDIS_HOST=redis`, `MAIL_HOST=mailpit`, `MAIL_PORT=1025`. The example file already has these.

The MySQL variables are only applied when the `mysql-data` volume is first created. Changing them later does not change the existing database. Use SQL, or `docker compose down -v` if losing the data is acceptable.

## Common tasks

| Task | make | docker compose |
|---|---|---|
| Start / stop | `make up` / `make down` | `docker compose up -d` / `docker compose down` |
| Rebuild the PHP image | `make build` | `docker compose build` |
| Shell in the app container | `make shell` | `docker compose exec app sh` |
| Artisan | `make artisan ARGS="route:list"` | `docker compose exec app php artisan route:list` |
| Composer | `make composer ARGS="require spatie/laravel-data"` | `docker compose exec app composer require spatie/laravel-data` |
| npm | `make npm ARGS="install"` | `docker compose run --rm --no-deps node npm install` |
| Vite dev server | `make vite` | `docker compose --profile vite up -d node` |
| Migrate | `make migrate` | `docker compose exec app php artisan migrate` |
| Fresh database + seed | `make fresh` | `docker compose exec app php artisan migrate:fresh --seed` |
| Tests | `make test ARGS="--parallel"` | `docker compose exec app php artisan test --parallel` |
| Logs | `make logs SERVICE=queue` | `docker compose logs -f --tail=100 queue` |
| Status / health | `make ps` | `docker compose ps` |

Run `make help` to see every target.

### Without make (Windows)

Every target is a single `docker compose` command (right-hand column above), so PowerShell or CMD works without extra tools. If you want `make` anyway, use it inside WSL (`sudo apt install make`), or install it on Windows with `winget install GnuWin32.Make`, `choco install make` or `scoop install make`.

### Xdebug

1. Set `XDEBUG_MODE=debug` in `.env` and run `docker compose up -d` (this recreates the app container with the new value; no rebuild needed).
2. In your IDE, listen on port 9003 and map the project root to `/var/www/html`.
3. Start a request with the Xdebug browser extension, or set `XDEBUG_START_WITH_REQUEST=yes` to debug every request.

Xdebug reads `XDEBUG_MODE` itself, so you can also switch it per command without touching `.env`:

```bash
docker compose exec -e XDEBUG_MODE=coverage app php artisan test --coverage
```

With `XDEBUG_MODE=off`, Xdebug does nothing and adds next to no overhead, and Composer does not complain about it. Xdebug is not installed in the production image.

### Vite

The `node` service only starts with the `vite` profile (`make vite`). Add this to `vite.config.js` so the browser connects to the forwarded port, and so file watching works on bind mounts:

```js
export default defineConfig({
    server: {
        host: '0.0.0.0',
        port: 5173,
        hmr: { host: 'localhost' },
        watch: { usePolling: true }, // only needed on Windows/macOS bind mounts
    },
    // plugins: [...]
});
```

### Running tests against MySQL

A `testing` database is created on the first MySQL start, and `DB_USERNAME` has full access to it. Laravel's `phpunit.xml` often sets `DB_CONNECTION=sqlite` and `DB_DATABASE=:memory:`, and that works in the container as is. To run the suite against MySQL instead, change those two lines in `phpunit.xml`:

```xml
<env name="DB_CONNECTION" value="mysql"/>
<env name="DB_DATABASE" value="testing"/>
```

Do not let tests that use `RefreshDatabase` run against `DB_DATABASE` from `.env`: they would wipe your development data.

## Production

The production override builds two images from the same Dockerfile:

- `laravel-app:<tag>`: PHP-FPM with your code, `composer install --no-dev`, an optimised autoloader, the Vite build, `php.ini-production` and OPcache with `validate_timestamps=0`. The app, queue and scheduler all use it.
- `laravel-app-web:<tag>`: nginx with your `public/` directory baked in.

```bash
# on the server, in the project directory, with a production .env
make prod-build        # docker compose -f compose.yaml -f compose.prod.yaml build
make prod-up           # docker compose -f compose.yaml -f compose.prod.yaml up -d
make prod-migrate      # ... exec app php artisan migrate --force
```

How it behaves:

- `.env` is **not** copied into the image. Compose passes it to the containers through `env_file`, and PHP-FPM keeps the environment (`clear_env = no`).
- On start, each PHP container runs `php artisan optimize` (config, events, routes, views). If that fails, the container exits instead of serving a broken app. Set `LARAVEL_OPTIMIZE=false` to turn this off.
- `storage/` lives in the `app-storage` volume, shared by app, queue, scheduler and (read-only) nginx, so uploads in `storage/app/public` survive deploys.
- Only nginx is published (`APP_PORT`, default 80). MySQL and Redis are only reachable on the internal Compose network.
- TLS is not terminated here. Put Caddy, Traefik, a host nginx with Certbot or a cloud load balancer in front, and configure `TrustProxies` in Laravel.
- Set `APP_ENV=production`, `APP_DEBUG=false`, a real `APP_KEY` and strong database passwords. `LOG_CHANNEL=stderr` sends logs to `docker compose logs`.

Before the first deploy, build and start the production images on a staging machine and check the app, queue and scheduler logs. CI builds and starts these images for a fresh Laravel app only, not with your app's dependencies, assets or data.

To deploy a new version: `git pull`, `make prod-build`, `make prod-up`, then `make prod-migrate` if needed. Compose recreates only the containers whose image changed.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `required variable DB_PASSWORD is missing a value` | Set `DB_PASSWORD`, `DB_ROOT_PASSWORD`, `DB_DATABASE` and `DB_USERNAME` in `.env`. Compose refuses to start without them |
| MySQL exits with `MYSQL_USER="root"` | Use a different `DB_USERNAME`; the root user already exists |
| `Access denied for user` after changing DB passwords | The credentials are fixed when the volume is created. Change them in MySQL, or `docker compose down -v` (deletes data) |
| `Permission denied` on `storage/` or `vendor/`, or files owned by an odd user | Set `HOST_UID`/`HOST_GID` to `id -u`/`id -g`, then `docker compose build --no-cache app` and `docker compose up -d` |
| `Bind for 127.0.0.1:3306 failed: port is already allocated` | A local MySQL is already running. Change `FORWARD_DB_PORT` (for example 3307), or stop the local service |
| 502 Bad Gateway | `docker compose ps` should show `app` healthy. Check `make logs SERVICE=app`. Running `composer install` usually fixes a missing `vendor/` |
| `app` stays unhealthy | `docker compose exec app php-fpm -t` tests the FPM config; look for errors in `docker compose logs app` |
| Xdebug does not stop at breakpoints | Check `XDEBUG_MODE=debug` with `docker compose exec app php -i \| grep xdebug.mode`, the path mapping to `/var/www/html`, and that your firewall allows port 9003. On Linux, `host.docker.internal` comes from `extra_hosts` |
| Vite assets 404 or HMR does not connect | Set `server.hmr.host = 'localhost'` (see [Vite](#vite)) and make sure `public/hot` is not left over from a stopped dev server |
| Very slow responses on Windows/macOS | Keep the project in the WSL filesystem (Windows). On macOS, enable VirtioFS in Docker Desktop |
| A slow job runs twice, or fails with `has been attempted too many times` | The worker stops a job after 60 seconds (`--timeout`), and Redis hands it out again after 90 (`REDIS_QUEUE_RETRY_AFTER`). For longer jobs raise three values in this order: `--timeout` in the `queue` command, `stop_grace_period` above it, and `REDIS_QUEUE_RETRY_AFTER` above it as well |
| Queue does not pick up code changes | In development, `queue:listen` reloads per job. In production, deploy a new image, or run `php artisan queue:restart` |

## Security notes

- Development ports bind to `127.0.0.1` (`BIND_ADDRESS`), so your database, Redis and Mailpit are not exposed on public Wi-Fi.
- No credentials have defaults. Compose refuses to start until you set the database passwords yourself.
- The PHP containers run as an unprivileged user. A host UID or GID of 0 is ignored, so the app user never becomes root. Production PHP containers also set `no-new-privileges`.
- `.env`, `auth.json`, private keys in `storage/` (`*.key`), local SQLite databases, `vendor/` and `node_modules/` are excluded from the build context by `.dockerignore`, so they are never baked into image layers. If your app uses Laravel Passport, pass its keys through `PASSPORT_PRIVATE_KEY` and `PASSPORT_PUBLIC_KEY` in the production `.env`.
- nginx only executes `public/index.php`. Other `.php` files return 404, dotfiles (except `.well-known`) are denied, and `server_tokens` and `X-Powered-By` are hidden.
- Mailpit accepts any SMTP credentials and is part of the development override only. Do not expose it publicly.
- Images follow moving major tags (`mysql:8.4`, `redis:7-alpine`, `nginx:alpine`, `php:8.4-fpm-alpine`). Rebuild regularly (`docker compose build --pull`) to pick up security fixes, or pin digests if you need reproducible builds.

## Testing this repository

Two layers, both run in CI on every push and pull request.

**Static checks** need only Node.js 20+, not Docker:

```bash
npm install
npm test
```

They cover:

- the compose files parse, and the required services, healthchecks, volumes and port bindings are present
- every `${VAR}` has an entry in `.env.docker.example`
- the nginx config is structurally sound and contains the required directives
- the Dockerfile stages, extensions and users are correct
- the Makefile targets exist
- `sh -n` passes, and the entrypoint's helper functions behave as expected (unit tests)

`shellcheck` runs too when it is installed.

**Smoke test** (`tests/smoke/run.sh`) needs Docker with Compose v2 and a throwaway Laravel app:

```bash
composer create-project laravel/laravel /tmp/smoke-app
tests/smoke/run.sh dev /tmp/smoke-app     # or: prod
```

It copies the stack into the app, merges `.env.docker.example` into its `.env`, runs `docker compose build`, runs `composer install` inside the app image (dev), starts the stack with `--wait`, runs `artisan migrate`, writes and reads a value through the Redis cache, requests `/up` and `/` through nginx, checks that files written in the container belong to your user (dev) and that no `.env`, key or SQLite file ended up in the image (prod), and finally removes the containers and volumes.

## FAQ

### Is it free?

Yes. It is open source under the MIT licence. Copy the files into any project, personal or commercial.

### Which Laravel and PHP versions does it support?

Laravel 12 and 13 on PHP 8.3 or 8.4 (`PHP_VERSION`). CI builds and boots the development stack with PHP 8.3 and Laravel 12 and with PHP 8.4 and Laravel 13, and the production override with PHP 8.4 and Laravel 12 and 13.

### Does it work on Windows and macOS?

It runs on Docker Desktop; on Windows use the WSL 2 backend and keep the project inside the WSL filesystem, because bind mounts from the Windows drive are much slower. CI only covers Linux, not Docker Desktop on macOS or Windows.

### Why are files created in the container owned by my user and not root?

The PHP image maps `www-data` to your `HOST_UID` and `HOST_GID` through build args and the containers run as that user, so `storage/`, `vendor/` and generated files stay editable on the host.

### How do I turn on Xdebug?

Set `XDEBUG_MODE=debug` in `.env` and run `docker compose up -d`; no rebuild is needed. You can also switch it per command, for example `docker compose exec -e XDEBUG_MODE=coverage app php artisan test --coverage`.

### Can I use it in production?

There is an optional production override (`compose.prod.yaml`) with baked images, Composer `--no-dev`, the Vite build and tuned OPcache. It does not terminate TLS, and it should be reviewed and tried on staging first; treat it as a starting point, not a finished deployment.

## License

[MIT](LICENSE) © 2026 Muhammad Asim Saleem. Built by [Asim Saleem](https://www.asimsaleem.dev); see the site for more projects.
