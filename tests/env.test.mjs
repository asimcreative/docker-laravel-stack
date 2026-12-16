import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSE_FILES, ENV_EXAMPLE, interpolatedVars, loadCompose, parseEnvFile, read } from './helpers.mjs';

const pairs = parseEnvFile(read(ENV_EXAMPLE));
const env = new Map(pairs);

test('helper: interpolatedVars finds every form and skips $${escaped}', () => {
  const found = interpolatedVars('${A} ${B:-x} ${C:?msg} ${D-y} $${NOT_ME} $E');
  assert.deepEqual([...found].sort(), ['A', 'B', 'C', 'D']);
});

test('helper: parseEnvFile rejects malformed lines', () => {
  assert.deepEqual(parseEnvFile('# c\nA=1\n\nB=\n'), [['A', '1'], ['B', '']]);
  assert.throws(() => parseEnvFile('not a pair'));
});

test(`${ENV_EXAMPLE} documents every variable used in the compose files`, () => {
  for (const file of COMPOSE_FILES) {
    for (const name of interpolatedVars(read(file))) {
      assert.ok(env.has(name), `${file} uses \${${name}} but ${ENV_EXAMPLE} does not define it`);
    }
  }
});

test(`${ENV_EXAMPLE} documents the Dockerfile build args`, () => {
  for (const arg of ['PHP_VERSION', 'NODE_VERSION', 'HOST_UID', 'HOST_GID']) {
    assert.ok(env.has(arg), arg);
  }
});

test(`${ENV_EXAMPLE} has no duplicate keys`, () => {
  const seen = new Set();
  for (const [key] of pairs) {
    assert.ok(!seen.has(key), `duplicate key ${key}`);
    seen.add(key);
  }
});

test('secrets are left empty in the example', () => {
  for (const [key, value] of pairs) {
    if (/PASSWORD|SECRET|_KEY$|TOKEN/.test(key)) {
      assert.equal(value, '', `${key} should be empty in the example`);
    }
  }
});

test('Laravel connection settings match the compose service names', () => {
  const services = new Set(COMPOSE_FILES.flatMap((f) => Object.keys(loadCompose(f).services)));
  for (const key of ['DB_HOST', 'REDIS_HOST', 'MAIL_HOST']) {
    assert.ok(services.has(env.get(key)), `${key}=${env.get(key)} is not a service`);
  }
  assert.equal(env.get('DB_PORT'), '3306');
  assert.equal(env.get('REDIS_PORT'), '6379');
  assert.equal(env.get('MAIL_PORT'), '1025');
  assert.equal(env.get('DB_CONNECTION'), 'mysql');
  assert.equal(env.get('REDIS_CLIENT'), 'phpredis', 'the image ships the phpredis extension');
});

test('database user is not root (the MySQL image rejects MYSQL_USER=root)', () => {
  assert.notEqual(env.get('DB_USERNAME'), 'root');
});

test('defaults are safe: local bind address and Xdebug off', () => {
  assert.equal(env.get('BIND_ADDRESS'), '127.0.0.1');
  assert.equal(env.get('XDEBUG_MODE'), 'off');
  assert.equal(env.get('APP_URL'), `http://localhost:${env.get('APP_PORT')}`);
});
