// Docker is not required to run this suite: the Dockerfile and PHP config are
// checked statically for the structure the compose files depend on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dockerfileStages, exists, loadCompose, read } from './helpers.mjs';

const dockerfile = read('docker/php/Dockerfile');
const stages = dockerfileStages(dockerfile);
const stage = (name) => {
  const s = stages.find((x) => x.name === name);
  assert.ok(s, `stage ${name} not found`);
  return s;
};
const body = (name) => stage(name).lines.join('\n');

test('helper: dockerfileStages joins continuation lines and skips comments', () => {
  const parsed = dockerfileStages('FROM a AS one\n# c\nRUN x \\\n    y\nFROM b\nUSER z\n');
  assert.deepEqual(parsed.map((s) => s.name), ['one', null]);
  assert.equal(parsed[0].lines[0], 'RUN x      y');
});

test('stages exist in build order', () => {
  assert.deepEqual(stages.map((s) => s.name), ['base', 'dev', 'vendor', 'assets', 'prod', 'web']);
});

test('every build target used by compose exists', () => {
  const names = new Set(stages.map((s) => s.name));
  for (const file of ['compose.yaml', 'compose.override.yaml', 'compose.prod.yaml']) {
    for (const [svc, def] of Object.entries(loadCompose(file).services)) {
      if (def.build?.target) assert.ok(names.has(def.build.target), `${file}: ${svc} targets ${def.build.target}`);
    }
  }
});

test('base images are official and pinned to a major line', () => {
  const allowed = new Set(['php:${PHP_VERSION}-fpm-alpine', 'base', 'node:${NODE_VERSION}-alpine', 'nginx:alpine']);
  for (const s of stages) assert.ok(allowed.has(s.from), `unexpected FROM ${s.from}`);
  assert.match(dockerfile, /^ARG PHP_VERSION=8\.4$/m);
  assert.match(dockerfile, /^ARG NODE_VERSION=24$/m);
  assert.match(dockerfile, /COPY --from=composer:2 \/usr\/bin\/composer \/usr\/bin\/composer/);
});

test('base stage installs every required PHP extension', () => {
  const base = body('base');
  const install = base.match(/docker-php-ext-install -j"\$\(nproc\)" ([a-z_ ]+);/);
  assert.ok(install, 'docker-php-ext-install line not found');
  for (const ext of ['bcmath', 'gd', 'intl', 'pcntl', 'pdo_mysql', 'zip']) {
    assert.ok(install[1].split(' ').includes(ext), `${ext} not compiled`);
  }
  assert.match(base, /docker-php-ext-install opcache/);
  assert.match(base, /pecl install redis;/);
  assert.match(base, /docker-php-ext-enable redis;/);
  assert.match(base, /docker-php-ext-configure gd --with-freetype --with-jpeg --with-webp/);
  for (const ext of ['bcmath', 'gd', 'intl', 'mbstring', 'pcntl', 'pdo_mysql', 'redis', 'zip', 'Zend OPcache']) {
    assert.ok(base.includes(`"${ext}"`), `${ext} is not verified at build time`);
  }
  assert.match(base, /apk del \.build-deps/, 'build dependencies must be removed');
});

test('app user follows HOST_UID/HOST_GID and never becomes root', () => {
  const base = body('base');
  assert.match(base, /^ARG HOST_UID=1000$/m);
  assert.match(base, /^ARG HOST_GID=1000$/m);
  assert.match(base, /groupmod -o -g "\$\{HOST_GID\}" www-data/);
  assert.match(base, /usermod -o -u "\$\{HOST_UID\}" -g www-data www-data/);
  assert.match(base, /\[ "\$\{HOST_UID\}" != "0" \] && \[ "\$\{HOST_GID\}" != "0" \]/);
});

test('dev and prod images run as www-data', () => {
  for (const name of ['dev', 'prod', 'vendor']) {
    const users = stage(name).lines.filter((l) => l.startsWith('USER '));
    assert.equal(users.at(-1), 'USER www-data', `${name} should end as www-data`);
  }
});

test('Xdebug exists only in the dev stage', () => {
  for (const s of stages) {
    const hasXdebug = /xdebug/i.test(s.lines.join('\n'));
    assert.equal(hasXdebug, s.name === 'dev', `xdebug in stage ${s.name}`);
  }
  assert.match(body('dev'), /ENV XDEBUG_MODE=off/);
});

