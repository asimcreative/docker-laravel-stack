// nginx is not available here, so the config is checked by pattern: balanced
// blocks, terminated statements and the directives a Laravel site relies on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCompose, read, stripNginxComments } from './helpers.mjs';

const raw = read('docker/nginx/default.conf');
const conf = stripNginxComments(raw);

/** Tokenise into statements ending in ';', '{' or '}' (quotes respected). */
function statements(text) {
  const out = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      current += c;
      if (c === '\\') current += text[++i] ?? '';
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      current += c;
    } else if (c === ';' || c === '{' || c === '}') {
      out.push({ text: current.trim(), end: c });
      current = '';
    } else {
      current += c;
    }
  }
  return { out, rest: current.trim(), unclosedQuote: quote };
}

function locationBlock(selector) {
  const start = conf.indexOf(`location ${selector}`);
  assert.notEqual(start, -1, `location ${selector} not found`);
  let depth = 0;
  for (let i = conf.indexOf('{', start); i < conf.length; i++) {
    if (conf[i] === '{') depth++;
    if (conf[i] === '}' && --depth === 0) return conf.slice(start, i + 1);
  }
  throw new Error(`location ${selector} is not closed`);
}

test('braces are balanced and every statement is terminated', () => {
  const { out, rest, unclosedQuote } = statements(conf);
  assert.equal(unclosedQuote, null, 'unclosed quote');
  assert.equal(rest, '', `text after the last statement: "${rest}"`);
  let depth = 0;
  for (const s of out) {
    // A directive running onto the next line almost always means a missing ';'.
    if (s.end === ';') assert.ok(!s.text.includes('\n'), `missing ';' after "${s.text.split('\n')[0]}"`);
    if (s.end === '{') depth++;
    if (s.end === '}') {
      assert.equal(s.text, '', `missing ';' before '}' near "${s.text}"`);
      depth--;
      assert.ok(depth >= 0, 'unexpected }');
    }
  }
  assert.equal(depth, 0, 'unbalanced braces');
});

test('serves Laravel public/ through the front controller', () => {
  assert.match(conf, /^\s*root \/var\/www\/html\/public;/m);
  assert.match(conf, /^\s*index index\.php;/m);
  assert.match(locationBlock('/ {'), /try_files \$uri \$uri\/ \/index\.php\?\$query_string;/);
});

test('passes only index.php to php-fpm on the app service', () => {
  const php = locationBlock('~ ^/index\\.php(/|$)');
  assert.match(php, /set \$php_upstream app:9000;/);
  assert.match(php, /fastcgi_pass \$php_upstream;/);
  assert.match(php, /fastcgi_param SCRIPT_FILENAME \$realpath_root\$fastcgi_script_name;/);
  assert.match(php, /include fastcgi_params;/);
  assert.match(php, /fastcgi_hide_header X-Powered-By;/);
  assert.match(conf, /^\s*resolver 127\.0\.0\.11/m, 'variable upstream needs Docker DNS resolver');

  const fastcgiPasses = conf.match(/fastcgi_pass\s/g) ?? [];
  assert.equal(fastcgiPasses.length, 1, 'only one location may execute PHP');
  assert.match(locationBlock('~ \\.php$'), /return 404;/, 'other .php files must not be served');
  assert.ok(
    conf.indexOf('location ~ ^/index\\.php') < conf.indexOf('location ~ \\.php$'),
    'index.php location must come before the catch-all .php location',
  );
});

test('hides dotfiles but keeps .well-known', () => {
  assert.match(locationBlock('~ /\\.(?!well-known).*'), /deny all;/);
});

test('security basics', () => {
  assert.match(conf, /^\s*server_tokens off;/m);
  assert.doesNotMatch(conf, /autoindex\s+on/);
  assert.match(conf, /add_header X-Content-Type-Options "nosniff" always;/);
});

test('locations that set add_header repeat the security headers', () => {
  // nginx drops inherited add_header directives in any block that sets its own.
  const build = locationBlock('/build/');
  for (const h of ['X-Frame-Options', 'X-Content-Type-Options', 'Referrer-Policy']) {
    assert.match(build, new RegExp(`add_header ${h} `), `/build/ is missing ${h}`);
  }
});

test('health endpoint matches the compose healthcheck', () => {
  assert.match(locationBlock('= /nginx-health'), /return 200/);
  const hc = loadCompose('compose.yaml').services.nginx.healthcheck.test.join(' ');
  assert.ok(hc.includes('http://127.0.0.1/nginx-health'));
});

test('upload size agrees with php.ini in both environments', () => {
  const nginxMb = Number(conf.match(/client_max_body_size (\d+)m;/)[1]);
  for (const ini of ['docker/php/php-dev.ini', 'docker/php/php-prod.ini']) {
    const text = read(ini);
    for (const key of ['upload_max_filesize', 'post_max_size']) {
      const value = Number(text.match(new RegExp(`^${key} = (\\d+)M$`, 'm'))[1]);
      assert.equal(value, nginxMb, `${ini}: ${key} differs from client_max_body_size`);
    }
  }
});

test('helper: statement tokeniser catches a missing semicolon', () => {
  const { out } = statements('server { listen 80 }');
  assert.ok(out.some((s) => s.end === '}' && s.text !== ''));
});
