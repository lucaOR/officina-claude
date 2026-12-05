import { assignCodes, idOfRef } from "../core/codes.mjs";
import { validateClusters } from "../core/clusters.mjs";
import { nextId, qualify } from "../core/ids.mjs";
import { labeller } from "../core/labels.mjs";
import { linkTicketToCriterion } from "../core/links.mjs";
import { criteriaOf, recheckCandidates, unlinkedCriteria } from "../core/model.mjs";
import { loadModel, mutateModel } from "../store/model.mjs";
import { scopeOf, withScopeLock } from "../store/scope.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { list, nullable, parseInput, shape, str } from "./check.mjs";
import { criterionId, ticketId } from "./fields.mjs";
import { ActionError, needCriteria, needTicket } from "./helpers.mjs";

/**
 * The slot actions, each cut at its agent call: `*Before` holds every check that can be made up front and says which
 * agent to run, the caller runs it (nothing here starts an agent), and `*After` takes what the agent proposed and
 * applies or returns it. Plans and outcomes are plain JSON, so a caller can keep them with a run.
 *
 * Every `*After` reloads the initiative snapshot and reuses nothing read in `*Before`, because the outcome may be
 * applied in a later call, and a stale snapshot would write over changes made in between. The ones that write
 * (`clusteringAfter`, `linkCriteriaAfter`) hold the scope lock across that reload and the write, so no change lands
 * between them. `recheckLinksAfter` and `recheckTicketAfter` write nothing and take no lock.
 */

/** One tool call of the agent: its name, the input it gave, and whether the tool accepted it. */
/** What an agent run left behind. `error` is the message of the run's first error event. */
/** What a `*Before` decides: the action is already answered (`skip`), or the agent has to run (`plan`). */

/** What the facade needs to know about the actions of this module: where each runs and what a refused caller is told holds the slot. */
export const RUN_ACTIONS = {
  runClustering: { level: "epic", holds: "clustering" },
  proposeSplit: { level: "initiative", holds: "a split" },
  linkCriteria: { level: "epic", holds: "a link check" },
  recheckLinks: { level: "epic", holds: "a link check" },
  recheckTicket: { level: "epic", holds: "a link check" },
};

const noBody = shape({});
const ticketIn = shape({ ticket: ticketId });
const splitIn = shape({ criterion: criterionId });
// A reply from an agent may carry keys the checks do not name: they are dropped.
const reply = (c, what) => (value) => {
  try {
    return c(value, "reply");
  } catch (err) {
    if (err instanceof ActionError) throw new Error(`${what} reply has the wrong shape`, { cause: err });
    throw err;
  }
};
const clusterReply = reply(shape({ areas: list(shape({ name: str(), criteria: list(str()) }, { strip: true })) }, { strip: true }), "the clusterer's");
const splitReply = reply(
  shape({ criteria: list(shape({ text: str(), epic: nullable(str()), newEpic: nullable(str()) }, { strip: true })) }, { strip: true }),
  "the splitter's",
);
const linkReply = reply(shape({ criteria: list(str()) }, { strip: true }), "the linker's");

/** The last accepted call of tool `name`, else the reason: the last refusal's error, or `none`. */
function lastAccepted(o, name, none) {
  let found;
  let reason = none;
  for (const p of o.proposals) {
    if (p.name !== name) continue;
    if (p.ok) found = { input: p.input };
    else reason = p.error ?? reason;
  }
  return found ? { ok: true, input: found.input } : { ok: false, reason };
}

/** The clusterer names Criteria by code; the model keeps ids. */
const inIds = (r, codes) => ({
  areas: r.areas.map((a) => ({ name: a.name, criteria: a.criteria.map((c) => idOfRef(c, codes)) })),
});
/** The codes the screens show for `dir`'s Criteria: the stored ones, qualified (E1.C3) in an epic. The clusterer reads and answers in these. */
const shownCodes = (dir, codes) => {
  const scope = scopeOf(dir);
  return scope.level === "epic" ? Object.fromEntries(Object.entries(codes).map(([id, code]) => [id, qualify(scope.epic, code)])) : codes;
};

export async function clusteringBefore(initDir, input) {
  parseInput(noBody, input ?? {});
  if (criteriaOf(await loadSnapshot(initDir)).length === 0) throw new ActionError("no Criteria to cluster");
  return { request: { role: "clusterer" } };
}

/**
 * Check the clusterer's last accepted grouping and replace every area in one mutateModel. Nothing is written when the run
 * errored, when no grouping was accepted, or when the grouping fails validation again at write time, so a bad reply
 * leaves model.toml as it was. An area keeps its id when its name is unchanged.
 */
