// The browser adapter's contribution module: the `flows` and `screens` registry keys with their
// `flow` and `screen` accessors, its matrix check, and BrowseTheWeb, the ability that gives an
// actor a page, with the interactions and questions built on it. It contributes no driver: the
// `drivers` array of adapter.json is empty.
import { Blocked } from './errors.mjs';
import { Ability, Interaction, Question, Task, TakeNotes, leverContext, drainCleanups, inControlRun } from './screenplay.mjs';
import { openBrowser, screenshot, snap, routeFault } from './browser.mjs';
import {
  assertScreen, clickLabel, gotoUrl, hostUrl, parseScreen, resolveHostFor, runFlow, typeInto,
} from './flow.mjs';

export const name = 'browser';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// --- registry: flows and screens ---

function validateFlows(value) {
  if (!isMapping(value)) return 'must be a mapping of flow name to a list of lines';
  for (const [flow, lines] of Object.entries(value)) {
    if (!Array.isArray(lines) || lines.some(line => typeof line !== 'string')) return `${flow} must be a list of lines`;
  }
  return null;
}

function validateScreens(value) {
  if (!isMapping(value)) return 'must be a mapping of screen name to "dom:<selector>" or "url:<regex>"';
  for (const [screen, text] of Object.entries(value)) {
    if (typeof text !== 'string' || !/^(dom|url):./s.test(text)) return `${screen} must start with dom: or url:`;
  }
  return null;
}

// --- check: what the matrix says about flows and screens that cannot hold ---

const quote = v => `'${String(v).replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`;
const list = names => `[${[...names].sort().map(quote).join(', ')}]`;
const asMap = v => (isMapping(v) ? v : {});

// Reports an expect-screen a flow makes against a screen it never defines, a leftover `login:`
// op, which 0.3.0 removed, and the registry keys `login` and `markers`, which 0.3.0 renamed. A flows or screens map that is missing, or whose shape is wrong, is the
// registry validator's to report.
function checkOps(data) {
  const out = [];
  const reg = asMap(asMap(data?.infra).env_registry);
  if ('login' in reg) out.push('env_registry.login was renamed in 0.3.0; move its flows to env_registry.flows');
  if ('markers' in reg) out.push('env_registry.markers was renamed in 0.3.0; move its entries to env_registry.screens');
  const screens = isMapping(reg.screens) ? new Set(Object.keys(reg.screens)) : new Set();
  if (isMapping(reg.flows) && screens.size) {
    for (const [flow, lines] of Object.entries(reg.flows)) {
      if (!Array.isArray(lines)) continue;
      for (const line of lines) {
        if (typeof line !== 'string' || !line.startsWith('expect-screen ')) continue;
        const screen = line.split(/\s+/).filter(Boolean).slice(1).join(' ').trim();
        if (!screens.has(screen)) out.push(`flow ${quote(flow)}: expect-screen ${quote(screen)} not in screens ${list(screens)}`);
      }
    }
  }

  for (const row of Array.isArray(data?.scenarios) ? data.scenarios : []) {
    const id = asMap(row).id ?? '?';
    for (const where of ['setup', 'steps']) {
      for (const op of Array.isArray(asMap(row)[where]) ? row[where] : []) {
        if (asMap(op).login) {
          out.push(`${id} ${where}: the login: op was removed in 0.3.0; name the row's actor and call Flow.called in the script`);
        }
      }
    }
  }
  return out;
}

export const check = { ops: checkOps };

export const registry = {
  keys: { flows: { validate: validateFlows }, screens: { validate: validateScreens } },
  accessors: (raw, reg) => ({
    flow(flowName) {
      const lines = raw.flows?.[flowName];
      if (!Array.isArray(lines)) throw new Blocked(`unknown flow: ${flowName}`);
      return lines;
    },
    // {host:<kind>} rather than {<kind>}: a screen VALUE is a regex, and resolveTemplate's own
    // \{([a-zA-Z0-9_-]+)\} placeholder syntax would otherwise eat the quantifier in `[0-9a-f]{8}`
    // and throw "unresolved placeholder: 8". The `host:` prefix cannot occur in a quantifier.
    screen(screenName, { scope = null } = {}) {
      const entry = raw.screens?.[screenName];
      if (!entry) throw new Blocked(`unknown screen: ${screenName}`);
      const resolved = String(entry).replace(/\{host:([a-z0-9-]+)\}/g,
        (_, kind) => String(resolveHostFor(reg, kind, { scope, use: 'marker' })).replace(/\./g, '\\.'));
      return parseScreen(resolved);
    },
  }),
};

