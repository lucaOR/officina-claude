// browser.mjs is the one lever a compiled script cannot reach around. Its contract is asserted here
// against a fake playwright rather than a live Chromium: the raw levers fill the lever context they
// are given and register the close as one of its cleanups, and BrowseTheWeb, which owns such a
// context, opens the browser on demand, hands over a screenshot as evidence and closes on discard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { openBrowser, screenshot, snap, SNAP_SETTLE_CAP_MS, recordDiagnostics } from '../browser.mjs';
import { LAUNCH_OPTIONS, CONTEXT_OPTIONS } from '../flow.mjs';
import { BrowseTheWeb, Navigate, Click, Enter, TakeSnapshot } from '../adapter-browser.mjs';
import { Actor, Cast, Stage, newLedger, withLedger } from '../screenplay.mjs';
import { REPO } from '../paths.mjs';
import { tempDir } from './support/tmp.mjs';
import { takeTimings } from '../timing.mjs';
import { __setForTest } from '../ext.mjs';

function fakePlaywright() {
  const calls = { launch: null, newContext: null, closed: 0, pages: 0, routes: [] };
  const page = { screenshot: async () => {} };
  const context = {
    newPage: async () => { calls.pages++; return page; },
    route: async (matcher, handler) => { calls.routes.push({ matcher, handler }); },
  };
  const browser = {
    newContext: async opts => { calls.newContext = opts; return context; },
    close: async () => { calls.closed++; },
  };
  const chromium = { launch: async opts => { calls.launch = opts; return browser; } };
  return { calls, page, context, browser, playwright: async () => ({ chromium }) };
}

// The lever context the raw levers take: BrowseTheWeb keeps one of these privately.
function newLever() {
  return { epic: 'demo-epic', id: 'X-01', page: null, browser: null, cleanups: [] };
}

test('openBrowser fills the lever context fields screenshot and snap read', async () => {
  const fake = fakePlaywright();
  const lever = newLever();
  const out = await openBrowser(lever, { playwright: fake.playwright });

  assert.equal(lever.page, fake.page);
  assert.equal(lever.browser, fake.browser);
  assert.equal(out.page, fake.page);
  assert.equal(out.context, fake.context);
  assert.equal(fake.calls.pages, 1);
});

test('openBrowser registers the close as a lever cleanup, not a local finally', async () => {
  // scenario() ends in process.exit(), which never unwinds a script-local
  // finally — so the browser is only ever closed if it went onto lever.cleanups.
  const fake = fakePlaywright();
  const lever = newLever();
  await openBrowser(lever, { playwright: fake.playwright });

  assert.equal(lever.cleanups.length, 1);
  assert.equal(fake.calls.closed, 0);
  await lever.cleanups[0]();
  assert.equal(fake.calls.closed, 1);
});

test('openBrowser starts from the library launch/context options and lets a caller add to them', async () => {
  const fake = fakePlaywright();
  await openBrowser(newLever(), {
    playwright: fake.playwright,
    launchOptions: { slowMo: 250 },
    contextOptions: { locale: 'it-IT' },
  });

  assert.deepEqual(fake.calls.launch, { ...LAUNCH_OPTIONS, slowMo: 250 });
  assert.deepEqual(fake.calls.newContext, { ...CONTEXT_OPTIONS, locale: 'it-IT' });
});

test('screenshot writes page.png under an absolute evidence dir', async () => {
  const dir = join(tempDir('scn-shot-'), 'B-06');
  const lever = newLever();
  // Playwright writes the file itself; the fake stands in for that so the
  // directory-creation half stays observable.
  lever.page = { screenshot: async ({ path }) => { writeFileSync(path, 'png'); } };

  const out = await screenshot(lever, dir);

  assert.equal(out, join(dir, 'page.png'));
  assert.equal(existsSync(out), true, 'the evidence directory must be created before the shot');
});