export async function clusteringAfter(initDir, outcome) {
  if (outcome.error !== undefined) throw new Error(outcome.error);
  await withScopeLock(initDir, async () => {
    const ids = criteriaOf(await loadSnapshot(initDir));
    const picked = lastAccepted(outcome, "proposeAreas", "the clusterer proposed no areas");
    if (!picked.ok) {
      // The tool's error names raw ids for the agent; the user reads codes, so check the last refused reply again with labels.
      const refused = outcome.proposals.filter((p) => p.name === "proposeAreas" && !p.ok).at(-1);
      if (refused) {
        let last;
        try {
          last = clusterReply(refused.input);
        } catch {
          last = undefined;
        }
        if (last) {
          const codes = shownCodes(initDir, assignCodes(ids, (await loadModel(initDir)).codes));
          const v = validateClusters(inIds(last, codes), ids, (id) => codes[id] ?? id);
          if (!v.ok) throw new Error(v.error);
        }
      }
      throw new Error(picked.reason);
    }
    const parsed = clusterReply(picked.input);
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(ids, m.codes);
      const shown = shownCodes(initDir, m.codes);
      const v = validateClusters(inIds(parsed, shown), ids, (id) => shown[id] ?? id);
      if (!v.ok) throw new Error(v.error);
      const used = new Set();
      const old = m.areas;
      const kept = v.areas.map((a) => {
        const prev = old.find((o) => o.name === a.name);
        if (prev) used.add(prev.id);
        return { ...a, id: prev?.id ?? "" };
      });
      const taken = [...used];
      for (const a of kept) if (!a.id) {
        a.id = nextId("A", [...old.map((o) => o.id), ...taken]);
        taken.push(a.id);
      }
      m.areas = kept;
    });
  });
}

/**
 * The Criteria of the linker's last accepted proposeLinks call, as the agent named them. An error outcome is its message;
 * a refused proposal keeps its error as the reason, and a later accepted one replaces it. With no accepted proposal the
 * reason is the last refusal, or that none was made. An accepted reply that is not a list of strings is refused.
 */
export function linkerResult(o) {
  if (o.error !== undefined) return { ok: false, reason: o.error };
  const picked = lastAccepted(o, "proposeLinks", "the linker proposed no Criteria");
  if (!picked.ok) return picked;
  try {
    return { ok: true, criteria: linkReply(picked.input).criteria };
  } catch (err) {
    return { ok: false, reason: (err).message };
  }
}

export async function splitBefore(initDir, input) {
  const { criterion } = parseInput(splitIn, input);
  const s = await loadSnapshot(initDir);
  needCriteria(s, [criterion]);
  // The agent names the Criterion by the code the screens show, which is its focus.
  return { request: { role: "splitter", focus: labeller(s)(criterion) } };
}

/** The epic Criteria of the splitter's last accepted proposeEpicCriteria call. Nothing is written: the user accepts each proposal with acceptSplit. */
export async function splitAfter(_initDir, outcome) {
  if (outcome.error !== undefined) throw new Error(outcome.error);
  const picked = lastAccepted(outcome, "proposeEpicCriteria", "the splitter proposed no epic Criteria");
  if (!picked.ok) throw new Error(picked.reason);
  return splitReply(picked.input).criteria;
}

export async function linkCriteriaBefore(initDir, input) {
  const { ticket: tid } = parseInput(ticketIn, input);
  const before = await loadSnapshot(initDir);
  needTicket(before, tid);
  const label = labeller(before)(tid);
  if ((before.statuses[tid] ?? "draft") !== "draft") throw new ActionError(`${label} is not a draft`);
  if (before.model.links.some((l) => l.ticket === tid)) throw new ActionError(`${label} already has Criteria linked`);
  if (!before.view.readiness.confirmed) throw new ActionError("the initiative is not confirmed: confirm it first");
  if (criteriaOf(before).length === 0) return { skip: [] };
  return { plan: { ticket: tid, request: { role: "linker", focus: tid } } };
}

/**
 * Link the Criteria the linker proposed. The agent names Criteria by code, so the codes are turned into stored ids here,
 * under the lock, where the ticket is checked again because it may have left draft, or been linked by hand, while the
 * agent ran. The last accepted proposal wins, and an empty one is an answer: it writes nothing. Returns the display codes
 * linked, in the agent's order.
 */
export async function linkCriteriaAfter(initDir, plan, outcome) {
  const tid = plan.ticket;
  const run = linkerResult(outcome);
  if (!run.ok) throw new Error(run.reason);
  return await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    const label = labeller(s)(tid);
    const ticket = s.tickets.find((t) => t.id === tid);
    if (!ticket || (s.statuses[tid] ?? "draft") !== "draft") throw new ActionError(`${label} is no longer a draft; no links were written`);
    if (s.model.links.some((l) => l.ticket === tid)) throw new ActionError(`${label} already has Criteria linked; no links were written`);
    const ids = [...new Set(run.criteria.map((c) => idOfRef(c, s.view.codeOf)))];
    needCriteria(s, ids);
    if (ids.length > 0) {
      await mutateModel(initDir, (m) => {
        m.codes = assignCodes(criteriaOf(s), m.codes);
        for (const c of ids) linkTicketToCriterion(m, tid, c);
      });
    }
    const name = labeller(s);
    return ids.map(name);
  });
}

