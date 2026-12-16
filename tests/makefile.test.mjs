import { test } from 'node:test';
import assert from 'node:assert/strict';
import { read } from './helpers.mjs';

const makefile = read('Makefile');
const REQUIRED = ['up', 'down', 'shell', 'artisan', 'composer', 'npm', 'migrate', 'fresh', 'test', 'logs'];

const targets = new Map();
{
  let current = null;
  for (const line of makefile.split(/\r?\n/)) {
    const m = line.match(/^([a-zA-Z][a-zA-Z_-]*):(?!=)/);
    if (m) {
      current = m[1];
      targets.set(current, []);
    } else if (current && line.startsWith('\t')) {
      targets.get(current).push(line.slice(1));
    } else if (line.trim() !== '' && !line.startsWith('#')) {
      current = null;
    }
  }
}

const phony = new Set(
  makefile
    .match(/^\.PHONY:((?:.*\\\n)*.*)$/m)[1]
    .replace(/\\\n/g, ' ')
    .split(/\s+/)
    .filter(Boolean),
);

test('all required targets exist and are documented', () => {
  for (const name of REQUIRED) {
    assert.ok(targets.has(name), `missing target ${name}`);
    assert.match(makefile, new RegExp(`^${name}: ## \\S`, 'm'), `${name} has no "## description" for make help`);
  }
});

test('every target is declared .PHONY', () => {
  for (const name of targets.keys()) assert.ok(phony.has(name), `${name} is not .PHONY`);
  for (const name of phony) assert.ok(targets.has(name), `.PHONY lists unknown target ${name}`);
});

test('recipes are tab-indented', () => {
  assert.doesNotMatch(makefile, /^ {2,}\$\(/m, 'recipe indented with spaces');
  for (const [name, recipe] of targets) assert.ok(recipe.length > 0, `${name} has no recipe`);
});

test('targets go through the configurable compose command', () => {
  for (const [name, recipe] of targets) {
    if (name === 'help') continue;
    assert.ok(recipe.every((l) => /^\$\((PROD_)?COMPOSE\) /.test(l)), `${name} does not use $(COMPOSE)`);
  }
  assert.match(makefile, /^COMPOSE\s+\?= docker compose$/m);
  assert.match(makefile, /^PROD_COMPOSE \?= \$\(COMPOSE\) -f compose\.yaml -f compose\.prod\.yaml$/m);
});

test('commands run in the right service', () => {
  for (const name of ['shell', 'artisan', 'composer', 'migrate', 'fresh', 'test']) {
    assert.match(targets.get(name)[0], / exec app /, `${name} should exec in app`);
  }
  assert.match(targets.get('npm')[0], /run --rm --no-deps node npm/);
  assert.match(targets.get('prod-migrate')[0], /migrate --force$/);
});
