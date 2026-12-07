import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { lintScript, allRules, CORE_RULES } from '../lint.mjs';
import { contributions, __setForTest } from '../ext.mjs';
import * as sqlAdapter from '../adapter-sql.mjs';

const HEAD = '#!/usr/bin/env node\n// scenario: B-06 compiled_from: abc123abc123\n';
const GOOD = `${HEAD}import { scenario, Rows } from '../../_lib/index.mjs';\nawait scenario('B-06', async ({ actorCalled }) => { await actorCalled('Ann').answer(Rows.from('scn_app', 'SELECT 1')); });\n`;
const OPTS = { id: 'B-06', hash: 'abc123abc123' };
// The core rules plus this adapter's, so other adapters and the project never change what these cases see.
const lint = source => lintScript(source, { ...OPTS, rules: [...CORE_RULES, ...sqlAdapter.lint] });

let restoreExt;
const install = (config = {}) => { restoreExt = __setForTest({ adapters: { sql: sqlAdapter }, providers: {}, hooks: {}, config }); };
beforeEach(() => install({ adapters: { sql: { ambientDbPrefixes: ['local', 'shared'] } } }));
afterEach(() => restoreExt());

test('the adapter contributes ambient-db and prefix-literal rules owned by sql', () => {
  const rules = contributions('lint');
  assert.deepEqual(rules.map(r => [r.id, r.owner]), [['ambient-db', 'sql'], ['prefix-literal', 'sql']]);
  assert.ok(allRules().some(r => r.id === 'ambient-db'));
});

test('a clean script lints clean under the sql rules', () => {
  assert.deepEqual(lint(GOOD), []);
});

// --- ambient database literals ---
// The target-argument guard cannot see a database named inside the SQL, so this rule is what covers
// it. It has to hold in both directions: catching the ambient name, and staying silent on lookalikes.

test('an ambient database named inside the SQL is rejected, though the target argument is scn_', () => {
  const bad = `${GOOD}\nawait Execute.statement('scn_app', 'DROP DATABASE local_app_main');\n`;
  assert.match(lint(bad).join(), /ambient database name/);
});

test('a cross-schema read of an ambient database is rejected, the realistic accidental shape', () => {
  const bad = `${GOOD}\nawait Rows.from('scn_app', 'SELECT id FROM local_app_main.users');\n`;
  assert.match(lint(bad).join(), /ambient database name/);
});

test('an ambient database mentioned only in a comment is rejected as well', () => {
  const bad = `${GOOD}\n// the ambient equivalent of this table lives in shared_app\n`;
  assert.match(lint(bad).join(), /ambient database name/);
});

test('the problem names its own line', () => {
  const bad = `${GOOD}\n\nconst x = 'local_app_main';\nconsole.log(x);\n`;
  const at = bad.split('\n').findIndex(l => l.includes('local_app_main')) + 1;
  assert.ok(lint(bad).some(p => p.startsWith(`${at}: ambient database name`)), JSON.stringify(lint(bad)));
});

test('the message names the configured database prefix', () => {
  restoreExt();
  install({ adapters: { sql: { dbPrefix: 'qa_', ambientDbPrefixes: ['local'] } } });
  assert.match(lint(`${GOOD}\nconst x = 'local_app';\nconsole.log(x);\n`).join(), /reaches qa_\* databases only/);
});

test('a SCREAMING_SNAKE identifier beginning with a prefix is NOT flagged, the rule is case-sensitive', () => {
  const ok = `${GOOD}\nconst SHARED_THEME_ASSETS = '/themes/x/';\nconst LOCAL_ONLY = SHARED_THEME_ASSETS;\nconsole.log(LOCAL_ONLY);\n`;
  assert.deepEqual(lint(ok), []);
});

test('a lowercase ambient database is still rejected next to a SCREAMING_SNAKE constant', () => {
  const bad = `${GOOD}\nconst SHARED_THEME_ASSETS = '/x';\n// see local_app_main\n`;
  assert.match(lint(bad).join(), /ambient database name/);
});

