// Syntax checks, optional shellcheck, and unit tests for the entrypoint's
// helper functions (run with the system `sh`, stubbing php and php-fpm).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root } from './helpers.mjs';

const ENTRYPOINT = 'docker/php/entrypoint.sh';
const INITDB = 'docker/mysql/initdb/10-create-testing-database.sh';
const SCRIPTS = [ENTRYPOINT, INITDB];

// Paths are passed relative to the repo root so they work for Windows and
// POSIX shells alike.
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: root, encoding: 'utf8', ...opts });

const shellAvailable = run('sh', ['-c', 'exit 0']).status === 0;
const shellcheck = run('shellcheck', ['--version']).status === 0;

test('scripts pass `sh -n` / `bash -n`', { skip: !shellAvailable && 'no sh on PATH' }, () => {
  for (const [shell, file] of [['sh', ENTRYPOINT], ['bash', INITDB]]) {
    const r = run(shell, ['-n', file]);
    assert.equal(r.status, 0, `${shell} -n ${file}: ${r.stderr}`);
  }
});

test('scripts use LF line endings and a shebang', () => {
  for (const file of SCRIPTS) {
    const r = run('node', ['-e', `process.stdout.write(require('fs').readFileSync(${JSON.stringify(file)}, 'utf8'))`]);
    assert.ok(!r.stdout.includes('\r'), `${file} has CRLF line endings`);
    assert.match(r.stdout, /^#!\/bin\/(ba)?sh\n/, `${file} has no shebang`);
  }
});

test('shellcheck', { skip: !shellcheck && 'shellcheck not installed' }, () => {
  const r = run('shellcheck', ['--severity=style', ...SCRIPTS]);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

/** Run a snippet with the entrypoint sourced (helpers only, main not run). */
function withEntrypoint(snippet, env = {}) {
  return run('sh', ['-c', `. ./${ENTRYPOINT}\n${snippet}`], {
    env: { ...process.env, LARAVEL_ENTRYPOINT_SOURCED: '1', ...env },
  });
}

test('entrypoint: is_true accepts 1/true/yes/on in any case only', { skip: !shellAvailable && 'no sh' }, () => {
  const r = withEntrypoint(`
    for v in 1 true TRUE Yes on ON; do is_true "$v" || echo "FAIL true:$v"; done
    for v in 0 false no off "" maybe; do is_true "$v" && echo "FAIL false:$v"; done
    echo done
  `);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'done');
});

test('entrypoint: ensure_storage_dirs creates Laravel writable directories', { skip: !shellAvailable && 'no sh' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dls-storage-'));
  try {
    const r = withEntrypoint(`ensure_storage_dirs "$TARGET"`, { TARGET: dir.replace(/\\/g, '/') });
    assert.equal(r.status, 0, r.stderr);
    for (const sub of ['storage/framework/views', 'storage/framework/cache/data', 'storage/logs', 'bootstrap/cache', 'storage/app/public']) {
      assert.ok(existsSync(path.join(dir, sub)), `${sub} not created`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Run the real entrypoint inside a fake Laravel app with stubbed `php` and
 * `php-fpm` that only record how they were called.
 */
function runEntrypoint(args, env = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'dls-entry-'));
  const bin = path.join(dir, 'bin');
  const app = path.join(dir, 'app');
  spawnSync('sh', ['-c', `mkdir -p "$1" "$2"`, 'sh', bin.replace(/\\/g, '/'), app.replace(/\\/g, '/')]);
  writeFileSync(path.join(app, 'artisan'), '<?php\n');
  for (const name of ['php', 'php-fpm']) {
    const stub = path.join(bin, name);
    writeFileSync(stub, `#!/bin/sh\nif [ $# -gt 0 ]; then echo "${name} $*"; else echo "${name}"; fi >> "$CALLS"\n`);
    chmodSync(stub, 0o755);
  }
  const calls = path.join(dir, 'calls.log');
  const posix = (p) => p.replace(/\\/g, '/');
  const entry = posix(path.join(root, ENTRYPOINT));
  // `cd && pwd` turns a Windows path (C:/...) into a PATH-safe POSIX path.
  const script = 'BIN=$(cd "$BIN" && pwd) && cd "$APP" && PATH="$BIN:$PATH" exec sh "$ENTRY" "$@"';
  const r = spawnSync('sh', ['-c', script, 'sh', ...args], {
    encoding: 'utf8',
    env: { ...process.env, APP: posix(app), BIN: posix(bin), ENTRY: entry, CALLS: posix(calls), ...env },
  });
  const log = existsSync(calls) ? spawnSync('sh', ['-c', 'cat "$1"', 'sh', posix(calls)], { encoding: 'utf8' }).stdout : '';
  const storageCreated = existsSync(path.join(app, 'storage/framework/views'));
  rmSync(dir, { recursive: true, force: true });
  return { ...r, calls: log.trim().split('\n').filter(Boolean), storageCreated };
}

test('entrypoint: defaults to php-fpm and treats flags as php-fpm options', { skip: !shellAvailable && 'no sh' }, () => {
  assert.deepEqual(runEntrypoint([]).calls, ['php-fpm']);
  assert.deepEqual(runEntrypoint(['-F', '-R']).calls, ['php-fpm -F -R']);
});

test('entrypoint: runs the given command unchanged', { skip: !shellAvailable && 'no sh' }, () => {
  const r = runEntrypoint(['php', 'artisan', 'queue:work']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, ['php artisan queue:work']);
  assert.ok(r.storageCreated, 'storage directories were not created');
});

test('entrypoint: LARAVEL_OPTIMIZE=true runs artisan optimize first', { skip: !shellAvailable && 'no sh' }, () => {
  const r = runEntrypoint(['php-fpm'], { LARAVEL_OPTIMIZE: 'true' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.calls, ['php artisan optimize --no-interaction', 'php-fpm']);
});

test('entrypoint: optimize is skipped unless enabled', { skip: !shellAvailable && 'no sh' }, () => {
  for (const value of ['false', '0', '']) {
    assert.deepEqual(runEntrypoint(['php-fpm'], { LARAVEL_OPTIMIZE: value }).calls, ['php-fpm']);
  }
});
