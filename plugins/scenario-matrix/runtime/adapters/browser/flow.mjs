// Replays infra.env_registry.flows against a page. The grammar half is pure and unit tested; the
// drive half needs a live Playwright page, which selftest.mjs deliberately does not launch.
//
// The engine knows six built-in ops: navigate, type, click, expect-screen, include and raw. A
// project adds its own through the `browser.flowOps` hook, and rewrites a flow's lines through
// `browser.transformFlow`, so nothing about one product's sign-in lives here. The single-step
// functions below (hostUrl, gotoUrl, typeInto, clickLabel, assertScreen) are what the built-in ops
// run, and what the Navigate, Click and Enter interactions run too.
import { Blocked, Inconclusive } from './errors.mjs';
import { hook, hookValue } from './ext.mjs';
import { timed } from './timing.mjs';

export const TIMEOUTS = Object.freeze({ nav: 30000, networkIdle: 10000, screen: 15000 });

// Headless is the default because a sweep opens and closes a window per row, which steals focus
// from whoever is at the keyboard. `SCN_HEADFUL=1` flips it for a watch-it-happen debug run: it is
// read here, once, so no compiled script needs to know about it and no row's staleness hash is
// affected. Exactly '1' enables it: an unset, empty, or any-other-value variable stays headless,
// so a stray `SCN_HEADFUL=0` in a shell profile cannot silently un-headless a sweep. Headful
// needs a working display; with none, chromium.launch() fails outright rather than falling back,
// turning every browser row BLOCKED.
export const LAUNCH_OPTIONS = Object.freeze({
  args: ['--ignore-certificate-errors'],
  headless: process.env.SCN_HEADFUL !== '1',
});
export const CONTEXT_OPTIONS = Object.freeze({ ignoreHTTPSErrors: true });

const BUILT_IN_OPS = ['navigate', 'type', 'click', 'expect-screen', 'include', 'raw'];
// The built-ins that take their argument from a plain `<op> <arg>` line.
const WORD_OPS = new Set(['navigate', 'expect-screen', 'include']);

export function parseScreen(entry) {
  const m = /^(dom|url):([\s\S]+)$/.exec(String(entry));
  if (!m) throw new Blocked(`screen must start with dom: or url: — got ${entry}`);
  return { kind: m[1], value: m[2] };
}

// `opNames` are the project's `browser.flowOps` names. A line parses as `type {x} into <field>`,
// then `click "<label>"`, then `<op> <arg>` when its first word is a built-in word op or a project
// op (no argument gives `arg: null`), else raw.
export function parseStep(line, opNames = []) {
  const s = String(line).trim();
  const names = new Set(opNames);
  let m;
  if ((m = /^type (\{[^}]+\}) into (\S+)$/.exec(s))) return { op: 'type', arg: m[1], field: m[2] };
  if ((m = /^click "(.+)"$/.exec(s))) return { op: 'click', arg: m[1] };
  if ((m = /^(\S+)(?: (.+))?$/.exec(s)) && (WORD_OPS.has(m[1]) || names.has(m[1]))) {
    return { op: m[1], arg: m[2] ?? null };
  }
  return { op: 'raw', arg: s };
}

// The project's ops, refused when one takes a built-in's name: a shadowed built-in would make the
// same flow line mean different things in different projects.
function projectOps() {
  const ops = hookValue('browser.flowOps', {}) ?? {};
  for (const name of Object.keys(ops)) {
    if (BUILT_IN_OPS.includes(name)) {
      throw new Inconclusive(`browser.flowOps cannot redefine the built-in op '${name}' -- pick another name`);
    }
  }
  return ops;
}

// `seen` holds the flows on the include path down to this one, so a flow that includes itself,
// however deep, is a cycle. Each include gets its own copy of the path: two siblings that include
// the same flow (a diamond) are not a cycle.
export function expandFlow(reg, name, { scope = null, stopAt = null, seen = new Set() } = {}) {
  if (seen.has(name)) throw new Inconclusive(`include cycle at flow ${name}`);
  const path = new Set(seen).add(name);
  const ops = projectOps();
  const opNames = Object.keys(ops);
  const flow = reg.flow(name);
  if (!flow) throw new Inconclusive(`unknown flow: ${name}`);
  const lines = hook('browser.transformFlow', l => l)(flow, { name, scope, reg });

  let steps = [];
  for (const line of lines) {
    const step = parseStep(line, opNames);
    if (step.op === 'include') {
      steps = steps.concat(expandFlow(reg, step.arg, { scope, stopAt: null, seen: path }));
      continue;
    }
    steps.push(step);
  }

  if (stopAt) {
    const idx = steps.findIndex(s => s.op === 'expect-screen' && s.arg === stopAt);
    if (idx === -1) throw new Inconclusive(`stopAt screen not in flow ${name}: ${stopAt}`);
    steps = steps.slice(0, idx + 1);
  }
  return steps;
}

// One alias becomes one host through the project's `resolveHost` hook, with the default being the
// registry's own value. `navigate` needs a URL, so a value with no scheme gets `https://`; a
// screen substitutes a bare hostname into a regex, so it keeps the value as it is.
export function resolveHostFor(reg, alias, { scope = null, use, params } = {}) {
  const fallback = (kind) => {
    const value = reg.host(kind);
    return use === 'navigate' && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? `https://${value}` : value;
  };
  const ctx = params === undefined ? { scope, reg, use } : { scope, reg, use, params };
  return hook('resolveHost', fallback)(alias, ctx);
}

