// The flow engine's grammar and drive, asserted against fake registries and fake pages. No
// Chromium is launched: the decisions under test (what a line parses to, which ops run, what is
// refused) are all reachable without a browser.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  parseStep, expandFlow, assertScreen, runFlow, parseScreen, TIMEOUTS,
} from '../flow.mjs';
import { BrowseTheWeb, Flow, ScreenShows } from '../adapter-browser.mjs';
import { Actor, TakeNotes } from '../screenplay.mjs';
import * as browserAdapter from '../adapter-browser.mjs';
import { __setForTest } from '../ext.mjs';
import { loadRegistryFromPath } from '../registry.mjs';
import { checkMatrix } from '../check.mjs';
import { Blocked, Inconclusive } from '../errors.mjs';
import { tempDir } from './support/tmp.mjs';
import { takeTimings } from '../timing.mjs';

let restoreExt;
const install = ({ hooks = {}, config = {} } = {}) => {
  restoreExt?.();
  restoreExt = __setForTest({ adapters: { browser: browserAdapter }, providers: {}, hooks, config });
};
beforeEach(() => install());
afterEach(() => restoreExt());

const FLOWS = {
  'sign-in': [
    'navigate {app}',
    'type {id} into email',
    'click "Next"',
    'expect-screen passwordForm',
    'type {password} into password',
    'click "Login"',
    'expect-screen authed',
  ],
  dashboard: ['include sign-in', 'navigate {admin}', 'expect-screen dashboard'],
};

const REG = {
  flow: name => FLOWS[name],
  host: alias => ({ app: 'app.example.test', admin: 'http://admin.example.test:8080' })[alias],
};

test('parseStep classifies each built-in op', () => {
  assert.deepEqual(parseStep('navigate {app}', []), { op: 'navigate', arg: '{app}' });
  assert.deepEqual(parseStep('type {id} into email', []), { op: 'type', arg: '{id}', field: 'email' });
  assert.deepEqual(parseStep('click "Next"', []), { op: 'click', arg: 'Next' });
  assert.deepEqual(parseStep('expect-screen passwordForm', []), { op: 'expect-screen', arg: 'passwordForm' });
  assert.deepEqual(parseStep('include sign-in', []), { op: 'include', arg: 'sign-in' });
});

test('parseStep recognises a project op by name, with or without an argument', () => {
  const ops = ['pick-workspace', 'accept-terms'];
  assert.deepEqual(parseStep('pick-workspace {ws}', ops), { op: 'pick-workspace', arg: '{ws}' });
  assert.deepEqual(parseStep('accept-terms', ops), { op: 'accept-terms', arg: null });
  assert.deepEqual(parseStep('accept-terms', new Set(ops)), { op: 'accept-terms', arg: null });
});

test('parseStep keeps an unrecognised line as raw', () => {
  assert.deepEqual(parseStep('solve the puzzle', ['accept-terms']), { op: 'raw', arg: 'solve the puzzle' });
  assert.deepEqual(parseStep('accept-terms', []), { op: 'raw', arg: 'accept-terms' });
});

test('expandFlow inlines include in place', () => {
  const steps = expandFlow(REG, 'dashboard');
  assert.equal(steps[0].op, 'navigate');
  assert.equal(steps.length, 7 + 2);
  assert.equal(steps.at(-1).arg, 'dashboard');
});

test('stopAt truncates after the named screen', () => {
  const steps = expandFlow(REG, 'sign-in', { stopAt: 'passwordForm' });
  assert.equal(steps.at(-1).op, 'expect-screen');
  assert.equal(steps.at(-1).arg, 'passwordForm');
});

test('a stopAt screen the flow lacks is Inconclusive', () => {
  assert.throws(() => expandFlow(REG, 'sign-in', { stopAt: 'nowhere' }),
    err => err instanceof Inconclusive && /stopAt screen not in flow sign-in: nowhere/.test(err.message));
});

test('expandFlow rejects an infinite include cycle', () => {
  const cyclic = { flow: n => (n === 'a' ? ['include b'] : ['include a']) };
  assert.throws(() => expandFlow(cyclic, 'a'), /include cycle/);
});