test('screenshot resolves a repo-relative evidence dir, the shape result.mjs produces', async () => {
  // evidenceDir() returns 'docs/scenario-runs/<epic>/<date>/<id>' — relative,
  // and a compiled script may be spawned from any cwd, so it has to be
  // resolved against the repo root rather than the process's.
  const seen = [];
  const lever = newLever();
  lever.page = { screenshot: async ({ path }) => { seen.push(path); } };

  const out = await screenshot(lever, 'docs/scenario-runs/demo-epic/2026-01-01/B-06', { mkdir: () => {}, write: () => {} });

  assert.equal(out, join(REPO, 'docs/scenario-runs/demo-epic/2026-01-01/B-06/page.png'));
  assert.deepEqual(seen, [out]);
});

test('screenshot returns null when there is no page, instead of throwing', async () => {
  // the evidence capture is best effort, so a throw would be
  // swallowed and indistinguishable from "nothing to record" — a be-only KO
  // must return the honest null.
  assert.equal(await screenshot(newLever(), '/tmp/scn-never-written'), null);
});

// A page that records its listeners so a test can fire them.
function listenerPage() {
  const handlers = {};
  return { handlers, on: (name, fn) => { handlers[name] = fn; }, url: () => 'https://x/app/server-error', screenshot: async () => {} };
}

test('recordDiagnostics keeps console, page errors, failed requests and 4xx/5xx bodies', async () => {
  const page = listenerPage();
  const log = recordDiagnostics(page);

  page.handlers.console({ type: () => 'error', text: () => 'boom' });
  page.handlers.pageerror(new Error('uncaught'));
  page.handlers.requestfailed({ method: () => 'GET', url: () => 'https://x/a', failure: () => ({ errorText: 'net::ERR' }) });
  await page.handlers.response({ status: () => 200, url: () => 'https://x/ok', request: () => ({ method: () => 'GET' }), text: async () => 'fine' });
  await page.handlers.response({ status: () => 500, url: () => 'https://x/api', request: () => ({ method: () => 'POST' }), text: async () => 'SERVER_ERROR '.repeat(100) });

  assert.equal(log.console[0].text, 'boom');
  assert.equal(log.pageErrors[0].message, 'uncaught');
  assert.equal(log.failedRequests[0].error, 'net::ERR');
  assert.equal(log.badResponses.length, 1, 'a 200 is not recorded');
  assert.equal(log.badResponses[0].status, 500);
  assert.equal(log.badResponses[0].body.length, 500, 'the body is truncated');
});

test('recordDiagnostics keeps the status line when the body is gone', async () => {
  const page = listenerPage();
  const log = recordDiagnostics(page);
  await page.handlers.response({ status: () => 302, url: () => 'u', request: () => ({ method: () => 'GET' }), text: async () => { throw new Error('gone'); } });
  await page.handlers.response({ status: () => 502, url: () => 'u', request: () => ({ method: () => 'GET' }), text: async () => { throw new Error('gone'); } });
  assert.equal(log.badResponses.length, 1);
  assert.equal(log.badResponses[0].body, null);
});

test('recordDiagnostics tolerates a page without an event API', () => {
  assert.deepEqual(recordDiagnostics({}).console, []);
});

test('screenshot writes browser.json beside page.png', async () => {
  const dir = join(tempDir('scn-diag-'), 'B-03');
  const lever = newLever();
  lever.page = listenerPage();
  lever.browserLog = recordDiagnostics(lever.page);
  lever.page.handlers.console({ type: () => 'error', text: () => 'boom' });

  await screenshot(lever, dir);

  const diag = JSON.parse(readFileSync(join(dir, 'browser.json'), 'utf8'));
  assert.equal(diag.url, 'https://x/app/server-error');
  assert.equal(diag.console[0].text, 'boom');
});

