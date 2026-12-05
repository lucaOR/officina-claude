import { sha256 } from "./sha256.mjs";

export const EMPTY_BRIEF = { description: "", references: [], notes: [] };

/** A hash of what the Brief says: the description and the references in stored order. Notes are left out on purpose. */
export const briefDigest = (b) =>
  sha256(JSON.stringify([b.description.trim(), b.references.map((r) => [r.label, r.target])]));

/** An initiative confirmation exists and was given at this Brief hash. */
export const initiativeReady = (m, hash) =>
  m.confirmations.some((c) => c.kind === "initiative" && c.digest === hash);

/** Criteria confirmed against a Brief that has since changed. A confirmation without a `brief` is never flagged. */
export const flaggedCriteria = (m, hash) =>
  m.confirmations.filter((c) => c.kind === "criterion" && c.brief !== undefined && c.brief !== hash).map((c) => c.id);

export function deriveReadiness(m, brief, findings) {
  const digest = briefDigest(brief);
  const confirmed = m.confirmations.some((c) => c.kind === "initiative");
  const ready = initiativeReady(m, digest);
  const reviewed = !m.briefReview ? "never" : m.briefReview.digest === digest ? "current" : "older";
  const openFindings = findings.filter((f) => f.status === "open").length;
  const state = confirmed
    ? ready ? "ready" : "changed"
    : reviewed !== "current" ? "not-reviewed" : openFindings > 0 ? "open-findings" : "nothing-open";
  return { confirmed, ready, changed: confirmed && !ready, reviewed, openFindings, digest, state };
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** An epic's own reason it is not done as an epic, or "" . */
export function epicReason(e) {
  const unconfirmed = e.criteria.filter((c) => !c.confirmed).length;
  const stale = e.criteria.filter((c) => c.confirmed && c.stale).length;
  return e.criteria.length === 0 ? "no Criteria"
    : unconfirmed > 0 ? `${unconfirmed} not confirmed`
    : stale > 0 ? `${stale} stale`
    : !e.checkerFresh ? "checker not run"
    : e.openChecks > 0 ? plural(e.openChecks, "open check", "open checks")
    : "";
}

/** The four levels the initiative moves through, in order: its Criteria, then the epics, then the tickets of each epic. The first that is not done is what needs the user. */
export function levels(s) {
  const { model, view, epics } = s;
  const r = view.readiness;
  const criteria = s.items.filter((i) => i.kind === "criterion" || i.kind === "point").map((i) => i.id);
  const level = (name, reason, empty = false) => ({ name, done: reason === "" && !empty, reason });

  const initiativeReason = r.ready ? "" : r.state === "changed" ? "changed" : r.state === "open-findings" ? `${r.openFindings} open` : r.state === "nothing-open" ? "not confirmed" : "not reviewed";

  const confirmedIds = new Set(model.confirmations.filter((c) => c.kind === "criterion").map((c) => c.id));
  const staleIds = new Set(view.stale);
  const unconfirmed = criteria.filter((c) => !confirmedIds.has(c)).length;
  const staleCriteria = criteria.filter((c) => confirmedIds.has(c) && staleIds.has(c)).length;
  const openChecks = model.checks.filter((c) => c.status === "open").length;
  const criteriaReason =
    criteria.length === 0 ? "none yet"
    : unconfirmed > 0 ? `${unconfirmed} not confirmed`
    : staleCriteria > 0 ? `${staleCriteria} stale`
    : view.flagged.length > 0 ? `${view.flagged.length} flagged`
    : view.gates.checkerRun === false ? "checker not run"
    : openChecks > 0 ? plural(openChecks, "open check", "open checks")
    : "";

  const unrefined = criteria.filter((c) => (view.refinedBy[c]?.length ?? 0) === 0);
  const firstWithReason = epics.map((e) => ({ e, reason: epicReason(e) })).find((x) => x.reason !== "");
  const epicsReason =
    unrefined.length === 1 ? `${view.codeOf[unrefined[0]] ?? unrefined[0]} has no epic`
    : unrefined.length > 1 ? `${unrefined.length} have no epic`
    : firstWithReason ? `${firstWithReason.e.id}: ${firstWithReason.reason}`
    : "";

  const notGreen = epics.find((e) => !e.criteriaGreen);
  const staleTickets = epics.find((e) => e.staleTickets > 0);
  const greenCount = (e) => e.criteria.filter((c) => c.state !== "satisfied" || !c.confirmed || c.stale).length;
  const ticketsReason =
    epics.length === 0 ? "no epics yet"
    : notGreen ? (notGreen.criteria.length === 0 ? `${notGreen.id}: no Criteria` : `${notGreen.id}: ${greenCount(notGreen)} not green`)
    : staleTickets ? `${staleTickets.id}: ${staleTickets.staleTickets} stale`
    : "";

  const none = criteria.length === 0;
  return [
    level("initiative", initiativeReason),
    level("criteria", criteriaReason, none),
    level("epics", epicsReason, none),
    level("tickets", ticketsReason, none),
  ];
}