// --- ability: BrowseTheWeb ---

// A persona ability: the cast gives it to an actor, and each actor's own instance opens its own
// browser session, so actors never share a page, cookies or sign-in. A page of the actor's own, opened on the first call that needs it. `scope` is the opaque value
// the project's `scope` hook produced, which reaches the project's hooks without being read here.
// The browser, its page and its diagnostics live on a private lever context, and the browser's
// close and every fault the actor installed are cleanups on it, which discard() drains.
// `openOpts` are openBrowser's options (launchOptions, contextOptions, playwright).
export class BrowseTheWeb extends Ability {
  static adapter = 'browser';

  static using({ reg, row, scope, ...openOpts }) { return new BrowseTheWeb(reg, row, scope, openOpts); }

  #reg;
  #scope;
  #openOpts;
  #lever;
  #opening = null;

  constructor(reg, row, scope, openOpts) {
    super();
    this.#reg = reg;
    this.#scope = scope ?? null;
    this.#openOpts = openOpts;
    this.#lever = leverContext({ epic: reg?.epic, id: row?.id });
    this.#lever.page = null;
  }

  async page() {
    if (!this.#lever.page) {
      this.#opening ??= openBrowser(this.#lever, this.#openOpts).finally(() => { this.#opening = null; });
      await this.#opening;
    }
    return this.#lever.page;
  }

  async navigate(alias, path) { await gotoUrl(await this.page(), hostUrl(this.#reg, alias, { scope: this.#scope, path })); }

  async click(label) { await clickLabel(await this.page(), label); }

  async enter(field, value) { await typeInto(await this.page(), field, value); }

  // Null when no page was ever opened: there is nothing to photograph yet.
  snapshot(label) { return snap(this.#lever, label); }

  runFlow(flow, params, { stopAt } = {}) {
    return runFlow(this.#reg, () => this.page(), flow, params, { scope: this.#scope, stopAt });
  }

  // True when the page shows the screen, false when it never gets there. A screen the registry
  // does not define is a mistake in the script, so that still throws.
  async screenShows(screen) {
    this.#reg.screen(screen, { scope: this.#scope });
    const page = await this.page(); // outside the try: a Blocked raised while opening stays Blocked
    try {
      await assertScreen(this.#reg, page, screen, { scope: this.#scope });
      return true;
    } catch (error) {
      if (error instanceof Blocked) return false;
      throw error;
    }
  }

  // The fault is lifted when the ability is discarded.
  async failRequests(matcher, opts) {
    const fault = await routeFault(await this.page(), matcher, opts);
    this.#lever.cleanups.push(() => fault.clear());
    return fault;
  }

  evidence(dir) { return screenshot(this.#lever, dir); }

  async discard() { await drainCleanups(this.#lever); }
}

export const Navigate = {
  to: (alias, path = '') => Interaction.where(`navigate to ${alias}${path}`, async (actor) => {
    await BrowseTheWeb.as(actor).navigate(alias, path);
  }),
};

export const Click = {
  on: target => Interaction.where(`click ${target}`, async (actor) => {
    await BrowseTheWeb.as(actor).click(target);
  }),
};

export const Enter = {
  theValue: value => ({
    into: field => Interaction.where(`enter a value into ${field}`, async (actor) => {
      await BrowseTheWeb.as(actor).enter(field, value);
    }),
  }),
};

export const TakeSnapshot = {
  called: label => Interaction.where(`take a snapshot called ${label}`, async (actor) => {
    if (inControlRun()) return; // the first shot of a run wipes the rehearsal's shots
    await BrowseTheWeb.as(actor).snapshot(label);
  }),
};

export const FailRequests = {
  matching: (matcher, opts) => Interaction.where('fail the requests the matcher accepts', async (actor) => {
    await BrowseTheWeb.as(actor).failRequests(matcher, opts);
  }),
};

// Runs the flow's lines, then notes { url, ...what the flow's ops put out } under the flow's name.
export const Flow = {
  called: (flow, params = {}, { stopAt } = {}) => Task.where(`flow ${flow}`,
    Interaction.where(`run the lines of flow ${flow}`, async (actor) => {
      const out = await BrowseTheWeb.as(actor).runFlow(flow, params, { stopAt });
      TakeNotes.as(actor).take(flow, out);
    })),
};

export const ScreenShows = {
  the: screen => Question.about(`the screen ${screen} shows`, actor => BrowseTheWeb.as(actor).screenShows(screen)),
};
