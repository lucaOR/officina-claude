import { sha256 } from "./sha256.mjs";
import { initiativeKey, qualify, ticketKey } from "./ids.mjs";
import { flaggedCriteria } from "./readiness.mjs";

/** "hole" is an open hole check; "no-ticket" only means no ticket serves the Criterion yet, which is normal before delivery is planned; "no-epic" is the same for an initiative Criterion no epic Criterion refines. */

/** Open check findings of the given kinds that name the item by its id. A code is never matched: C<n> codes and stored C<n> ids share a namespace. */
function openChecks(m, id, kinds) {
  return m.checks.filter((c) => c.status === "open" && kinds.includes(c.kind) && c.refs.includes(id));
}

/** The initiative Criterion ids an epic Criterion refines, sorted. */
export const refinedIds = (m, id) => [...new Set(m.refines.filter((r) => r.criterion === id).map((r) => r.initiative))].sort();

function criteriaServedBy(ticket, m) {
  return [...new Set(m.links.filter((l) => l.ticket === ticket).map((l) => l.criterion))];
}

function hasLink(c, m, known) {
  return m.links.some((l) => l.criterion === c && (known === null || known.has(l.ticket)));
}

/** Epic level: conflict > hole > no-ticket > not-enough (an open not-enough check) > satisfied. `known` null means every link counts. */
function stateOf(c, m, known) {
  if (openChecks(m, c, ["conflict"]).length > 0) return "conflict";
  if (openChecks(m, c, ["hole"]).length > 0) return "hole";
  if (!hasLink(c, m, known)) return "no-ticket";
  return openChecks(m, c, ["not-enough"]).length > 0 ? "not-enough" : "satisfied";
}

/** Epic level: conflict > hole > no-ticket > not-enough > satisfied. "draft" is part of the type for the UI's use; nothing derived here yields it. */
export function criterionState(c, m, tickets) {
  return stateOf(c, m, new Set(tickets.map((t) => t.id)));
}

/** Initiative level: conflict > hole > no-epic (refiners === 0) > not-enough > satisfied. */
export function initiativeCriterionState(c, m, refiners) {
  if (openChecks(m, c, ["conflict"]).length > 0) return "conflict";
  if (openChecks(m, c, ["hole"]).length > 0) return "hole";
  if (refiners === 0) return "no-epic";
  return openChecks(m, c, ["not-enough"]).length > 0 ? "not-enough" : "satisfied";
}

export function holes(
  m,
  criteria,
  tickets,
) {
  const served = new Set(m.links.map((l) => l.criterion));
  const serving = new Set(m.links.map((l) => l.ticket));
  return {
    criteriaWithoutTicket: criteria.filter((c) => !served.has(c)),
    ticketsWithoutCriterion: tickets.filter((t) => !serving.has(t)),
  };
}

/**
 * sha256 over the item text and the texts of what it depends on, in id order: a ticket the Criteria it serves,
 * an epic Criterion the initiative Criteria it refines (read from `initiativeKey`). A Criterion that refines nothing hashes as before.
 */
export function digestFor(kind, id, text, m) {
  const own = text[kind === "ticket" ? ticketKey(id) : id] ?? "";
  const pairs =
    kind === "ticket"
      ? criteriaServedBy(id, m).sort().map((c) => [c, text[c] ?? ""])
      : refinedIds(m, id).map((i) => [i, text[initiativeKey(i)] ?? ""]);
  return sha256(JSON.stringify([own, pairs]));
}

/** An initiative confirmation has no per-item digest here, so it is never stale from this function. */
export function isStale(conf, text, m) {
  if (conf.kind === "initiative") return false;
  return digestFor(conf.kind, conf.id, text, m) !== conf.digest;
}

const confirmationOf = (m, kind, id) =>
  m.confirmations.find((c) => c.kind === kind && c.id === id);

export function isPaused(ticket, m, text) {
  const ticketWasConfirmed = confirmationOf(m, "ticket", ticket) !== undefined;
  return criteriaServedBy(ticket, m).some((c) => {
    const conf = confirmationOf(m, "criterion", c);
    return conf ? isStale(conf, text, m) : ticketWasConfirmed;
  });
}

/** sha256 over every Criterion's id and text, in id order: what a checker run vouches for. */
export function criteriaDigest(items) {
  return sha256(JSON.stringify([...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).map((i) => [i.id, i.text])));
}

/** What a checker run vouches for: the Criteria it read and, at the epic level, the initiative Criteria it read beside them. Without related texts it is `criteriaDigest(own)`, so an initiative's marker is unchanged. */
export function checkDigest(own, related) {
  return criteriaDigest(related.length === 0 ? own : [...own, ...related]);
}