test('snap numbers step shots in call order under the evidence steps dir, wiping it on the first shot', async () => {
  const seen = [];
  const removed = [];
  const lever = newLever();
  lever.page = { evaluate: async () => {}, screenshot: async ({ path }) => { seen.push(path); } };
  const opts = { today: () => '2026-01-01', mkdir: () => {}, rm: (p) => removed.push(p) };

  const first = await snap(lever, 'Confirm popup', opts);
  const second = await snap(lever, 'running banner!', opts);

  const dir = join(REPO, 'docs/scenario-runs/demo-epic/2026-01-01/X-01/steps');
  assert.equal(first, join(dir, '01-confirm-popup.png'));
  assert.equal(second, join(dir, '02-running-banner.png'));
  assert.deepEqual(seen, [first, second]);
  assert.deepEqual(removed, [dir], 'only the first snap of a run clears the steps dir');
});

test('snap returns null instead of throwing when there is no page or the shot fails', async () => {
  assert.equal(await snap(newLever(), 'x'), null);
  const lever = newLever();
  lever.page = { evaluate: async () => {}, screenshot: async () => { throw new Error('page closed'); } };
  assert.equal(await snap(lever, 'x', { mkdir: () => {}, rm: () => {} }), null);
});

test('snap lets running animations settle in the page, capped, before it shoots', async () => {
  const order = [];
  const lever = newLever();
  lever.page = {
    evaluate: async (fn, cap) => { order.push(['settle', typeof fn, cap]); },
    screenshot: async () => { order.push(['shot']); },
  };
  await snap(lever, 'x', { mkdir: () => {}, rm: () => {} });
  assert.deepEqual(order, [['settle', 'function', SNAP_SETTLE_CAP_MS], ['shot']]);
  assert.ok(SNAP_SETTLE_CAP_MS > 0 && SNAP_SETTLE_CAP_MS <= 2000, 'the cap must bound an endless spinner');
});

test('snap still shoots when the settle evaluate fails', async () => {
  const shots = [];
  const lever = newLever();
  lever.page = {
    evaluate: async () => { throw new Error('execution context was destroyed'); },
    screenshot: async ({ path }) => { shots.push(path); },
  };
  const path = await snap(lever, 'x', { mkdir: () => {}, rm: () => {} });
  assert.ok(path, 'a failed settle must not cost the picture');
  assert.deepEqual(shots, [path]);
});

// --- Phase timings ----------------------------------------------------------

test('openBrowser reports the launch as an openBrowser span', async () => {
  takeTimings();
  await openBrowser(newLever(), { playwright: fakePlaywright().playwright });
  assert.deepEqual(Object.keys(takeTimings()), ['openBrowser']);
});

test('each load-state wait on the page is timed under its state, even one that times out and is swallowed', async () => {
  const fake = fakePlaywright();
  const waited = [];
  fake.page.waitForLoadState = async (state, opts) => {
    waited.push([state, opts]);
    await new Promise(r => setTimeout(r, 10));
    if (state === 'networkidle') throw new Error('Timeout 10000ms exceeded');
  };
  const { page } = await openBrowser(newLever(), { playwright: fake.playwright });
  takeTimings();
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForLoadState();
  assert.deepEqual(waited, [['networkidle', { timeout: 10000 }], [undefined, undefined]], 'the real wait still runs, with its own arguments');
  const t = takeTimings();
  assert.deepEqual(Object.keys(t).sort(), ['loadState:load', 'loadState:networkidle']);
  assert.ok(t['loadState:networkidle'] >= 5, `networkidle ${t['loadState:networkidle']}ms should cover the 10ms wait`);
});

// --- prepareContext hook ---------------------------------------------------

test('openBrowser hands the browser context to the browser.prepareContext hook before it opens the page', async (t) => {
  const fake = fakePlaywright();
  const seen = [];
  t.after(__setForTest({ hooks: { browser: { prepareContext: async browserContext => {
    await new Promise(resolve => setTimeout(resolve, 5));
    seen.push({ same: browserContext === fake.context, pagesOpened: fake.calls.pages });
  } } } }));
  await openBrowser(newLever(), { playwright: fake.playwright });
  assert.deepEqual(seen, [{ same: true, pagesOpened: 0 }], 'the hook ran once, was awaited, and got the context before newPage');
  assert.equal(fake.calls.pages, 1);
});

