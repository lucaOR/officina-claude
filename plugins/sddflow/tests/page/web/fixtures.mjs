import { briefDigest } from "../../../src/core/readiness.mjs";
import { digestFor, textMap } from "../../../src/core/model.mjs";
import { check, criterion, initiativeConfirmation, epicCriterion, epicSnapshot, epicSummary, snapshot, ticket } from "../../fixtures/model.mjs";

/** Text that would run as markup if a view put it in the page without escaping. */
export const HOSTILE = '"><script>alert(1)</script><img src=x onerror=1>';

const PLAIN = { title: "Demo initiative", criterion: "Export works", epic: "Export", ticket: "Write the exporter", finding: "Criterion C1 is vague", area: "Reports" };
const EVIL = { title: HOSTILE, criterion: `[x](javascript:alert(1)) ${HOSTILE}`, epic: HOSTILE, ticket: HOSTILE, finding: HOSTILE, area: HOSTILE };

function build(w) {
  const brief = { description: "Export the data", references: [], notes: [] };
  return snapshot({
    title: w.title,
    brief,
    items: [criterion("AC-1", w.criterion), criterion("AC-2", "Totals add up")],
    tickets: [ticket("T1", { title: w.ticket })],
    findings: [{ id: "F1", kind: "gap", text: w.finding, refs: ["AC-1"], status: "open", closedReason: "" }],
    model: {
      codes: { "AC-1": "C1", "AC-2": "C2" },
      confirmations: [{ kind: "initiative", id: "initiative", digest: briefDigest(brief), at: "2026-11-30" }],
      areas: [{ id: "A1", name: w.area, criteria: ["AC-1"] }],
    },
    epics: [
      epicSummary({ id: "E1", title: w.epic, criteria: [epicCriterion("C1")], tickets: [{ id: "T1", code: "E1.T1", title: w.ticket, status: "draft", serves: ["C1"] }], criteriaGreen: false }),
      epicSummary({ id: "E2", title: "Import" }),
    ],
  });
}

/** An initiative snapshot with two Criteria, a ticket, an open finding and two epics, one of them with a Criterion and a ticket. */
export const richSnapshot = () => build(PLAIN);

/** The same snapshot with markup in every text a view shows. */
export const xssSnapshot = () => build(EVIL);

/** One job per status; failed and expired carry a note. */
export function jobsEveryStatus() {
  const statuses = ["queued", "claimed", "running", "done", "failed", "expired"];
  return statuses.map((status, i) => ({
    id: `job-${status}`, action: `runChecks`, initiative: "demo", ...(i % 2 === 0 && { epic: "E1" }), ...(i === 1 && { focus: "C1" }),
    createdAt: `2026-12-0${i + 1}T10:00:00Z`, status,
    ...(status === "failed" && { note: "the agent stopped" }), ...(status === "expired" && { note: "no session claimed it" }),
  }));
}

/** The same jobs with markup in the action, target and note. */
export const xssJobs = () => jobsEveryStatus().map((j) => ({ ...j, action: HOSTILE, initiative: HOSTILE, ...(j.note !== undefined && { note: HOSTILE }) }));

export const initiativeRows = () => [
  { slug: "demo", title: "Demo initiative", stage: "draft", changedAt: "2026-12-04T09:00:00Z", old: false },
  { slug: "legacy", title: "Legacy", stage: null, changedAt: null, old: true },
];

export const xssRows = () => [{ slug: "demo", title: HOSTILE, stage: "draft", changedAt: null, old: false }];

/** A job of the queue, `queued` unless `over` says otherwise. The jobs of a list are oldest first, as `GET /api/jobs` gives them. */
export const jobOf = (over) =>
  ({ initiative: "demo", createdAt: "2026-12-04T10:00:00Z", status: "queued", ...over });

/** What the views draw from, for the initiative `demo`. */
export const viewData = (over = {}) =>
  ({ route: { slug: "demo", view: "criteria" }, snapshot: richSnapshot(), jobs: [], now: Date.parse("2026-12-04T10:00:00Z"), dismissed: new Set(), ...over });

/** Every `href` and `data-nav` value in a piece of markup. */
export const targetsOf = (markup) => [...markup.matchAll(/\b(?:href|data-nav)="([^"]*)"/g)].map((m) => m[1] ?? "");