test('each stage uses the matching php.ini', () => {
  assert.match(body('dev'), /php\.ini-development/);
  assert.match(body('dev'), /COPY docker\/php\/php-dev\.ini /);
  assert.match(body('prod'), /php\.ini-production/);
  assert.match(body('prod'), /COPY docker\/php\/php-prod\.ini /);
  assert.match(body('prod'), /ENV LARAVEL_OPTIMIZE=true/);
});

test('production stages build without dev dependencies', () => {
  assert.match(body('vendor'), /composer install\s+--no-dev/);
  assert.match(body('prod'), /composer dump-autoload --no-dev --optimize/);
  assert.match(body('assets'), /npm run build/);
  assert.match(body('web'), /COPY --from=prod \/var\/www\/html\/public \/var\/www\/html\/public/);
  assert.match(body('web'), /COPY docker\/nginx\/default\.conf \/etc\/nginx\/conf\.d\/default\.conf/);
});

test('files copied from the repository exist', () => {
  const projectFiles = new Set(['.', 'composer.json', 'composer.lock', 'package.json', 'package-lock.json*']);
  for (const s of stages) {
    for (const line of s.lines) {
      if (!line.startsWith('COPY ') || line.includes('--from=')) continue;
      const parts = line.split(/\s+/).slice(1).filter((p) => !p.startsWith('--'));
      for (const src of parts.slice(0, -1)) {
        if (projectFiles.has(src)) continue;
        assert.ok(exists(src), `${s.name}: COPY source ${src} is missing`);
      }
    }
  }
  assert.doesNotMatch(dockerfile, /^ADD\s+https?:/m, 'use COPY / verified downloads instead of ADD <url>');
});

test('.dockerignore keeps secrets and host artefacts out of images', () => {
  const ignore = read('.dockerignore').split(/\r?\n/).map((l) => l.trim());
  for (const entry of ['.env', '.env.*', '.git', 'node_modules', 'vendor', 'bootstrap/cache/*.php', 'public/hot']) {
    assert.ok(ignore.includes(entry), `${entry} not ignored`);
  }
});

test('.dockerignore covers the local databases and keys that Laravel itself keeps out of git', () => {
  // From .gitignore and database/.gitignore of a fresh Laravel app. The prod
  // stage runs `COPY . .`, so anything not listed here ends up in the image.
  const ignore = read('.dockerignore').split(/\r?\n/).map((l) => l.trim());
  for (const entry of ['database/*.sqlite*', 'storage/*.key', 'storage/pail', 'auth.json']) {
    assert.ok(ignore.includes(entry), `${entry} not ignored`);
  }
});

test('php.ini: production OPcache never revalidates, development always does', () => {
  const prod = read('docker/php/php-prod.ini');
  const dev = read('docker/php/php-dev.ini');
  assert.match(prod, /^opcache\.validate_timestamps = 0$/m);
  assert.match(prod, /^display_errors = Off$/m);
  assert.match(prod, /^expose_php = Off$/m);
  assert.match(dev, /^opcache\.validate_timestamps = 1$/m);
  assert.match(dev, /^opcache\.revalidate_freq = 0$/m);
});

test('xdebug.ini reads the variables that compose passes in', () => {
  const ini = read('docker/php/xdebug.ini');
  const appEnv = loadCompose('compose.override.yaml').services.app.environment;
  for (const name of ['XDEBUG_CLIENT_HOST', 'XDEBUG_CLIENT_PORT', 'XDEBUG_START_WITH_REQUEST']) {
    assert.ok(ini.includes(`\${${name}}`), `xdebug.ini does not read ${name}`);
    assert.ok(appEnv[name], `compose does not pass ${name}`);
    assert.match(dockerfile, new RegExp(`${name}=`), `no image default for ${name}`);
  }
  assert.ok(appEnv.XDEBUG_MODE, 'compose does not pass XDEBUG_MODE');
});

test('php-fpm pool matches the healthcheck and passes the environment', () => {
  const pool = read('docker/php/php-fpm.d/zz-app.conf');
  assert.match(pool, /^\[www\]$/m);
  assert.match(pool, /^clear_env = no$/m);
  assert.match(pool, /^ping\.path = \/ping$/m);
  assert.match(pool, /^ping\.response = pong$/m);
  const hc = loadCompose('compose.yaml').services.app.healthcheck.test[1];
  assert.match(hc, /SCRIPT_NAME=\/ping/);
  assert.match(hc, /grep -q pong/);
  assert.match(body('base'), /\bfcgi\b/, 'cgi-fcgi (fcgi package) is needed by the healthcheck');
});