test('expandFlow allows a diamond include and the same include twice, which are not cycles', () => {
  const flows = {
    top: ['include left', 'include right'],
    left: ['include shared', 'click "Left"'],
    right: ['include shared', 'click "Right"'],
    shared: ['navigate {app}'],
    twice: ['include shared', 'include shared'],
  };
  const diamond = { flow: n => flows[n] };
  assert.deepEqual(expandFlow(diamond, 'top').map(s => [s.op, s.arg]), [
    ['navigate', '{app}'], ['click', 'Left'], ['navigate', '{app}'], ['click', 'Right'],
  ]);
  assert.equal(expandFlow(diamond, 'twice').length, 2);
});

test('expandFlow still rejects a cycle reached through a diamond branch', () => {
  const flows = { top: ['include left', 'include right'], left: ['navigate {app}'], right: ['include deep'], deep: ['include right'] };
  assert.throws(() => expandFlow({ flow: n => flows[n] }, 'top'), err => err instanceof Inconclusive && /include cycle at flow right/.test(err.message));
});

test('expandFlow refuses a browser.flowOps name that shadows a built-in op', () => {
  install({ hooks: { browser: { flowOps: { navigate: { run: async () => {} } } } } });
  assert.throws(() => expandFlow(REG, 'sign-in'),
    err => err instanceof Inconclusive && /navigate/.test(err.message) && /built-in/.test(err.message));
});

test('transformFlow rewrites included flows too', () => {
  const seen = [];
  install({
    hooks: {
      browser: {
        transformFlow: (lines, { name, scope, reg }) => {
          seen.push([name, scope, reg === REG]);
          return lines.filter(l => l !== 'click "Next"');
        },
      },
    },
  });
  const steps = expandFlow(REG, 'dashboard', { scope: 'north' });
  assert.equal(steps.some(s => s.op === 'click' && s.arg === 'Next'), false, 'the included flow was transformed');
  assert.deepEqual(seen, [['dashboard', 'north', true], ['sign-in', 'north', true]]);
  assert.equal(steps.length, 6 + 2);
});

// --- runFlow() --------------------------------------------------------------

function recordingPage() {
  const calls = [];
  return {
    calls,
    goto: async (url, opts) => { calls.push(['goto', url, opts.waitUntil]); },
    url: () => 'https://app.example.test/home',
    locator: sel => ({ first: () => ({ fill: async v => { calls.push(['fill', sel, v]); } }) }),
  };
}

test('navigate resolves with use navigate and the scope', async () => {
  const seen = [];
  install({
    hooks: {
      resolveHost: (alias, ctx) => {
        seen.push([alias, ctx.use, ctx.scope, typeof ctx.reg.host, 'tenant' in ctx]);
        return `https://${alias}.hooked.test`;
      },
    },
  });
  const page = recordingPage();
  await runFlow({ ...REG, flow: () => ['navigate {app}'] }, page, 'r', {}, { scope: 'north' });
  assert.deepEqual(seen, [['app', 'navigate', 'north', 'function', false]]);
  assert.deepEqual(page.calls, [['goto', 'https://app.hooked.test', 'domcontentloaded']]);
});

test('navigate defaults to reg.host, adding https only when there is no scheme', async () => {
  const page = recordingPage();
  await runFlow({ ...REG, flow: () => ['navigate {app}', 'navigate {admin}'] }, page, 'r', {});
  assert.deepEqual(page.calls.map(c => c[1]), ['https://app.example.test', 'http://admin.example.test:8080']);
});

test('navigate passes the scope as null when none is given', async () => {
  let scope = 'unset';
  install({ hooks: { resolveHost: (a, c) => { scope = c.scope; return 'https://x.test'; } } });
  await runFlow({ ...REG, flow: () => ['navigate {app}'] }, recordingPage(), 'r', {});
  assert.equal(scope, null);
});

test('a project hook can refuse a navigation by throwing', async () => {
  install({
    hooks: {
      resolveHost: (a, { use, params }) => {
        if (use === 'navigate' && params.needs_flags) throw new Inconclusive('needs launch flags');
        return 'x.test';
      },
    },
  });
  await assert.rejects(
    () => runFlow({ ...REG, flow: () => ['navigate {app}'] }, recordingPage(), 'r', { needs_flags: true }),
    /needs launch flags/,
  );
});