function buildEpic(w) {
  const time = {
    estimates: [
      { ticket: "T2", hours: 2, by: "user", at: "2026-12-01", accepted: true, reason: "" },
      { ticket: "T1", hours: 3, by: "agent", at: "2026-12-02", accepted: false, reason: "" },
      { ticket: "T3", hours: 1, by: "user", at: "2026-12-01", accepted: true, reason: "" },
    ],
    work: [{ ticket: "T2", date: "2026-12-02", hours: 2.5, note: "" }, { ticket: "T3", date: "2026-12-02", hours: 2, note: "" }],
    spans: [{ ticket: "T2", started: "2026-12-02T09:00:00Z", ended: "" }, { ticket: "T3", started: "2026-12-01T09:00:00Z", ended: "2026-12-01T10:30:00Z" }],
  };
  return epicSnapshot({
    items: [{ ...criterion("P1", w.criterion), state: "contradicted" }, criterion("P2", "Totals add up")],
    tickets: [
      ticket("T1", { title: w.ticket, unknown: "the file format" }),
      ticket("T2", { title: "Write the importer", description: "Reads **rows**.\n\n- one\n- two", verify: "Run `make test`" }),
      ticket("T3", { title: "Wire the button" }),
      ticket("T4", { title: "Paused work" }),
    ],
    statuses: { T1: "draft", T2: "in-progress", T3: "done", T4: "ready-for-dev" },
    time,
    reqs: [
      { id: "R1", text: "Rows are read", sources: ["P1"], supersedes: null, supersededBy: null },
      { id: "R4", text: "Old rule", sources: [], supersedes: null, supersededBy: "R5" },
    ],
    proposals: {
      new: [{ id: "R5", text: "Rows are read in order", sources: ["P1"], supersedes: "R4", supersededBy: null }, { id: "R6", text: "Totals are summed", sources: ["P2"], supersedes: null, supersededBy: null }],
      superseded: [{ id: "R4", by: "R5" }],
    },
    model: {
      codes: { P1: "C1", P2: "C2" },
      refines: [{ criterion: "P1", initiative: "C1" }, { criterion: "P2", initiative: "C2" }],
      links: [{ ticket: "T2", criterion: "P1" }, { ticket: "T3", criterion: "P1" }, { ticket: "T4", criterion: "P2" }],
      areas: [{ id: "A1", name: w.area, criteria: ["P1"] }],
      reqs: [{ id: "Q1", criterion: "P1", relation: "implements", text: "Rows are read" }],
      confirmations: [initiativeConfirmation, { kind: "criterion", id: "P2", digest: "x", at: "2026-12-01" }],
      checks: [check("K1", "hole", ["P1"], "no ticket covers it"), check("K2", "not-enough", ["T2"], "T2 has no test")],
    },
  });
}

/** An epic snapshot (E1) with Criteria, one contradicted, tickets in every column with an agent estimate, an open span, work, specs and proposals. */
export const richEpicSnapshot = () => buildEpic(PLAIN);

/** The same epic with markup in every text a view shows. */
export const xssEpicSnapshot = () => buildEpic(EVIL);

/** The data of a view of epic E1. */
export const epicViewData = (view, over = {}) =>
  viewData({ route: { slug: "demo", view, epic: "E1" }, snapshot: richEpicSnapshot(), ...over });

/** An epic whose ticket T1 can be confirmed: it serves P1, which is satisfied and confirmed against its current text. */
export function confirmableTicketSnapshot() {
  const base = epicSnapshot({ tickets: [ticket("T1")], statuses: { T1: "draft" }, model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], links: [{ ticket: "T1", criterion: "P1" }], confirmations: [initiativeConfirmation] } });
  const digest = digestFor("criterion", "P1", textMap(base.items, base.tickets, base.up?.items ?? []), base.model);
  return epicSnapshot({ tickets: [ticket("T1")], statuses: { T1: "draft" }, model: { ...base.model, confirmations: [initiativeConfirmation, { kind: "criterion", id: "P1", digest, at: "2026-12-01" }] } });
}

/**
 * The overview's fixture: C1 (area Reading) is refined by E1.C1 and E1.C2, C2 (area Errors) by E2.C1. The epic Criteria are stored as
 * P1, P2 and so on, so a code never equals an id. `words` goes into every text a graph draws.
 */
export function graphSnapshot(words = {}) {
  return snapshot({
    title: words.title ?? "Hotel import",
    items: [criterion("AC-1"), criterion("AC-2")],
    model: {
      codes: { "AC-1": "C1", "AC-2": "C2" },
      confirmations: [initiativeConfirmation],
      areas: [{ id: "A1", name: words.area ?? "Reading", criteria: ["AC-1"] }, { id: "A2", name: "Errors", criteria: ["AC-2"] }],
    },
    refinedBy: { "AC-1": ["E1.C1", "E1.C2"], "AC-2": ["E2.C1"] },
    epics: [
      epicSummary({ id: "E1", title: words.epic ?? "Read", criteria: [epicCriterion("P1", { code: "E1.C1", refines: ["AC-1"] }), epicCriterion("P2", { code: "E1.C2", refines: ["AC-1"], state: "no-ticket" })], tickets: [{ id: "T1", code: "E1.T1", title: "a", status: "done", serves: ["P1"] }, { id: "T2", code: "E1.T2", title: "b", status: "blocked", serves: ["P1", "P2"] }] }),
      epicSummary({ id: "E2", title: "Report", criteria: [epicCriterion("P1", { code: "E2.C1", refines: ["AC-2"], state: "conflict" })] }),
    ],
  });
}

/** What a graph view draws from, for the initiative `demo`: no search, nothing hidden, no focus. */
export const graphData = (view, over = {}) =>
  ({ ...viewData({ route: { slug: "demo", view }, snapshot: graphSnapshot() }), search: "", hidden: new Set(), focus: null, selected: null, ...over });

/** The data of epic E1's requirements graph of Criterion `code`. */
export const requirementData = (code, over = {}) =>
  ({ ...epicViewData("requirement", { route: { slug: "demo", view: "requirement", epic: "E1", code } }), search: "", hidden: new Set(), focus: null, selected: null, ...over });
