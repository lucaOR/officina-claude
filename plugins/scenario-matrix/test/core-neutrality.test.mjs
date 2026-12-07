import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const CORE_DIR = join(PLUGIN, 'runtime', 'core');
const HARNESS_API = join(PLUGIN, 'reference', 'harness-api.md');

// The core and its reference page name no technology: an adapter owns every such word.
const WORDS = ['browser', 'page', 'login', 'marker', 'tenant', 'oauth', 'token', 'http', 'sql', 'laravel', 'sanctum', 'playwright'];

// Words a scanned file may carry anyway, each with the reason. A hit is skipped only when both the
// plugin-relative file and the word match exactly; a stale entry fails its own test.
const ALLOWLIST = [
  { file: 'runtime/core/config.mjs', word: 'sql', reason: "0.2.x migration message must name the key's new home (D17)" },
  { file: 'runtime/core/test/config.test.mjs', word: 'sql', reason: "0.2.x migration message must name the key's new home (D17)" },
  { file: 'runtime/core/ext.mjs', word: 'login', reason: "0.2.x hook-group migration message must name the member's new home" },
  { file: 'runtime/core/ext.mjs', word: 'browser', reason: "0.2.x hook-group migration message must name the member's new home" },
  { file: 'runtime/core/test/ext.test.mjs', word: 'login', reason: "0.2.x hook-group migration message must name the member's new home" },
  { file: 'runtime/core/test/ext.test.mjs', word: 'browser', reason: "0.2.x hook-group migration message must name the member's new home" },
];

const rel = (file) => relative(PLUGIN, file).split(sep).join('/');
const wordRe = (w) => new RegExp(`\\b${w}\\b`, 'i');

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = [...walk(CORE_DIR), HARNESS_API];
const lines = files.map((file) => ({ file: rel(file), lines: readFileSync(file, 'utf8').split('\n') }));
const allowed = (file, word) => ALLOWLIST.some((e) => e.file === file && e.word === word);

test('no file under runtime/core and no line of harness-api.md names a technology', () => {
  const hits = [];
  for (const { file, lines: ls } of lines) {
    ls.forEach((line, i) => {
      for (const w of WORDS) if (wordRe(w).test(line) && !allowed(file, w)) hits.push(`${file}:${i + 1}: ${w}`);
    });
  }
  assert.deepEqual(hits, []);
});

test('every allowlist entry carries a reason and still matches a line', () => {
  for (const e of ALLOWLIST) {
    assert.ok(e.reason && e.reason.trim(), `${e.file} / ${e.word}: no reason`);
    assert.ok(WORDS.includes(e.word), `${e.file}: ${e.word} is not a neutral-word-list word`);
    const hit = lines.find((f) => f.file === e.file)?.lines.some((l) => wordRe(e.word).test(l));
    assert.ok(hit, `stale allowlist entry: ${e.file} / ${e.word} matches no line`);
  }
});
