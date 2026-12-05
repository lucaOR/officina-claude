import { briefDigest, EMPTY_BRIEF } from "../../src/core/readiness.mjs";
import { deriveView } from "../../src/core/model.mjs";
import { deriveReadiness } from "../../src/core/readiness.mjs";

export const emptyModel = () => ({ codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [] });

export const criterion = (id, text = `text of ${id}`) => ({
  id, kind: "criterion", text, status: "open", date: "2026-11-30", source: "x", commit: "abc1234", state: "imported-unverified", evidence: "", ruling: "",
});
export const ticket = (id, over = {}) => ({
  id, title: `title of ${id}`, type: "feature", description: "", verify: "", unknown: "", ...over,
});
export const check = (id, kind, refs, text = `${kind} ${id}`) => ({
  id, kind, text, refs, status: "open", closedReason: "",
});
export const initiativeConfirmation = { kind: "initiative", id: "initiative", digest: briefDigest(EMPTY_BRIEF), at: "2026-11-30" };

/** The view of an initiative-level snapshot, read the way loadSnapshot reads it. */
export const initiativeView = (model, items, tickets, findings = [], brief = EMPTY_BRIEF, refinedBy = {}) =>
  deriveView(model, items, tickets, { level: "initiative", readiness: deriveReadiness(model, brief, findings), refinedBy, related: [] });

/** A snapshot whose view is derived from its model, as loadSnapshot does. */
export function snapshot(over = {}) {
  const { model: m, refinedBy, level = "initiative", ...rest } = over;
  const model = { ...emptyModel(), ...m };
  const items = rest.items ?? [];
  const tickets = rest.tickets ?? [];
  const findings = rest.findings ?? [];
  return {
    title: "", items, tickets, statuses: {}, reqs: [], proposals: { new: [], superseded: [] }, findings,
    time: { estimates: [], work: [], spans: [] }, memlog: [], digests: {}, lastLooked: null, brief: { description: "", references: [], notes: [] },
    epics: [], ...rest, model, level,
    view: level === "epic" && rest.up
      ? deriveView(model, items, tickets, { level: "epic", readiness: deriveReadiness(model, rest.brief ?? EMPTY_BRIEF, findings), up: rest.up, related: [] })
      : initiativeView(model, items, tickets, findings, rest.brief ?? EMPTY_BRIEF, refinedBy),
  };
}

/** A dashboard with nothing in it. */
export const emptyDashboard = (over = {}) => ({
  initiative: { ready: true, openFindings: 0 }, gates: { criteriaGreen: false },
  next: null, progress: { total: 0, confirmed: 0, contradicted: 0, unknowable: 0, unverified: 0 }, time: { estimated: 0, logged: 0, calibration: null }, attention: [],
  ...over,
});

/** An epic as the initiative sees it: done by default, so a test sets only what it is about. */
export const epicSummary = (over = {}) => ({
  id: "E1", title: "Epic", criteria: [], tickets: [], checkerFresh: true, openChecks: 0, criteriaGreen: true, staleTickets: 0, dashboard: emptyDashboard(), ...over,
});

/** An epic Criterion row of an `EpicSummary`: confirmed, satisfied and fresh unless `over` says otherwise. */
export const epicCriterion = (id, over = {}) => ({
  id, code: `E1.${id}`, text: `text of ${id}`, refines: ["AC-1"], state: "satisfied", confirmed: true, stale: false, ...over,
});

/** What epic E1 reads from the initiative: two confirmed Criteria, C1 and C2 (stored under the same ids). */
export const epicUp = (over = {}) => ({
  epic: { id: "E1", title: "Import" },
  items: [criterion("C1", "Rows are mapped"), criterion("C2", "Totals add up")],
  codes: { C1: "C1", C2: "C2" },
  states: { C1: "confirmed", C2: "confirmed" },
  ...over,
});

/** An epic-level snapshot of E1, derived as loadSnapshot derives it. Its Criterion P1 is shown as `E1.C1` and refines the initiative's C1. */
export const epicSnapshot = (over = {}) =>
  snapshot({
    level: "epic",
    up: epicUp(),
    items: [criterion("P1", "Rows are read")],
    model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation] },
    ...over,
  });
