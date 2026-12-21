import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSE_FILES, exists, loadCompose } from './helpers.mjs';

const base = loadCompose('compose.yaml');
const dev = loadCompose('compose.override.yaml');
const prod = loadCompose('compose.prod.yaml');

const PHP_SERVICES = ['app', 'queue', 'scheduler'];
const ALLOWED_IMAGES = new Set([
  'nginx:alpine',
  'mysql:8.4',
  'redis:7-alpine',
  'axllent/mailpit:latest',
  'node:${NODE_VERSION:-24}-alpine',
  '${APP_IMAGE:-laravel-app}:dev',
  '${APP_IMAGE:-laravel-app}:${APP_IMAGE_TAG:-latest}',
  '${APP_IMAGE:-laravel-app}-web:${APP_IMAGE_TAG:-latest}',
]);

const allServices = (...files) => new Set(files.flatMap((f) => Object.keys(f.services ?? {})));
const portsOf = (svc) => (svc?.ports ?? []).map(String);
const volumeSource = (v) => (typeof v === 'string' ? v.split(':')[0] : v.source);

test('every compose file parses as YAML with merge keys', () => {
  for (const file of COMPOSE_FILES) {
    assert.doesNotThrow(() => loadCompose(file), file);
  }
});

test('base file defines the core services', () => {
  for (const name of [...PHP_SERVICES, 'nginx', 'mysql', 'redis']) {
    assert.ok(base.services[name], `compose.yaml is missing service "${name}"`);
  }
});

test('development override adds mailpit and an optional node service', () => {
  assert.ok(dev.services.mailpit, 'mailpit missing');
  assert.ok(dev.services.node, 'node missing');
  assert.deepEqual(dev.services.node.profiles, ['vite'], 'node should only start with the vite profile');
});

test('app, queue and scheduler share the same PHP build', () => {
  for (const name of PHP_SERVICES) {
    const build = base.services[name].build;
    assert.equal(build.context, '.');
    assert.equal(build.dockerfile, 'docker/php/Dockerfile');
    assert.equal(build.target, 'dev', `${name}: base target should be dev`);
    assert.deepEqual(Object.keys(build.args).sort(), ['HOST_GID', 'HOST_UID', 'NODE_VERSION', 'PHP_VERSION']);
    assert.equal(prod.services[name].build.target, 'prod', `${name}: prod target should be prod`);
  }
  assert.ok(exists('docker/php/Dockerfile'));
});

test('queue runs queue:work and scheduler runs schedule:work', () => {
  assert.ok(base.services.queue.command.includes('queue:work'));
  assert.ok(base.services.scheduler.command.includes('schedule:work'));
  assert.ok(dev.services.queue.command.includes('queue:listen'), 'dev queue should reload code per job');
  for (const name of ['queue', 'scheduler']) {
    assert.equal(base.services[name].init, true, `${name} should run under an init process`);
    assert.equal(base.services[name].healthcheck, undefined, `${name} must not inherit the php-fpm healthcheck`);
  }
});

test('a job times out before it is retried, and before the container is stopped', () => {
  const RETRY_AFTER = 90; // default for redis in Laravel's config/queue.php
  const grace = parseInt(base.services.queue.stop_grace_period, 10);
  for (const file of [base, dev]) {
    const option = file.services.queue.command.find((arg) => arg.startsWith('--timeout='));
    assert.ok(option, 'worker sets --timeout');
    const timeout = Number(option.split('=')[1]);
    assert.ok(timeout <= RETRY_AFTER - 10, `--timeout=${timeout} is too close to retry_after (${RETRY_AFTER})`);
    assert.ok(grace >= timeout + 10, `stop_grace_period (${grace}s) is too close to --timeout=${timeout}`);
  }
});

test('long-running services have healthchecks', () => {
  for (const name of ['app', 'nginx', 'mysql', 'redis']) {
    const hc = base.services[name].healthcheck;
    assert.ok(hc, `${name} has no healthcheck`);
    assert.ok(Array.isArray(hc.test) && hc.test.length > 1, `${name}: healthcheck.test should be an array`);
    assert.match(hc.test[0], /^CMD(-SHELL)?$/);
  }
});