/**
 * It is apart from linkCriteria because that one refuses a ticket that is linked or no longer a draft, while a
 * Criterion added late can be served by exactly such a ticket.
 */
export async function recheckLinksBefore(
  initDir,
  input,
) {
  parseInput(noBody, input ?? {});
  const s = await loadSnapshot(initDir);
  if (!s.view.readiness.confirmed) throw new ActionError("the initiative is not confirmed: confirm it first");
  const unlinked = unlinkedCriteria(s);
  const candidates = unlinked.length === 0 ? [] : recheckCandidates(s);
  if (candidates.length === 0) return { skip: { unlinked: unlinked.length, checked: 0, proposals: [], failed: [] } };
  const tickets = candidates.map((t) => t.id);
  return { plan: { unlinked, tickets, requests: tickets.map((t) => ({ role: "linker", focus: t })) } };
}

/**
 * The ticket links the linker proposed for the Criteria that had no link when the check started (`plan.unlinked`), one
 * outcome per ticket. It writes nothing: the user accepts each pair, which posts linkTicket. A ticket whose run errored,
 * ended with no accepted proposal, or answered with a malformed reply is listed in `failed`, and the other tickets still count.
 */
export async function recheckLinksAfter(
  initDir,
  plan,
  outcomes,
) {
  const s = await loadSnapshot(initDir);
  const open = new Set(plan.unlinked);
  const name = labeller(s);
  const found = new Map();
  const failed = [];
  for (const tid of plan.tickets) {
    const run = linkerResult(Object.hasOwn(outcomes, tid) ? outcomes[tid] : { proposals: [] });
    if (!run.ok) {
      failed.push({ ticket: tid, label: name(tid), reason: run.reason });
      continue;
    }
    const t = s.tickets.find((x) => x.id === tid);
    if (!t) {
      failed.push({ ticket: tid, label: name(tid), reason: "the ticket no longer exists" });
      continue;
    }
    for (const c of run.criteria) {
      const id = idOfRef(c, s.view.codeOf);
      if (!open.has(id)) continue;
      found.set(`${tid}:${id}`, { criterion: id, code: name(id), ticket: tid, label: name(tid), title: t.title });
    }
  }
  const at = (ids, id) => ids.indexOf(id);
  const order = s.tickets.map((t) => t.id);
  const proposals = [...found.values()].sort((a, b) => at(plan.unlinked, a.criterion) - at(plan.unlinked, b.criterion) || at(order, a.ticket) - at(order, b.ticket));
  return { unlinked: plan.unlinked.length, checked: plan.tickets.length, proposals, failed };
}

/**
 * Unlike linkCriteria it takes a ticket in any status and with links already, because the ticket text may have just changed.
 */
export async function recheckTicketBefore(initDir, input) {
  const { ticket: tid } = parseInput(ticketIn, input);
  const s = await loadSnapshot(initDir);
  needTicket(s, tid);
  const label = labeller(s)(tid);
  if (!s.view.readiness.confirmed) throw new ActionError("the initiative is not confirmed: confirm it first");
  if (criteriaOf(s).length === 0) return { skip: { ticket: tid, label, add: [], remove: [] } };
  return { plan: { ticket: tid, request: { role: "linker", focus: tid } } };
}

/**
 * How the ticket's links would change: the Criteria the linker names that the ticket does not serve (`add`) and the
 * Criteria the ticket serves that it no longer names (`remove`), each in Criterion order. It writes nothing: the user
 * accepts each change, which posts linkTicket or unlinkTicket.
 */
export async function recheckTicketAfter(initDir, plan, outcome) {
  const tid = plan.ticket;
  const run = linkerResult(outcome);
  if (!run.ok) throw new Error(run.reason);
  const s = await loadSnapshot(initDir);
  const name = labeller(s);
  const all = criteriaOf(s);
  const proposed = new Set(run.criteria.map((c) => idOfRef(c, s.view.codeOf)));
  const linked = new Set(s.model.links.filter((l) => l.ticket === tid).map((l) => l.criterion));
  const row = (c) => ({ criterion: c, code: name(c) });
  return {
    ticket: tid, label: name(tid),
    add: all.filter((c) => proposed.has(c) && !linked.has(c)).map(row),
    remove: all.filter((c) => linked.has(c) && !proposed.has(c)).map(row),
  };
}