/**
 * The texts a checker run reads beside the Criteria. Epic: { id: initiativeKey(i), text } for each initiative id the epic's refine rows name, sorted.
 * Initiative: { id: "E1/C3", text: `${text}\n${refines sorted, space-joined}` } for every epic Criterion.
 */
export function relatedOf(s) {
  if (s.level === "epic") {
    const ids = [...new Set(s.model.refines.map((r) => r.initiative))].sort();
    return ids.map((id) => ({ id: initiativeKey(id), text: s.up?.items.find((i) => i.id === id)?.text ?? "" }));
  }
  return s.epics.flatMap((e) => e.criteria.map((c) => ({ id: `${e.id}/${c.id}`, text: `${c.text}\n${[...c.refines].sort().join(" ")}` })));
}

/** True when a checker run is recorded and the Criteria (and related texts) are unchanged since it. A check that has not run is not green. */
export function checkIsFresh(m, items, related = []) {
  return m.checkRun !== undefined && m.checkRun.digest === checkDigest(items.filter(isCriterionItem), related);
}

/** Per initiative Criterion: no confirmation -> unconfirmed; isStale -> stale; else confirmed. */
export function upStates(m, items) {
  const text = textMap(items, []);
  const states = {};
  for (const i of items.filter(isCriterionItem)) {
    const conf = confirmationOf(m, "criterion", i.id);
    states[i.id] = !conf ? "unconfirmed" : isStale(conf, text, m) ? "stale" : "confirmed";
  }
  return states;
}

/**
 * `tickets` is optional: without it every link counts. A Criterion is green when satisfied, confirmed and not stale, so `text` is required.
 * `refinedBy` given (even `{}`) means initiative level: a Criterion is satisfied by an epic Criterion refining it. Omitted means epic level: by a ticket link.
 */
export function gates(m, criteria, text, tickets, refinedBy) {
  const known = tickets ? new Set(tickets.map((t) => t.id)) : null;
  const criteriaGreen = criteria.length > 0 && criteria.every((c) => {
    const conf = confirmationOf(m, "criterion", c);
    const state = refinedBy ? initiativeCriterionState(c, m, refinedBy[c]?.length ?? 0) : stateOf(c, m, known);
    return state === "satisfied" && conf !== undefined && !isStale(conf, text, m);
  });
  return { criteriaGreen };
}

/** The board-wide reason no Criterion can be confirmed now, or null. Server and UI both ask this, so they cannot drift. Left out, `checkFresh` is not checked. */
export function criterionGate(r, checkFresh) {
  if (!r.confirmed) return "not-ready";
  if (!r.ready) return "changed";
  if (checkFresh === false) return "checker-not-run";
  return null;
}

const GATE_REASON = (label) => ({
  "not-ready": `the initiative is not ready yet, so ${label} stays a draft`,
  changed: "the initiative changed since it was confirmed: confirm it again first",
  "checker-not-run": "the checker has not run on the current Criteria: run it first",
});

export function canConfirm(
  kind,
  id,
  m,
  text,
  /** Whether a checker run covers the current Criteria. A Criterion is refused when this is `false`; left out, it is not checked (the UI mirror passes it from the view). */
  checkFresh,
  /** Where the initiative stands. Left out: confirmed means ready, so only the Brief-changed gate is not checked. */
  readiness,
  opts = {},
) {
  const name = (x) => opts.label?.(x) ?? m.codes[x] ?? x;
  const refuse = (c, of) => ({
    ok: false,
    reason: `${name(of)} has an open ${c.kind} (${name(c.id)}): ${c.text}`,
  });
  const names = kind === "criterion" ? [id] : [id, ...criteriaServedBy(id, m)];
  for (const n of names) {
    const found = openChecks(m, n, ["hole", "conflict"])[0];
    if (found) return refuse(found, n);
  }
  if (kind === "criterion") {
    const label = name(id);
    const confirmed = initiativeConfirmed(m);
    const gate = criterionGate(readiness ?? { confirmed, ready: confirmed }, checkFresh);
    if (gate) return { ok: false, reason: GATE_REASON(label)[gate], gate };
    const { up, refiners } = opts;
    if (up) {
      const refined = refinedIds(m, id);
      if (refined.length === 0) return { ok: false, reason: `${label} refines no initiative Criterion` };
      for (const i of refined) {
        const state = up.states[i] ?? "unconfirmed";
        if (state === "unconfirmed") return { ok: false, reason: `${up.codes[i] ?? i} is not confirmed yet` };
        if (state === "stale") return { ok: false, reason: `${up.codes[i] ?? i} changed since it was confirmed` };
      }
    }
    if (refiners === 0) return { ok: false, reason: `${label} has no epic Criterion yet` };
    const state = refiners === undefined ? stateOf(id, m, null) : initiativeCriterionState(id, m, refiners);
    if (state !== "satisfied") return { ok: false, reason: `${label} is not satisfied yet` };
  }
  if (kind === "ticket") {
    const served = criteriaServedBy(id, m);
    if (served.length === 0) return { ok: false, reason: `${name(id)} serves no Criterion` };
    for (const c of served) {
      const label = name(c);
      if (stateOf(c, m, null) !== "satisfied") return { ok: false, reason: `${label} is not satisfied yet` };
      const conf = confirmationOf(m, "criterion", c);
      if (!conf) return { ok: false, reason: `${label} is not confirmed yet` };
      if (isStale(conf, text, m)) return { ok: false, reason: `${label} changed since it was confirmed` };
    }
  }
  return { ok: true };
}