test('without a browser.prepareContext hook, openBrowser opens the page untouched', async (t) => {
  t.after(__setForTest({ hooks: {} }));
  const fake = fakePlaywright();
  const lever = newLever();
  await openBrowser(lever, { playwright: fake.playwright });
  assert.equal(lever.page, fake.page);
  assert.deepEqual(fake.calls.routes, []);
});

// --- BrowseTheWeb -----------------------------------------------------------

const REG = { epic: 'browse-epic', host: alias => ({ app: 'app.example.test', admin: 'http://admin.example.test:8080' })[alias] };

function browsing(fake, { scope = null, reg = REG, ...opts } = {}) {
  const ability = BrowseTheWeb.using({ reg, row: { id: 'X-01' }, scope, playwright: fake.playwright, ...opts });
  return { ability, actor: new Actor('Ana').whoCan(ability) };
}

test('BrowseTheWeb opens the browser on the first page() call only', async () => {
  const fake = fakePlaywright();
  const { ability } = browsing(fake);
  assert.equal(fake.calls.pages, 0, 'nothing opens when the ability is built');
  const [a, b] = await Promise.all([ability.page(), ability.page()]);
  assert.equal(a, fake.page);
  assert.equal(b, fake.page);
  assert.equal(await ability.page(), fake.page);
  assert.equal(fake.calls.pages, 1);
});

test('BrowseTheWeb opens again after a launch that failed', async () => {
  const fake = fakePlaywright();
  let first = true;
  const { ability } = browsing(fake, { playwright: async () => { if (first) { first = false; throw new Error('no chromium'); } return fake.playwright(); } });
  await assert.rejects(() => ability.page(), /no chromium/);
  assert.equal(await ability.page(), fake.page);
});

test('two actors the cast gives BrowseTheWeb to get distinct browser sessions, each discarded', async () => {
  const sessions = [];
  const playwright = async () => ({
    chromium: {
      launch: async () => {
        const session = { page: { screenshot: async () => {} }, closed: 0 };
        sessions.push(session);
        return {
          newContext: async () => ({ newPage: async () => session.page, route: async () => {} }),
          close: async () => { session.closed++; },
        };
      },
    },
  });
  const give = (actor, { reg, row, scope }) => actor.whoCan(BrowseTheWeb.using({ reg, row, scope, playwright }));
  const stage = new Stage({
    row: { id: 'X-01' }, reg: REG, cast: Cast.of({ admin: give, customer: give }),
    scopeOf: () => null, environment: [], coreAbilities: () => [],
  });
  const admin = stage.actorCalled('admin');
  const customer = stage.actorCalled('customer');
  const adminPage = await BrowseTheWeb.as(admin).page();
  const customerPage = await BrowseTheWeb.as(customer).page();
  assert.notEqual(BrowseTheWeb.as(admin), BrowseTheWeb.as(customer));
  assert.notEqual(adminPage, customerPage);
  assert.equal(sessions.length, 2);
  await stage.dismiss();
  assert.deepEqual(sessions.map(s => s.closed), [1, 1], 'every session is closed');
});

test('BrowseTheWeb gives a screenshot as evidence and closes the browser on discard', async () => {
  const fake = fakePlaywright();
  fake.page.screenshot = async ({ path }) => { writeFileSync(path, 'png'); };
  const { ability } = browsing(fake);
  const dir = join(tempDir('scn-evidence-'), 'B-07');

  assert.equal(await ability.evidence(dir), null, 'no page yet means nothing to record');
  await ability.page();
  const path = await ability.evidence(dir);
  assert.equal(path, join(dir, 'page.png'));
  assert.equal(existsSync(path), true);

  assert.equal(fake.calls.closed, 0);
  await ability.discard();
  assert.equal(fake.calls.closed, 1);
});