test('type fills the matching field from the params', async () => {
  const page = recordingPage();
  await runFlow({ ...REG, flow: () => ['type {id} into email'] }, page, 'r', { id: 'alice' });
  assert.deepEqual(page.calls[0].slice(2), ['alice']);
});

// A page on which each selector in `shown` is visible and every other one is absent. An absent
// locator's wait and click both fail the way Playwright's do once their timeout runs out, so a
// recorded click on one stands for a click timeout waited out in full (30 s by default). A
// selector in `late` is on the page but reports itself visible only after the others have.
function labelPage(shown, late = []) {
  const calls = [];
  const loc = sel => ({
    first: () => loc(sel),
    count: async () => (shown.includes(sel) ? 1 : 0),
    waitFor: async () => {
      if (!shown.includes(sel)) throw new Error(`locator.waitFor: Timeout 30000ms exceeded (${sel})`);
      if (late.includes(sel)) await new Promise(resolve => setImmediate(resolve));
    },
    click: async () => {
      calls.push(['click', sel]);
      if (!shown.includes(sel)) throw new Error(`locator.click: Timeout 30000ms exceeded (${sel})`);
    },
  });
  return {
    calls,
    url: () => 'https://app.example.test/home',
    getByRole: (role, { name }) => loc(`${role}:${name}`),
    locator: sel => loc(sel),
  };
}

const clickFlow = { ...REG, flow: () => ['click "Continua con Microsoft"'] };

test('click goes straight to the text when the page has no button with that name', async () => {
  const page = labelPage([':text("Continua con Microsoft")']);
  await runFlow(clickFlow, page, 'r', {});
  assert.deepEqual(page.calls, [['click', ':text("Continua con Microsoft")']]);
});

test('click prefers the button when the label is both a button and text', async () => {
  const page = labelPage(['button:Continua con Microsoft', ':text("Continua con Microsoft")']);
  await runFlow(clickFlow, page, 'r', {});
  assert.deepEqual(page.calls, [['click', 'button:Continua con Microsoft']]);
});

test('click still prefers a button that is on the page when the text shows first', async () => {
  const page = labelPage(['button:Continua con Microsoft', ':text("Continua con Microsoft")'],
    ['button:Continua con Microsoft']);
  await runFlow(clickFlow, page, 'r', {});
  assert.deepEqual(page.calls, [['click', 'button:Continua con Microsoft']]);
});

test('click fails on the text wait, without clicking, when the page shows neither', async () => {
  const page = labelPage([]);
  await assert.rejects(() => runFlow(clickFlow, page, 'r', {}), /Timeout .*:text\("Continua con Microsoft"\)/);
  assert.deepEqual(page.calls, []);
});

test('a missing flow parameter is Inconclusive', async () => {
  await assert.rejects(
    () => runFlow({ ...REG, flow: () => ['type {id} into email'] }, recordingPage(), 'r', {}),
    err => err instanceof Inconclusive && /flow param missing: id/.test(err.message),
  );
});

test('a flow op no lever implements is Inconclusive', async () => {
  await assert.rejects(
    () => runFlow({ ...REG, flow: () => ['solve the captcha'] }, recordingPage(), 'r', {}),
    err => err instanceof Inconclusive && /unimplemented flow op: raw solve the captcha/.test(err.message),
  );
});

test('a project op runs with the shared state and its out merges into the result', async () => {
  const envs = [];
  install({
    hooks: {
      browser: {
        flowOps: {
          'pick-workspace': {
            run: async (step, env) => {
              envs.push({ step, env });
              env.state.picked = step.arg;
              env.state.out.workspace = step.arg;
            },
          },
          'confirm-workspace': {
            run: async (step, env) => { env.state.out.confirmed = env.state.picked; },
          },
        },
      },
    },
  });
  const page = recordingPage();
  const reg = { ...REG, flow: () => ['pick-workspace {ws}', 'confirm-workspace'] };
  const out = await runFlow(reg, page, 'pick', { site: 'north' }, { scope: 'acme' });

  assert.deepEqual(out, { url: 'https://app.example.test/home', workspace: '{ws}', confirmed: '{ws}' });
  assert.equal(envs[0].env.page, page);
  assert.equal(envs[0].env.reg, reg);
  assert.equal(envs[0].env.flow, 'pick');
  assert.equal(envs[0].env.scope, 'acme');
  assert.equal('tenant' in envs[0].env, false);
  assert.deepEqual(envs[0].env.params, { site: 'north' });
  assert.deepEqual(envs[0].step, { op: 'pick-workspace', arg: '{ws}' });
});