/** An imported item the model treats as a Criterion: both `criterion` and `point` items (spec: imported points display as Criteria). */
export const isCriterionItem = (i) => i.kind === "criterion" || i.kind === "point";

export const initiativeConfirmed = (m) => m.confirmations.some((c) => c.kind === "initiative");

/**
 * Item id to text, `ticket:<id>` to a ticket's title with its description, and `initiative:<id>` to an initiative Criterion's text
 * (the epic level reads those), so no two ever mask each other. The digests are taken over this.
 */
export function textMap(items, tickets, upItems = []) {
  const text = {};
  for (const i of items) text[i.id] = i.text;
  for (const t of tickets) text[ticketKey(t.id)] = t.description ? `${t.title}\n${t.description}` : t.title;
  for (const i of upItems) text[initiativeKey(i.id)] = i.text;
  return text;
}

/** What `deriveView` needs besides the model: the level it reads at and what that level reads from beside it. */

/**
 * Everything the screens need, derived. Until the initiative is confirmed every Criterion is "draft",
 * because nothing has been checked yet and a check that has not run is not green.
 */
export function deriveView(m, items, tickets, ctx) {
  const criteria = items.filter(isCriterionItem).map((i) => i.id);
  const epic = ctx.level === "epic";
  const text = textMap(items, tickets, epic ? ctx.up.items : []);
  const { readiness } = ctx;
  const states = {};
  for (const c of criteria) {
    states[c] = !readiness.confirmed
      ? "draft"
      : epic
        ? criterionState(c, m, tickets)
        : initiativeCriterionState(c, m, ctx.refinedBy[c]?.length ?? 0);
  }
  const stale = m.confirmations.filter((c) => c.kind !== "initiative" && isStale(c, text, m)).map((c) => c.id);
  const codeOf = epic ? Object.fromEntries(Object.entries(m.codes).map(([id, code]) => [id, qualify(ctx.up.epic.id, code)])) : { ...m.codes };
  return {
    states,
    paused: tickets.filter((t) => isPaused(t.id, m, text)).map((t) => t.id),
    stale,
    gates: {
      criteriaGreen: (epic ? gates(m, criteria, text, tickets) : gates(m, criteria, text, tickets, ctx.refinedBy)).criteriaGreen,
      checkerRun: checkIsFresh(m, items, ctx.related),
    },
    codeOf,
    readiness,
    flagged: flaggedCriteria(m, readiness.digest).filter((id) => criteria.includes(id)),
    refinedBy: epic ? {} : { ...ctx.refinedBy },
  };
}

/** The stored ids of every Criterion in the snapshot (a removed one is no longer an item), points included. */
export const criteriaOf = (s) => s.items.filter(isCriterionItem).map((i) => i.id);

/** The Criteria no ticket is linked to, in `criteriaOf` order. */
export const unlinkedCriteria = (s) => {
  const linked = new Set(s.model.links.map((l) => l.criterion));
  return criteriaOf(s).filter((id) => !linked.has(id));
};

/** The tickets a recheck runs the linker on: every ticket that is not dropped. */
export const recheckCandidates = (s) =>
  s.tickets.filter((t) => (s.statuses[t.id] ?? "draft") !== "dropped");

/** Why the user cannot edit this ticket's text, or null when they can. */
export function ticketEditBlock(s, id) {
  const t = s.tickets.find((x) => x.id === id);
  if (!t) return "unknown";
  if (s.items.some((i) => i.id === id && i.kind === "point")) return "point";
  const status = s.statuses[id] ?? "draft";
  return status === "done" || status === "dropped" ? status : null;
}

/** The ids among `ids` that are not an existing Criterion. Shared by the user's actions and the agent's tools. */
export function unknownCriteria(s, ids) {
  const known = new Set(criteriaOf(s));
  return ids.filter((c) => !known.has(c));
}
