// Shared helpers for the static test suite.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const COMPOSE_FILES = ['compose.yaml', 'compose.override.yaml', 'compose.prod.yaml'];
export const ENV_EXAMPLE = '.env.docker.example';

export function read(rel) {
  return readFileSync(path.join(root, rel), 'utf8');
}

export function exists(rel) {
  return existsSync(path.join(root, rel));
}

/**
 * Parse a compose file the way Docker Compose does: YAML 1.2 plus `<<` merge
 * keys. Throws on any parse error or warning so typos fail the suite.
 */
export function loadCompose(rel) {
  const doc = YAML.parseDocument(read(rel), { merge: true, prettyErrors: true });
  const problems = [...doc.errors, ...doc.warnings];
  if (problems.length > 0) {
    throw new Error(`${rel}: ${problems.map((p) => p.message).join('\n')}`);
  }
  return doc.toJS({ maxAliasCount: 100 });
}

/** Parse a dotenv-style file into an ordered list of [key, value] pairs. */
export function parseEnvFile(text) {
  const pairs = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const match = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (!match) throw new Error(`Not a KEY=VALUE line: ${raw}`);
    pairs.push([match[1], match[2]]);
  }
  return pairs;
}

/**
 * Collect `${VAR}`, `${VAR:-default}`, `${VAR:?message}` references. `$${...}`
 * is an escaped literal in Compose and is skipped.
 */
export function interpolatedVars(text) {
  const vars = new Set();
  const re = /(?<!\$)\$\{([A-Za-z_][A-Za-z0-9_]*)(?:(?::?[-?+])[^}]*)?\}/g;
  for (const m of text.matchAll(re)) vars.add(m[1]);
  return vars;
}

/** Split a Dockerfile into stages: [{ name, from, lines: [...] }]. */
export function dockerfileStages(text) {
  const joined = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l))
    .join('\n')
    .replace(/\\\n/g, ' ');
  const stages = [];
  for (const line of joined.split('\n')) {
    const from = line.match(/^FROM\s+(\S+)(?:\s+AS\s+(\S+))?/i);
    if (from) {
      stages.push({ name: from[2] ?? null, from: from[1], lines: [] });
      continue;
    }
    if (stages.length > 0 && line.trim() !== '') stages.at(-1).lines.push(line.trim());
  }
  return stages;
}

/** Remove `# comments` (outside quotes) from an nginx config. */
export function stripNginxComments(text) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      let quote = null;
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
          if (c === '\\') i++;
          else if (c === quote) quote = null;
        } else if (c === '"' || c === "'") quote = c;
        else if (c === '#') return line.slice(0, i);
      }
      return line;
    })
    .join('\n');
}