test('state is fresh for every runFlow() call', async () => {
  install({
    hooks: {
      browser: {
        flowOps: {
          mark: { run: async (s, env) => { env.state.n = (env.state.n ?? 0) + 1; env.state.out.n = env.state.n; } },
        },
      },
    },
  });
  const reg = { ...REG, flow: () => ['mark'] };
  assert.equal((await runFlow(reg, recordingPage(), 'r', {})).n, 1);
  assert.equal((await runFlow(reg, recordingPage(), 'r', {})).n, 1);
});

test('a browser-free op runs without a page, any other op needs one', async () => {
  const ran = [];
  install({
    hooks: {
      browser: {
        flowOps: {
          free: { browserFree: true, run: async () => { ran.push('free'); } },
          paged: { run: async () => { ran.push('paged'); } },
        },
      },
    },
  });
  const out = await runFlow({ ...REG, flow: () => ['free'] }, null, 'r', {});
  assert.deepEqual(out, { url: null });
  assert.deepEqual(ran, ['free']);

  await assert.rejects(
    () => runFlow({ ...REG, flow: () => ['paged'] }, null, 'r', {}),
    err => err instanceof Inconclusive
      && err.message === "flow(r) step 'paged' needs a Playwright page and none was given "
        + '-- pass one, or use a browser-free flow',
  );
  await assert.rejects(() => runFlow({ ...REG, flow: () => ['navigate {app}'] }, null, 'r', {}), /needs a Playwright page/);
});

test('a consumed param without its op throws Inconclusive', async () => {
  install({
    hooks: { browser: { flowOps: { 'accept-terms': { consumes: ['accept_as', 'midflow'], run: async () => {} } } } },
  });
  const reg = {
    ...REG,
    flow: () => ['navigate {app}', 'expect-screen done', 'accept-terms'],
    screen: () => ({ kind: 'url', value: '.' }),
  };
  const reached = { ...recordingPage(), waitForURL: async () => {} };
  await assert.rejects(
    () => runFlow(reg, reached, 'plain', { accept_as: 'bob', midflow: 'x' }, { stopAt: 'done' }),
    err => err instanceof Inconclusive
      && /accept_as and midflow passed to flow\(plain\) but the flow never reached accept-terms \(stopAt: done\)/
        .test(err.message)
      && /testing nothing/.test(err.message),
  );
  const plain = { ...REG, flow: () => ['navigate {app}'] };
  await assert.rejects(
    () => runFlow(plain, recordingPage(), 'plain', { accept_as: 'bob' }),
    err => /accept_as passed to flow\(plain\) but the flow never reached accept-terms --/.test(err.message),
  );
});

test('a consumed param is fine when its op ran, or when the param was not passed', async () => {
  install({ hooks: { browser: { flowOps: { 'accept-terms': { consumes: ['accept_as'], run: async () => {} } } } } });
  await runFlow({ ...REG, flow: () => ['accept-terms'] }, recordingPage(), 'r', { accept_as: 'bob' });
  await runFlow({ ...REG, flow: () => ['navigate {app}'] }, recordingPage(), 'r', {});
  await runFlow({ ...REG, flow: () => ['navigate {app}'] }, recordingPage(), 'r', { accept_as: null });
});

// --- screens --------------------------------------------------------------

test('parseScreen rejects an unprefixed screen', () => {
  assert.throws(() => parseScreen('passwordForm'),
    err => err instanceof Blocked && /screen must start with dom: or url:/.test(err.message));
  assert.deepEqual(parseScreen('dom:input[type=x]'), { kind: 'dom', value: 'input[type=x]' });
});

function screenReg(screens, hosts = { app: 'app.example.test' }) {
  const dir = tempDir('scn-flow-');
  const file = join(dir, 'epic.yaml');
  writeFileSync(file, JSON.stringify({
    infra: { env_registry: { hosts, flows: { 'sign-in': ['navigate {app}'] }, screens } },
    scenarios: [],
  }));
  return loadRegistryFromPath(file, 'epic');
}