// --- single steps ---

// The URL an alias names, with `path` appended when the caller gives one.
export const hostUrl = (reg, alias, { scope, params, path = '' } = {}) => `${resolveHostFor(reg, alias, { scope, use: 'navigate', params })}${path}`;

export const gotoUrl = (page, url) => page.goto(url, { waitUntil: 'domcontentloaded', timeout: TIMEOUTS.nav });

export const typeInto = (page, field, value) => page
  .locator(`input[name="${field}"], input[type="${field}"], #${field}`)
  .first().fill(String(value));

// `click "<label>"` prefers a button with that accessible name and falls back to any element
// showing the text. The two are watched at once, because trying the button first waited out its
// whole click timeout (30 s by default) on every label that is a link or plain text before the
// text was even looked for. When the text shows first, a button that is on the page by then
// still wins over it, so an earlier heading with the same words is not clicked instead. A page
// that shows neither fails on the text's wait, without clicking anything.
export async function clickLabel(page, label) {
  const button = page.getByRole('button', { name: label }).first();
  const text = page.locator(`:text("${label}")`).first();
  const shown = await Promise.any([button, text].map(loc => loc.waitFor({ state: 'visible' }).then(() => loc)))
    .catch(err => { throw err.errors[1]; });
  const target = shown !== button && (await button.count()) > 0 ? button : shown;
  await target.click();
}

// Waits until the page shows the named screen, and throws Blocked when it never does.
export async function assertScreen(reg, page, name, { scope = null } = {}) {
  const screen = reg.screen(name, { scope });
  if (screen.kind === 'url') {
    const re = new RegExp(screen.value);
    await page.waitForURL(re, { timeout: TIMEOUTS.screen })
      .catch(() => { throw new Blocked(`screen ${name}: url ${page.url()} !~ ${screen.value}`); });
    return;
  }
  const loc = page.locator(screen.value).first();
  const visible = await loc.waitFor({ state: 'visible', timeout: TIMEOUTS.screen }).then(() => true, () => false);
  if (!visible) throw new Blocked(`screen ${name}: no visible element for ${screen.value}`);
}

const braced = arg => String(arg).replace(/[{}]/g, '');

// Timed as one `flow` span (timing.mjs): a sign-in is a fixed cost most browser rows pay before
// their own steps begin. `page` is a Playwright page, null for a flow of browser-free ops only, or
// a function that opens the page when the first step needs one.
export function runFlow(reg, page, name, params = {}, opts = {}) {
  return timed('flow', () => drive(reg, page, name, params, opts));
}

async function drive(reg, page, name, params, { scope = null, stopAt = null } = {}) {
  const ops = projectOps();
  const steps = expandFlow(reg, name, { scope, stopAt });
  // Shared by every project op of this call, so a later op can read what an earlier one set.
  const state = { out: {} };
  const ran = new Set();
  let current = typeof page === 'function' ? null : page;
  const pageFor = async () => (current ??= typeof page === 'function' ? await page() : null);
  const hasPage = () => current !== null || typeof page === 'function';

  for (const step of steps) {
    if (!hasPage() && !ops[step.op]?.browserFree) {
      throw new Inconclusive(`flow(${name}) step '${step.op}' needs a Playwright page and none was given `
        + '-- pass one, or use a browser-free flow');
    }
    ran.add(step.op);
    if (step.op === 'navigate') {
      if (step.arg == null) throw new Inconclusive(`flow(${name}) step 'navigate' needs a host alias`);
      await gotoUrl(await pageFor(), hostUrl(reg, braced(step.arg), { scope, params }));
    } else if (step.op === 'type') {
      const key = braced(step.arg);
      if (!(key in params)) throw new Inconclusive(`flow param missing: ${key}`);
      await typeInto(await pageFor(), step.field, params[key]);
    } else if (step.op === 'click') {
      await clickLabel(await pageFor(), step.arg);
    } else if (step.op === 'expect-screen') {
      await assertScreen(reg, await pageFor(), step.arg, { scope });
    } else if (ops[step.op]) {
      // A browser-free op gets the page only when an earlier step already opened it.
      const opPage = ops[step.op].browserFree ? current : await pageFor();
      await ops[step.op].run(step, { page: opPage, reg, flow: name, params, scope, state });
    } else {
      throw new Inconclusive(`unimplemented flow op: ${step.op} ${step.arg ?? ''}`);
    }
  }

  // A param that only one op applies, passed to a flow that never reached that op, would leave
  // the flow untouched, and a fail-closed assert downstream would then test nothing.
  for (const [op, { consumes = [] }] of Object.entries(ops)) {
    if (ran.has(op)) continue;
    const unapplied = consumes.filter(k => params[k] != null);
    if (unapplied.length) {
      throw new Inconclusive(`${unapplied.join(' and ')} passed to flow(${name}) but the flow never reached `
        + `${op}${stopAt ? ` (stopAt: ${stopAt})` : ''} -- the flow ran untouched, so `
        + 'any fail-closed assert downstream would be testing nothing');
    }
  }
  return { url: current ? current.url() : null, ...state.out };
}