test('a bare prefix word and a host alias are NOT flagged: the hyphen and the dot are not the underscore', () => {
  const ok = `${GOOD}\nawait page.goto(\`https://\${reg.host('shared-web')}/app\`);\nconst scope = 'local';\nconsole.log(scope);\n`;
  assert.deepEqual(lint(ok), []);
});

test('the prefixes come from the adapter config: an unlisted one is not flagged, a listed one is', () => {
  restoreExt();
  install({ adapters: { sql: { ambientDbPrefixes: ['local'] } } });
  assert.deepEqual(lint(`${GOOD}\nconst x = 'shared_app';\nconsole.log(x);\n`), []);
  assert.match(lint(`${GOOD}\nconst x = 'local_app';\nconsole.log(x);\n`).join(), /ambient database name/);
});

test('with no configured prefixes the default is local', () => {
  restoreExt();
  install({});
  assert.match(lint(`${GOOD}\nconst x = 'local_app';\nconsole.log(x);\n`).join(), /ambient database name/);
  assert.deepEqual(lint(`${GOOD}\nconst x = 'shared_app';\nconsole.log(x);\n`), []);
});

test('an empty prefix list turns the rule off', () => {
  restoreExt();
  install({ adapters: { sql: { ambientDbPrefixes: [] } } });
  assert.deepEqual(lint(`${GOOD}\nconst x = 'local_app';\nconsole.log(x);\n`), []);
});

test('a prefix with a regex metacharacter is matched literally', () => {
  restoreExt();
  install({ adapters: { sql: { ambientDbPrefixes: ['a.b'] } } });
  assert.deepEqual(lint(`${GOOD}\nconst x = 'axb_app';\nconsole.log(x);\n`), []);
  assert.match(lint(`${GOOD}\nconst x = 'a.b_app';\nconsole.log(x);\n`).join(), /ambient database name/);
});

// --- the prefix-literal heuristic ---
// The shape it exists to catch, a prefixed name built into something that is not a database target, is
// exactly the argv-array bypass the import rule closes only when the author reaches for another module.

test('a prefixed literal outside a database target argument is flagged', () => {
  const bad = `${GOOD}\nconst cmd = 'scn_app';\nconsole.log(cmd);\n`;
  assert.match(lint(bad).join(), /1 scn_ literal\(s\) outside a database target argument/);
});

test('prefix-literal counts the target argument of the new questions and interactions', () => {
  const ok = `${HEAD}import { scenario, Rows, OneRow, Value, Execute, FreezeSchema } from '../../_lib/index.mjs';\n`
    + `await scenario('B-06', async ({ actorCalled }) => {\n`
    + `  const ann = actorCalled('Ann');\n`
    + `  await ann.answer(Rows.from('scn_app', 'SELECT 1'));\n`
    + `  await ann.answer(OneRow.from('scn_admin', 'SELECT 1'));\n`
    + `  await ann.answer(Value.from( 'scn_accounts', 'SELECT 1'));\n`
    + `  await ann.attemptsTo(Execute.statement("scn_app", 'DELETE FROM t'));\n`
    + `  await ann.attemptsTo(FreezeSchema.named('scn_admin'));\n`
    + `});\n`;
  assert.deepEqual(lint(ok), []);
});

test('a prefixed literal that is not the first argument of a new builder is still flagged', () => {
  const bad = `${HEAD}await scenario('B-06', async () => {\n  Rows.from(db, 'scn_app');\n  Execute.statement('scn_app', 'x', 'scn_other');\n});\n`;
  assert.match(lint(bad).join(), /2 scn_ literal\(s\) outside/);
});

test('the literal prefix comes from the config', () => {
  restoreExt();
  install({ adapters: { sql: { dbPrefix: 'qa_' } } });
  const good = GOOD.replace('scn_app', 'qa_app');
  assert.deepEqual(lint(good), []);
  assert.match(lint(`${good}\nconst cmd = 'qa_app';\nconsole.log(cmd);\n`).join(), /1 qa_ literal\(s\) outside/);
});