test('screen() resolves {host:<kind>} through resolveHost with use marker, escaping dots', () => {
  const seen = [];
  install({
    hooks: { resolveHost: (alias, ctx) => { seen.push([alias, ctx.use, ctx.scope, 'params' in ctx]); return 'a.b.test'; } },
  });
  const reg = screenReg({ authed: 'url:^https://{host:app}/home' });
  assert.deepEqual(reg.screen('authed', { scope: 'north' }), { kind: 'url', value: '^https://a\\.b\\.test/home' });
  assert.deepEqual(seen, [['app', 'marker', 'north', false]]);
});

test('screen() defaults to reg.host and leaves regex quantifiers alone', () => {
  const reg = screenReg({ authed: 'url:^https://{host:app}/', uuid: 'dom:[0-9a-f]{8}-x' });
  assert.equal(reg.screen('authed').value, '^https://app\\.example\\.test/');
  assert.equal(reg.screen('uuid').value, '[0-9a-f]{8}-x');
});

test('screen() throws Blocked on an unknown screen and an unknown host kind', () => {
  const reg = screenReg({ bad: 'dom:{host:nope}' });
  assert.throws(() => reg.screen('nope'), err => err instanceof Blocked && /unknown screen: nope/.test(err.message));
  assert.throws(() => reg.screen('bad'), err => err instanceof Blocked && /unknown host alias: nope/.test(err.message));
});

test('flow() returns the lines and throws Blocked on an unknown flow', () => {
  const reg = screenReg({});
  assert.deepEqual(reg.flow('sign-in'), ['navigate {app}']);
  assert.throws(() => reg.flow('nope'), err => err instanceof Blocked && /unknown flow: nope/.test(err.message));
});

function screenPage({ url = 'https://app.example.test/home', visible = true } = {}) {
  const waits = [];
  return {
    waits,
    url: () => url,
    waitForURL: async (re, opts) => { waits.push(['url', re, opts.timeout]); if (!re.test(url)) throw new Error('timeout'); },
    locator: sel => ({
      first: () => ({
        waitFor: async opts => { waits.push(['dom', sel, opts.state]); if (!visible) throw new Error('timeout'); },
      }),
    }),
  };
}

test('assertScreen passes a matching url screen and a visible dom screen', async () => {
  const reg = screenReg({ home: 'url:/home$', box: 'dom:#box' });
  const page = screenPage();
  await assertScreen(reg, page, 'home');
  await assertScreen(reg, page, 'box');
  assert.equal(page.waits[0][2], TIMEOUTS.screen);
  assert.deepEqual(page.waits[1], ['dom', '#box', 'visible']);
});