test('depends_on only points at defined services, waiting for health where available', () => {
  const services = allServices(base, dev, prod);
  for (const file of [base, dev, prod]) {
    for (const [name, svc] of Object.entries(file.services)) {
      for (const [dep, cond] of Object.entries(svc.depends_on ?? {})) {
        assert.ok(services.has(dep), `${name} depends on unknown service ${dep}`);
        if (base.services[dep]?.healthcheck) {
          assert.equal(cond.condition, 'service_healthy', `${name} -> ${dep} should wait for service_healthy`);
        }
      }
    }
  }
});

test('named volumes are declared in the file that uses them', () => {
  for (const [file, doc] of [['compose.yaml', base], ['compose.override.yaml', dev], ['compose.prod.yaml', prod]]) {
    const declared = new Set(Object.keys(doc.volumes ?? {}));
    for (const [name, svc] of Object.entries(doc.services)) {
      for (const v of svc.volumes ?? []) {
        const src = volumeSource(v);
        if (src.startsWith('.') || src.startsWith('/')) continue;
        assert.ok(declared.has(src), `${file}: ${name} uses undeclared volume ${src}`);
      }
    }
  }
  assert.ok(base.volumes['mysql-data'] !== undefined && base.volumes['redis-data'] !== undefined);
});

test('only known image tags are used', () => {
  for (const doc of [base, dev, prod]) {
    for (const [name, svc] of Object.entries(doc.services)) {
      if (svc.image) assert.ok(ALLOWED_IMAGES.has(svc.image), `${name}: unexpected image ${svc.image}`);
    }
  }
});

test('the base file publishes no ports', () => {
  for (const [name, svc] of Object.entries(base.services)) {
    assert.equal(svc.ports, undefined, `${name} publishes ports in compose.yaml`);
  }
});

test('development ports are bound to BIND_ADDRESS (localhost by default)', () => {
  for (const [name, svc] of Object.entries(dev.services)) {
    for (const port of portsOf(svc)) {
      assert.ok(port.startsWith('${BIND_ADDRESS:-127.0.0.1}:'), `${name}: ${port} is not bound to BIND_ADDRESS`);
    }
  }
});

test('development bind mounts point at files that exist', () => {
  for (const [name, svc] of Object.entries(dev.services)) {
    for (const v of svc.volumes ?? []) {
      const src = volumeSource(v);
      if (!src.startsWith('./docker')) continue;
      assert.ok(exists(src), `${name}: ${src} does not exist`);
    }
  }
});

test('production has no bind mounts and publishes only nginx', () => {
  for (const [name, svc] of Object.entries(prod.services)) {
    for (const v of svc.volumes ?? []) {
      const src = volumeSource(v);
      assert.ok(!src.startsWith('.') && !src.startsWith('/'), `${name}: bind mount ${src} in production`);
    }
    if (name !== 'nginx') assert.equal(svc.ports, undefined, `${name} publishes ports in production`);
  }
  assert.deepEqual(portsOf(prod.services.nginx), ['${APP_PORT:-80}:80']);
  assert.equal(prod.services.nginx.build.target, 'web');
  assert.equal(prod.services.mailpit, undefined);
  assert.equal(prod.services.node, undefined);
});

test('production PHP containers are optimised, hardened and read .env at runtime', () => {
  for (const name of PHP_SERVICES) {
    const svc = prod.services[name];
    assert.equal(svc.environment.LARAVEL_OPTIMIZE, 'true');
    assert.equal(svc.env_file, '.env');
    assert.ok(svc.security_opt.includes('no-new-privileges:true'));
    assert.ok(!JSON.stringify(svc).includes('XDEBUG'), `${name}: Xdebug settings in production`);
  }
});

test('production queue and scheduler start after app, so the shared storage volume is filled once', () => {
  for (const name of ['queue', 'scheduler']) {
    assert.equal(prod.services[name].depends_on?.app?.condition, 'service_healthy', `${name} should wait for app`);
  }
});

test('database credentials are required, never defaulted', () => {
  const env = base.services.mysql.environment;
  for (const key of ['MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD']) {
    assert.match(env[key], /^\$\{[A-Z_]+:\?/, `${key} should use \${VAR:?message}`);
  }
});