test('Navigate.to resolves the alias through resolveHost with the scope and appends the path', async (t) => {
  const seen = [];
  t.after(__setForTest({
    hooks: { resolveHost: (alias, ctx) => { seen.push([alias, ctx.use, ctx.scope]); return `https://${alias}.hooked.test`; } },
  }));
  const fake = fakePlaywright();
  const gone = [];
  fake.page.goto = async (url, opts) => { gone.push([url, opts.waitUntil]); };
  const { actor } = browsing(fake, { scope: 'north' });
  await actor.attemptsTo(Navigate.to('app', '/orders'));
  assert.deepEqual(gone, [['https://app.hooked.test/orders', 'domcontentloaded']]);
  assert.deepEqual(seen, [['app', 'navigate', 'north']]);
});

test('Navigate.to defaults to the registry host and adds https only when it has no scheme', async (t) => {
  t.after(__setForTest({ hooks: {} }));
  const fake = fakePlaywright();
  const gone = [];
  fake.page.goto = async url => { gone.push(url); };
  const { actor } = browsing(fake);
  await actor.attemptsTo(Navigate.to('app'), Navigate.to('admin', '/x'));
  assert.deepEqual(gone, ['https://app.example.test', 'http://admin.example.test:8080/x']);
});

test('Click.on clicks the button with that name when there is one', async () => {
  const fake = fakePlaywright();
  const clicked = [];
  const loc = sel => ({
    first: () => loc(sel),
    count: async () => 1,
    waitFor: async () => {},
    click: async () => { clicked.push(sel); },
  });
  fake.page.getByRole = (role, { name }) => loc(`${role}:${name}`);
  fake.page.locator = sel => loc(sel);
  const { actor } = browsing(fake);
  await actor.attemptsTo(Click.on('Next'));
  assert.deepEqual(clicked, ['button:Next']);
});

test('Enter.theValue(...).into fills the field the name or type or id picks out', async () => {
  const fake = fakePlaywright();
  const filled = [];
  fake.page.locator = sel => ({ first: () => ({ fill: async v => { filled.push([sel, v]); } }) });
  const { actor } = browsing(fake);
  await actor.attemptsTo(Enter.theValue('alice').into('email'));
  assert.deepEqual(filled, [['input[name="email"], input[type="email"], #email', 'alice']]);
});

test('TakeSnapshot.called takes a numbered step shot once the page is open', async () => {
  const fake = fakePlaywright();
  const shots = [];
  fake.page.evaluate = async () => {};
  fake.page.screenshot = async ({ path }) => { shots.push(path); };
  const { actor, ability } = browsing(fake, { reg: { ...REG, epic: 'snap-interaction-epic' } });
  await actor.attemptsTo(TakeSnapshot.called('Before'));
  assert.deepEqual(shots, [], 'there is no page to photograph before one opens');
  await ability.page();
  try {
    await actor.attemptsTo(TakeSnapshot.called('Confirm popup'));
    assert.equal(shots.length, 1);
    assert.match(shots[0], /01-confirm-popup\.png$/);
    assert.match(shots[0], /snap-interaction-epic/);
  } finally {
    if (shots[0]) rmSync(join(dirname(shots[0]), '..', '..', '..'), { recursive: true, force: true });
  }
});

test('TakeSnapshot.called takes no shot in a control run', async (t) => {
  const fake = fakePlaywright();
  const shots = [];
  fake.page.evaluate = async () => {};
  fake.page.screenshot = async ({ path }) => { shots.push(path); };
  t.after(() => {
    if (shots[0]) rmSync(join(dirname(shots[0]), '..', '..', '..'), { recursive: true, force: true });
  });
  const { actor, ability } = browsing(fake, { reg: { ...REG, epic: 'snap-control-epic' } });
  await ability.page();
  await withLedger(newLedger({ control: true }), () => actor.attemptsTo(TakeSnapshot.called('Confirm popup')));
  assert.deepEqual(shots, []);
});