test('assertScreen is Blocked when the screen is not reached', async () => {
  const reg = screenReg({ other: 'url:/other$', box: 'dom:#box' });
  await assert.rejects(() => assertScreen(reg, screenPage(), 'other'),
    err => err instanceof Blocked
      && /screen other: url https:\/\/app\.example\.test\/home !~ \/other\$/.test(err.message));
  await assert.rejects(() => assertScreen(reg, screenPage({ visible: false }), 'box'),
    err => err instanceof Blocked && /screen box: no visible element for #box/.test(err.message));
});

test('assertScreen resolves the screen for the scope in opts', async () => {
  const scopes = [];
  const reg = { screen: (name, opts) => { scopes.push(opts.scope); return { kind: 'url', value: '.' }; } };
  await assertScreen(reg, screenPage(), 'x', { scope: 'north' });
  await assertScreen(reg, screenPage(), 'x');
  assert.deepEqual(scopes, ['north', null]);
});

test('the flows and screens validators accept well-formed maps and reject malformed ones', () => {
  const { flows, screens } = browserAdapter.registry.keys;
  assert.equal(flows.validate({ a: ['navigate {app}'], b: [] }), null);
  assert.match(flows.validate([]), /mapping/);
  assert.match(flows.validate({ a: 'navigate {app}' }), /a must be a list of lines/);
  assert.equal(screens.validate({ m: 'dom:x', u: 'url:y' }), null);
  assert.match(screens.validate('x'), /mapping/);
  assert.match(screens.validate({ m: 'plain' }), /m must start with dom: or url:/);
});

// --- LAUNCH_OPTIONS -------------------------------------------------------
//
// LAUNCH_OPTIONS.headless is read from the environment at module load, so each case re-imports
// flow.mjs under a cache-busting query to get a fresh evaluation, then restores the variable.
async function launchOptionsWith(value) {
  const had = Object.hasOwn(process.env, 'SCN_HEADFUL');
  const previous = process.env.SCN_HEADFUL;
  if (value === undefined) delete process.env.SCN_HEADFUL;
  else process.env.SCN_HEADFUL = value;
  try {
    const mod = await import(`../flow.mjs?headful=${encodeURIComponent(String(value))}`);
    return mod.LAUNCH_OPTIONS;
  } finally {
    if (had) process.env.SCN_HEADFUL = previous;
    else delete process.env.SCN_HEADFUL;
  }
}

test('LAUNCH_OPTIONS defaults to headless when SCN_HEADFUL is unset', async () => {
  const opts = await launchOptionsWith(undefined);
  assert.equal(opts.headless, true);
  // a sweep against local self-signed certificates fails at navigation without the flag
  assert.deepEqual(opts.args, ['--ignore-certificate-errors']);
});

test('SCN_HEADFUL=1 launches headful', async () => {
  assert.equal((await launchOptionsWith('1')).headless, false);
});

test('only the exact value 1 enables headful', async () => {
  // a stray SCN_HEADFUL=0 or =false in a shell profile must not un-headless an unattended sweep
  for (const value of ['0', 'false', 'true', 'yes', '']) {
    assert.equal((await launchOptionsWith(value)).headless, true, `SCN_HEADFUL=${value}`);
  }
});

// --- Phase timings ----------------------------------------------------------

test('runFlow reports its time as a flow span', async () => {
  takeTimings();
  await runFlow({ ...REG, flow: () => ['navigate {app}'] }, recordingPage(), 'r');
  assert.deepEqual(Object.keys(takeTimings()), ['flow']);
});

// --- the flow runs for an actor ---

const ACTOR_REG = { ...REG, epic: 'demo', flow: name => FLOWS[name] ?? ['navigate {app}'] };

// A BrowseTheWeb whose page is the recording page, through a fake playwright.
function browsingActor(page, reg = ACTOR_REG, scope = null) {
  const browser = { newContext: async () => ({ newPage: async () => page }), close: async () => {} };
  const ability = BrowseTheWeb.using({
    reg, row: { id: 'X-01' }, scope, playwright: async () => ({ chromium: { launch: async () => browser } }),
  });
  return new Actor('Ana').whoCan(ability, TakeNotes.usingAnEmptyNotepad());
}

test('Flow.called runs the lines as a task span and notes the result under the flow name', async () => {
  install({
    hooks: { browser: { flowOps: { stamp: { run: async (step, env) => { env.state.out.stamped = env.scope; } } } } },
  });
  takeTimings();
  const page = recordingPage();
  const actor = browsingActor(page, { ...ACTOR_REG, flow: () => ['navigate {app}', 'stamp'] }, 'north');
  await actor.attemptsTo(Flow.called('landing', {}));
  assert.deepEqual(page.calls, [['goto', 'https://app.example.test', 'domcontentloaded']]);
  assert.deepEqual(TakeNotes.as(actor).recall('landing'), {
    url: 'https://app.example.test/home', stamped: 'north',
  });
  assert.ok('flow landing' in takeTimings(), 'the task is timed under its description');
});

test('Flow.called passes stopAt to the line expander, which refuses a screen the flow lacks', async () => {
  const actor = browsingActor(recordingPage(), { ...ACTOR_REG, flow: n => FLOWS[n] });
  await assert.rejects(
    () => actor.attemptsTo(Flow.called('sign-in', { id: 'x' }, { stopAt: 'nowhere' })),
    err => err instanceof Inconclusive && /stopAt screen not in flow sign-in: nowhere/.test(err.message),
  );
});

test('a browser-free flow never opens the browser', async () => {
  install({ hooks: { browser: { flowOps: { free: { browserFree: true, run: async (s, env) => { env.state.out.n = 1; } } } } } });
  let launched = 0;
  const ability = BrowseTheWeb.using({
    reg: { ...ACTOR_REG, flow: () => ['free'] }, row: { id: 'X-01' },
    playwright: async () => { launched++; throw new Error('no browser wanted'); },
  });
  const actor = new Actor('Ana').whoCan(ability, TakeNotes.usingAnEmptyNotepad());
  await actor.attemptsTo(Flow.called('svc', {}));
  assert.equal(launched, 0);
  assert.deepEqual(TakeNotes.as(actor).recall('svc'), { url: null, n: 1 });
});

test('ScreenShows.the answers true when the page is there and false instead of throwing when it is not', async () => {
  const reg = screenReg({ home: 'url:/home$', other: 'url:/other$' });
  const page = screenPage();
  const actor = browsingActor(page, { ...reg, epic: 'demo' });
  assert.equal(await actor.answer(ScreenShows.the('home')), true);
  assert.equal(await actor.answer(ScreenShows.the('other')), false);
});

test('ScreenShows.the keeps a Blocked raised while the page opens as Blocked, not false', async () => {
  const ability = BrowseTheWeb.using({
    reg: { ...screenReg({ home: 'url:/home$' }), epic: 'demo' }, row: { id: 'X-01' },
    playwright: async () => { throw new Blocked('no display for the browser'); },
  });
  const actor = new Actor('Ana').whoCan(ability);
  await assert.rejects(() => actor.answer(ScreenShows.the('home')), err => err instanceof Blocked && /no display/.test(err.message));
});

test('ScreenShows.the still throws what is not an absent screen, an unknown screen for instance', async () => {
  const actor = browsingActor(screenPage(), { ...screenReg({}), epic: 'demo' });
  await assert.rejects(() => actor.answer(ScreenShows.the('ghost')), err => err instanceof Blocked && /unknown screen: ghost/.test(err.message));
});

// --- the matrix check the adapter contributes ---

const matrix = () => ({
  epic: 'demo',
  perimeter: { in: [], out: [] },
  infra: {
    env_registry: {
      screens: { home: 'url:/home' },
      flows: { sso: ['navigate {app}', 'expect-screen home'], service: ['mint'] },
    },
  },
  scenarios: [{
    id: 'A-01', behaviour: 'b', reach: 'ui', priority: 'P1', expected: 'e', status: 'open', setup: [],
  }],
});

test('a matrix the browser check accepts has no problem', () => {
  assert.deepEqual(checkMatrix(matrix()), []);
});

test('the browser check refuses an expect-screen that names no screen', () => {
  const d = matrix();
  d.infra.env_registry.flows.sso = ['expect-screen away'];
  assert.deepEqual(checkMatrix(d), ["flow 'sso': expect-screen 'away' not in screens ['home']"]);
});

test('the browser check refuses the 0.2.x registry keys login and markers and names their new home', () => {
  const d = matrix();
  d.infra.env_registry.login = { sso: [] };
  d.infra.env_registry.markers = { home: 'url:/home' };
  const found = checkMatrix(d);
  assert.ok(found.some(m => /env_registry\.login.*env_registry\.flows/.test(m)), found.join('|'));
  assert.ok(found.some(m => /env_registry\.markers.*env_registry\.screens/.test(m)), found.join('|'));
});

test('the browser check refuses a leftover login: op and names its replacement', () => {
  const d = matrix();
  d.scenarios[0].setup = [{ login: { recipe: 'sso', stop_at: 'home' } }];
  const removed = id => `${id}: the login: op was removed in 0.3.0; name the row's actor and call Flow.called in the script`;
  assert.deepEqual(checkMatrix(d), [removed('A-01 setup')]);
  d.scenarios[0].setup = [];
  d.scenarios[0].steps = [{ login: { recipe: 'service' } }];
  assert.deepEqual(checkMatrix(d), [removed('A-01 steps')]);
});

test('the flows and screens registry keys are validated by the adapter', () => {
  const a = matrix();
  a.infra.env_registry.flows.sso = 'open-login';
  assert.deepEqual(checkMatrix(a), ['env_registry.flows: sso must be a list of lines']);

  const b = matrix();
  b.infra.env_registry.screens = { home: '' };
  assert.deepEqual(checkMatrix(b), ['env_registry.screens: home must start with dom: or url:']);

  const c = matrix();
  c.infra.env_registry.flows = 'x';
  assert.deepEqual(checkMatrix(c), ['env_registry.flows: must be a mapping of flow name to a list of lines']);
});

test('the browser check skips what needs a screens map that is absent', () => {
  const d = matrix();
  delete d.infra.env_registry.screens;
  assert.deepEqual(checkMatrix(d), []);
});
