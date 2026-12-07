// Project hooks. Every export is optional and is commented out here: remove the
// comment on the ones you need. Nested names are `export const <group> = {...}`.
// Hooks that belong to an adapter are described in that adapter's section of harness-api.md.
// Each entry states its signature, the module that calls it, and what happens
// when it is absent.

// cast = Cast.of({ [actorName]: (actor, { row, reg, scope }) => actor })
// Read by the scenario wrapper, which builds the actor a script gets from actorCalled(name), and by
// check.mjs, which validates a row's `actor` against these names. An entry gives the actor its persona
// abilities and returns that same actor, not a promise. The installed adapters' environment abilities
// (database, logs, mail and the like) are added after the entry has run. A throw from an entry is BLOCKED.
// The abilities are the ones an installed adapter's page documents; CallAnApi is the http adapter's.
// A project ability of your own is added the same way, with another whoCan argument.
// Absent: no actor exists, and a row that names an `actor` is refused by check.mjs.
// import { Cast } from './screenplay.mjs';
// import { CallAnApi } from './http.mjs';
// import { BrowseTheWeb } from './adapter-browser.mjs';
// export const cast = Cast.of({
//   admin: (actor, { row, reg, scope }) => actor.whoCan(CallAnApi.at(reg, { scope })),
//   // An actor that drives a page gets its own BrowseTheWeb, and so its own browser session:
//   customer: (actor, { row, reg, scope }) => actor.whoCan(BrowseTheWeb.using({ reg, row, scope })),
// });

// scope({ row, actorName }) -> any
// Called by the scenario wrapper once for each actor, before the cast entry runs. The value is opaque to
// the core: the cast entry receives it, and each environment ability is built with it and hands it to the
// adapter hooks that take it (resolveHost, http.extendClient, and the like). Actors with an equal scope
// share one instance of each environment ability. Use it for anything per-customer or per-deployment,
// read from the row, for example `row.env`.
// Absent: null for every actor.
// export function scope({ row, actorName }) { return row.env?.tenant ?? null; }

// export const lifecycle = {
//   // isWarm({ reg }) -> boolean
//   // Called by run.mjs before bringing the environment up. Absent: warm when the warm marker file named in scenarios.config.json exists.
//   isWarm({ reg }) { return false; },
//
//   // warmUp({ reg }) -> void
//   // Called by run.mjs instead of bringUp when isWarm is true. Absent: runs reset.baseline.
//   warmUp({ reg }) {},
//
//   // bringUp({ epic, rows, reg }) -> { ok: true } | { refused: string }
//   // Called by run.mjs once per run; a thrown Blocked also counts as a refusal.
//   // Absent: runs lifecycle.up from scenarios.config.json, or does nothing when that is null.
//   bringUp({ epic, rows, reg }) { return { ok: true }; },
//
//   // verifyUp({ reg }) -> void
//   // Called by run.mjs after bringUp or warmUp, before any row; throw to stop the run. Absent: no check.
//   verifyUp({ reg }) {},
//
//   // runFacts({ reg }) -> object
//   // Called by run.mjs after the rows, before tearDown, to record facts about this run. Absent: {}.
//   runFacts({ reg }) { return {}; },
//
//   // tearDown({ reg }) -> void
//   // Called by run.mjs at the end of a run, unless bringUp refused. Absent: runs lifecycle.down, or
//   // does nothing when that is null.
//   tearDown({ reg }) {},
// };

// summaryExtras(facts) -> object
// Called by run.mjs when it writes results.json, with what runFacts returned; truthy values are
// copied into the summary. Absent: the summary carries no extras.
// export function summaryExtras(facts) { return {}; }

// registry(raw, opts) -> { accessors?(reg): object, validate?(): void }
// Called by registry.mjs while loading a matrix; accessors are added to the registry object and
// validate runs after loading. Absent: only the adapters' accessors and checks apply.
// export function registry(raw, opts) { return {}; }

// resolveHost(alias, { scope, reg, use }) -> string
// Called wherever an alias is resolved: by flow.mjs (browser adapter) and http.mjs (http adapter);
// use is 'marker', 'navigate' or 'http'. Every adapter passes `scope`, the opaque value the
// project's `scope` hook returned for the actor.
// Absent: reg.host(alias), with https:// added for 'navigate' when the value has no scheme.
// export function resolveHost(alias, { scope, reg, use }) { return alias; }

// requirementGate(row, reg, ctx) -> string | null
// Called by the scenario wrapper (scenario.mjs) before a row that declares `requires`; a string skips
// the row with that reason, null lets it run. A row without `requires` never reaches it.
// Absent: a row that declares `requires` is BLOCKED, because nothing could check it.
// export function requirementGate(row, reg, ctx) { return null; }

// export const browser = {
//   // flowOps -> { [op]: { run(step, env): Promise<void>, browserFree?: boolean, consumes?: string[] } }
//   // Looked up by flow.mjs for a flow line whose first word is not a built-in op.
//   // Absent: only the built-in ops exist.
//   flowOps: {},
//
//   // transformFlow(lines, { name, scope, reg }) -> string[]
//   // Called by flow.mjs on a flow's lines before they run. Absent: the lines run as written.
//   transformFlow(lines, { name, scope, reg }) { return lines; },
//
//   // prepareContext(browserContext) -> Promise<void>
//   // Awaited by browser.mjs once per openBrowser, after the BrowserContext is created and before its
//   // page opens: a route or init script installed here covers the page's first request.
//   // Absent: the context is used as created.
//   async prepareContext(browserContext) {},
// };

// http.extendClient(client, { reg, scope, opts }) -> void
// Called by http.mjs on every client it builds, to add project members; opts are the options the client
// was built with. Absent: the client is left as built.
// export const http = { extendClient(client, { reg, scope, opts }) {} };

// reset.baseline({ reg }) -> Promise<void>
// Called by reset.mjs, and by the default warmUp, to put the project's data in its known state.
// Absent: the baseline command from scenarios.config.json runs, or nothing happens when that is null.
// export const reset = { async baseline({ reg }) {} };

// export const lint = {
//   // context(raw) -> object
//   // Called by lint.mjs once per matrix; the result is passed to every rule. Absent: {}.
//   context(raw) { return {}; },
//
//   // rules(ctx) -> Rule[]
//   // Called by lint.mjs after the adapters' rules are collected. Absent: the project adds no rules.
//   rules(ctx) { return []; },
// };

// selftest.probes(reg, { config }) -> Probe[]
// Called by selftest.mjs after the adapters' probes are collected, for checks that cross adapters.
// Absent: the project adds no probes.
// export const selftest = { probes(reg, { config }) { return []; } };

// export const check = {
//   // keys -> { [envRegistryKey]: (value) => string | null }
//   // Read by check.mjs to validate env_registry keys the core and the adapters do not know; a string
//   // is the error. A key no adapter and no hook names passes unchecked.
//   // Absent: every such key passes unchecked.
//   keys: {},
//
//   // rowFields -> { [field]: (value, row) => string | null }
//   // Read by check.mjs to validate extra row fields; a string is the error. A field the hook does
//   // not list passes unchecked, and so does a listed field a row leaves out.
//   // Absent: every extra field passes unchecked.
//   rowFields: {},
// };

export {};
