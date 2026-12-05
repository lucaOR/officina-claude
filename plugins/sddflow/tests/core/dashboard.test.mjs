import { describe, expect, it } from "../helpers/expect.mjs";
import { projectDashboard } from "../../src/core/dashboard.mjs";
import { ticketsCiting } from "../../src/core/links.mjs";
import { epicSummary, emptyDashboard } from "../fixtures/model.mjs";
import { digestFor } from "../../src/core/model.mjs";

const NOW = "2026-11-30T10:00:00Z";
const item = (id, state = "imported-unverified", kind = "criterion") => ({
  id, kind, text: `text ${id}`, status: "open", date: "2026-01-01", source: "s", commit: "abc1234", state, evidence: "", ruling: "",
});
const ticket = (id, title = id, description = "") => ({
  id, title, type: "task", description, verify: "", unknown: "",
});
const model = (o = {}) => ({ codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [], ...o });
const confirmedModel = (o = {}) =>
  model({ confirmations: [{ kind: "initiative", id: "initiative", digest: "", at: NOW }], ...o });
const readiness = (o = {}) => ({ confirmed: false, ready: false, changed: false, reviewed: "never", openFindings: 0, digest: "", state: "not-reviewed", ...o });
const READY = readiness({ confirmed: true, ready: true, reviewed: "current", state: "ready" });
const view = (o = {}) => ({
  states: {}, paused: [], stale: [], gates: { criteriaGreen: false }, codeOf: {}, readiness: readiness(), flagged: [], refinedBy: {}, ...o,
});
const snap = (o = {}) => ({
  title: "", items: [], tickets: [], statuses: {}, reqs: [], proposals: { new: [], superseded: [] }, findings: [],
  time: { estimates: [], work: [], spans: [] }, memlog: [], digests: {}, lastLooked: null, brief: { description: "", references: [], notes: [] }, model: model(), view: view(), level: "epic", epics: [], ...o,
});
const initiative = (o = {}) => snap({ level: "initiative", ...o });

describe("projectDashboard", () => {
  it("not confirmed and not reviewed: Run the review", () => {
    const d = projectDashboard(snap({ items: [item("AC-1")] }), NOW);
    expect(d.next).toEqual({ label: "Run the review", target: "initiative", action: "run-review" });
    const older = projectDashboard(snap({ items: [item("AC-1")], view: view({ readiness: readiness({ reviewed: "older", state: "not-reviewed" }) }) }), NOW);
    expect(older.next?.action).toBe("run-review");
  });
  it("not confirmed, reviewed, with open findings: Close N findings", () => {
    const r = (n) => view({ readiness: readiness({ reviewed: "current", openFindings: n, state: "open-findings" }) });
    const d = projectDashboard(snap({ items: [item("AC-1")], view: r(2) }), NOW);
    expect(d.next).toEqual({ label: "Close 2 findings", target: "initiative", action: "resolve-findings" });
    expect(d.initiative).toEqual({ ready: false, openFindings: 2 });
    expect(projectDashboard(snap({ items: [item("AC-1")], view: r(1) }), NOW).next?.label).toBe("Close 1 finding");
  });
  it("not confirmed, reviewed, nothing open: Confirm the initiative", () => {
    const d = projectDashboard(snap({ items: [item("AC-1")], view: view({ readiness: readiness({ reviewed: "current", state: "nothing-open" }) }) }), NOW);
    expect(d.next).toEqual({ label: "Confirm the initiative", target: "initiative", action: "confirm-initiative" });
    expect(d.initiative).toEqual({ ready: false, openFindings: 0 });
  });
  it("changed: review and confirm again", () => {
    const d = projectDashboard(snap({ items: [item("AC-1")], view: view({ readiness: readiness({ confirmed: true, changed: true, reviewed: "older", state: "changed" }) }) }), NOW);
    expect(d.next).toEqual({ label: "The initiative changed: review and confirm it again", target: "initiative", action: "reconfirm-initiative" });
  });
  it("ready with no Criteria: Add your first Criterion", () => {
    const d = projectDashboard(snap({ view: view({ readiness: READY }) }), NOW);
    expect(d.next).toEqual({ label: "Add your first Criterion", target: "criteria", action: "add-criteria" });
    expect(d.initiative).toEqual({ ready: true, openFindings: 0 });
  });
  it("ready with a stale checker: Run the checker on the Criteria", () => {
    const d = projectDashboard(snap({ items: [item("AC-1")], view: view({ readiness: READY, gates: { criteriaGreen: false, checkerRun: false } }) }), NOW);
    expect(d.next).toEqual({ label: "Run the checker on the Criteria", target: "criteria", action: "run-checker" });
  });
  it("ready: next is Check 10 items against code with 75 unverified", () => {
    const items = Array.from({ length: 75 }, (_, i) => item(`AC-${i + 1}`));
    const d = projectDashboard(snap({ items, view: view({ readiness: READY }) }), NOW);
    expect(d.next).toEqual({ label: "Check 10 items against code", target: "tickets", action: "verify-batch" });
  });
  it("ready, checked, Criteria not green: link tickets", () => {
    const d = projectDashboard(snap({ items: [item("AC-1", "confirmed")], view: view({ readiness: READY }) }), NOW);
    expect(d.next).toEqual({ label: "Link tickets until every Criterion is green", target: "criteria", action: "green-criteria" });
  });
  it("ready with an open finding, a fresh checker and every Criterion green: next is null", () => {
    const gates = { criteriaGreen: true, checkerRun: true };
    const d = projectDashboard(snap({ items: [item("AC-1", "confirmed")], view: view({ gates, readiness: { ...READY, openFindings: 1 } }) }), NOW);
    expect(d.next).toBeNull();
    expect(d.initiative).toEqual({ ready: true, openFindings: 1 });
  });
  it("attention items carry the code the UI shows", () => {
    const d = projectDashboard(snap({ items: [item("P1", "contradicted")], view: view({ codeOf: { P1: "C4" } }) }), NOW);
    expect(d.attention[0]).toMatchObject({ id: "P1", label: "C4" });
  });
  it("progress counts match item states", () => {
    const items = [item("A1", "confirmed"), item("A2", "confirmed"), item("A3", "contradicted"), item("A4", "unknowable"), item("A5")];
    expect(projectDashboard(snap({ items }), NOW).progress).toEqual({ total: 5, confirmed: 2, contradicted: 1, unknowable: 1, unverified: 1 });
  });
  it("attention lists every contradicted item and blocked tickets", () => {
    const items = [item("A1", "contradicted"), item("A2", "contradicted", "point"), item("A3", "confirmed")];
    const d = projectDashboard(snap({ items, tickets: [ticket("T1"), ticket("T2")], statuses: { T1: "blocked", T2: "done" } }), NOW);
    expect(d.attention.filter((a) => a.kind === "contradicted").map((a) => a.id)).toEqual(["A1", "A2"]);
    expect(d.attention.filter((a) => a.kind === "blocked").map((a) => a.id)).toEqual(["T1"]);
  });
  it("changed since last looked lists only ids whose digest differs", () => {
    const d = projectDashboard(snap({
      items: [item("A1"), item("A2")], digests: { "item:A1": "aaaaaaaaaaaa", "item:A2": "bbbbbbbbbbbb" }, lastLooked: { "item:A1": "aaaaaaaaaaaa", "item:A2": "000000000000" },
    }), NOW);
    expect(d.attention.filter((a) => a.kind === "changed").map((a) => a.id)).toEqual(["A2"]);
  });
  it("an item and a ticket with the same id are tracked separately", () => {
    const d = projectDashboard(snap({
      items: [item("P1", "imported-unverified", "point")], tickets: [ticket("P1", "the ticket")],
      digests: { "item:P1": "same", "ticket:P1": "new" }, lastLooked: { "item:P1": "same", "ticket:P1": "old" },
    }), NOW);
    expect(d.attention.filter((a) => a.kind === "changed")).toEqual([{ kind: "changed", id: "P1", text: "the ticket" }]);
  });
  it("no changed items when lastLooked is null", () => {
    const d = projectDashboard(snap({ items: [item("A1")], digests: { "item:A1": "aaaaaaaaaaaa" } }), NOW);
    expect(d.attention).toEqual([]);
  });
  it("affected lists tickets citing a changed AC only once the initiative is confirmed", () => {
    const base = {
      items: [item("AC-1"), item("AC-12")], tickets: [ticket("T1", "Do AC-1 thing"), ticket("T2", "other", "covers AC-12")],
      digests: { "item:AC-1": "n", "item:AC-12": "same", "ticket:T1": "t", "ticket:T2": "t" }, lastLooked: { "item:AC-1": "o", "item:AC-12": "same", "ticket:T1": "t", "ticket:T2": "t" },
    };
    const on = projectDashboard(snap({ ...base, model: confirmedModel(), view: view({ readiness: READY }) }), NOW);
    expect(on.attention.filter((a) => a.kind === "affected").map((a) => a.id)).toEqual(["T1"]);
    const off = projectDashboard(snap(base), NOW);
    expect(off.attention.some((a) => a.kind === "affected")).toBe(false);
  });
  it("affected also covers a changed point item", () => {
    const d = projectDashboard(snap({
      items: [item("P-1", "imported-unverified", "point")], tickets: [ticket("T1", "Handle P-1")],
      digests: { "item:P-1": "n", "ticket:T1": "t" }, lastLooked: { "item:P-1": "o", "ticket:T1": "t" },
      model: confirmedModel(), view: view({ readiness: READY }),
    }), NOW);
    expect(d.attention.filter((a) => a.kind === "affected").map((a) => a.id)).toEqual(["T1"]);
  });
  it("attention lists paused tickets and gates pass through", () => {
    const gates = { criteriaGreen: true };
    const d = projectDashboard(snap({ tickets: [ticket("T1", "Paused one"), ticket("T2")], view: view({ paused: ["T1"], gates }) }), NOW);
    expect(d.attention.filter((a) => a.kind === "paused")).toEqual([{ kind: "paused", id: "T1", text: "Paused one" }]);
    expect(d.gates).toEqual(gates);
  });
  it("time sums estimates and work of open tickets only, calibration from done tickets", () => {
    const d = projectDashboard(snap({
      tickets: [ticket("T1"), ticket("T2"), ticket("T3")], statuses: { T1: "done", T2: "in-progress", T3: "draft" },
      time: {
        estimates: [
          { ticket: "T1", hours: 2, by: "user", at: "2026-01-01", reason: "", accepted: true },
          { ticket: "T2", hours: 3, by: "user", at: "2026-01-01", reason: "", accepted: true },
          { ticket: "T3", hours: 9, by: "agent", at: "2026-01-01", reason: "", accepted: false },
        ],
        work: [{ ticket: "T1", date: "d", hours: 3, note: "" }, { ticket: "T2", date: "d", hours: 1, note: "" }], spans: [],
      },
    }), NOW);
    // T1 is done: it is left out of the open totals but still feeds calibration.
    expect(d.time).toEqual({ estimated: 3, logged: 1, calibration: 1.5 });
  });
  it("dropped tickets and work on unknown tickets do not count as open", () => {
    const d = projectDashboard(snap({
      tickets: [ticket("T1"), ticket("T4")], statuses: { T1: "ready-for-dev", T4: "dropped" },
      time: {
        estimates: [
          { ticket: "T1", hours: 2, by: "user", at: "2026-01-01", reason: "", accepted: true },
          { ticket: "T4", hours: 8, by: "user", at: "2026-01-01", reason: "", accepted: true },
        ],
        work: [{ ticket: "T4", date: "d", hours: 5, note: "" }, { ticket: "T1", date: "d", hours: 1.5, note: "" }, { ticket: "T9", date: "d", hours: 7, note: "" }],
        spans: [],
      },
    }), NOW);
    expect(d.time).toMatchObject({ estimated: 2, logged: 1.5 });
  });
  it("calibration is null with no finished tickets", () => {
    expect(projectDashboard(snap(), NOW).time).toEqual({ estimated: 0, logged: 0, calibration: null });
  });
});

describe("ticketsCiting", () => {
  it("matches whole tokens only", () => {
    const m = ticketsCiting([item("AC-1"), item("AC-12")], [ticket("T1", "x AC-12"), ticket("T2", "t", "see AC-1, and (AC-12)"), ticket("T3", "AC-1.")]);
    expect(m.get("AC-1")?.map((t) => t.id)).toEqual(["T2", "T3"]);
    expect(m.get("AC-12")?.map((t) => t.id)).toEqual(["T1", "T2"]);
  });
  it("omits items nobody cites", () => {
    expect(ticketsCiting([item("AC-9")], [ticket("T1")]).has("AC-9")).toBe(false);
  });
});

describe("projectDashboard over the epics", () => {
  const dash = (over = {}) => emptyDashboard(over);
  /** A model whose initiative Criterion A1 is confirmed on its current text; `edited` leaves the confirmation on an older text. */
  const confirmedA1 = (edited = false) => model({ confirmations: [{ kind: "criterion", id: "A1", digest: digestFor("criterion", "A1", { A1: edited ? "older text" : "text A1" }, model()), at: NOW }] });
  const unrefined = { view: view({ readiness: READY, codeOf: { A4: "C4" }, refinedBy: { A4: [] } }), items: [item("A4", "confirmed")] };

  it("sums progress over the epics", () => {
    const e1 = epicSummary({ id: "E1", dashboard: dash({ progress: { total: 5, confirmed: 2, contradicted: 1, unknowable: 1, unverified: 1 } }) });
    const e2 = epicSummary({ id: "E2", dashboard: dash({ progress: { total: 3, confirmed: 3, contradicted: 0, unknowable: 0, unverified: 0 } }) });
    const d = projectDashboard(initiative({ items: [item("A1"), item("A2")], epics: [e1, e2] }), NOW);
    expect(d.progress).toEqual({ total: 8, confirmed: 5, contradicted: 1, unknowable: 1, unverified: 1 });
  });
  it("sums estimated and logged hours over the epics and averages their calibrations", () => {
    const e1 = epicSummary({ id: "E1", dashboard: dash({ time: { estimated: 4, logged: 1, calibration: 1 } }) });
    const e2 = epicSummary({ id: "E2", dashboard: dash({ time: { estimated: 2, logged: 3, calibration: 2 } }) });
    const e3 = epicSummary({ id: "E3" });
    expect(projectDashboard(initiative({ epics: [e1, e2, e3] }), NOW).time).toEqual({ estimated: 6, logged: 4, calibration: 1.5 });
    expect(projectDashboard(initiative({ epics: [e3] }), NOW).time.calibration).toBeNull();
  });
  it("concatenates epic attention with every label qualified by its epic", () => {
    const e1 = epicSummary({ id: "E1", tickets: [{ id: "T4", code: "E1.T4", title: "Blocked", status: "blocked", serves: [] }], dashboard: dash({ attention: [
      { kind: "blocked", id: "T4", text: "Blocked" }, { kind: "contradicted", id: "P1", label: "E1.C2", text: "c" },
    ] }) });
    const e2 = epicSummary({ id: "E2", dashboard: dash({ attention: [{ kind: "changed", id: "P1", label: "C3", text: "d" }] }) });
    const d = projectDashboard(initiative({ epics: [e1, e2] }), NOW);
    expect(d.attention).toEqual([
      { kind: "blocked", id: "T4", label: "E1.T4", text: "Blocked" },
      { kind: "contradicted", id: "P1", label: "E1.C2", text: "c" },
      { kind: "changed", id: "P1", label: "E2.C3", text: "d" },
    ]);
  });
  it("points at a Criterion with no epic", () => {
    const d = projectDashboard(initiative({ ...unrefined, epics: [] }), NOW);
    expect(d.next).toEqual({ label: "C4 has no epic: propose epic Criteria", target: "criteria", action: "split" });
  });
  it("points into the first epic that is not done", () => {
    const view2 = view({ readiness: READY, refinedBy: { A1: ["E1.C1"] }, gates: { criteriaGreen: true, checkerRun: true } });
    const e1 = epicSummary({ id: "E1" });
    const e2 = epicSummary({ id: "E2", dashboard: dash({ next: { label: "Run the checker on the Criteria", target: "criteria", action: "run-checker" } }) });
    const e3 = epicSummary({ id: "E3", dashboard: dash({ next: { label: "Add your first Criterion", target: "criteria", action: "add-criteria" } }) });
    const d = projectDashboard(initiative({ items: [item("A1", "confirmed")], model: confirmedA1(), view: view2, epics: [e1, e2, e3] }), NOW);
    expect(d.next).toEqual({ label: "E2: Run the checker on the Criteria", target: "epics", action: "run-checker", epic: "E2" });
  });
  it("an epic's unverified items route to that epic, not to a verify run on the initiative", () => {
    const view2 = view({ readiness: READY, refinedBy: { A1: ["E1.C1"] }, gates: { criteriaGreen: true, checkerRun: true } });
    const e1 = epicSummary({ id: "E1" });
    const e2 = epicSummary({ id: "E2", dashboard: dash({
      progress: { total: 3, confirmed: 1, contradicted: 0, unknowable: 0, unverified: 2 },
      next: { label: "Check 2 items against code", target: "tickets", action: "verify-batch" },
    }) });
    const d = projectDashboard(initiative({ items: [item("A1", "confirmed")], model: confirmedA1(), view: view2, epics: [e1, e2] }), NOW);
    expect(d.next).toEqual({ label: "E2: Check 2 items against code", target: "epics", action: "verify-batch", epic: "E2" });
  });
  it("an unconfirmed initiative Criterion is confirmed before the epics are entered", () => {
    const view2 = view({ readiness: READY, codeOf: { A1: "C1" }, refinedBy: { A1: ["E1.C1"] }, gates: { criteriaGreen: true, checkerRun: true } });
    const e1 = epicSummary({ id: "E1", dashboard: dash({ next: { label: "Add your first Criterion", target: "criteria", action: "add-criteria" } }) });
    const d = projectDashboard(initiative({ items: [item("A1", "confirmed")], view: view2, epics: [e1] }), NOW);
    expect(d.next).toEqual({ label: "Confirm C1", target: "criteria", action: "confirm-criterion" });
  });
  it("a stale initiative Criterion is confirmed again before the epics are entered", () => {
    const view2 = view({ readiness: READY, codeOf: { A1: "C1" }, refinedBy: { A1: ["E1.C1"] }, gates: { criteriaGreen: true, checkerRun: true } });
    const e1 = epicSummary({ id: "E1", dashboard: dash({ next: { label: "Add your first Criterion", target: "criteria", action: "add-criteria" } }) });
    const d = projectDashboard(initiative({ items: [item("A1", "confirmed")], model: confirmedA1(true), view: view2, epics: [e1] }), NOW);
    expect(d.next).toEqual({ label: "C1 changed: confirm it again", target: "criteria", action: "confirm-criterion" });
  });
  it("is done when every epic is done", () => {
    const view2 = view({ readiness: READY, refinedBy: { A1: ["E1.C1"] }, gates: { criteriaGreen: true, checkerRun: true } });
    expect(projectDashboard(initiative({ items: [item("A1", "confirmed")], model: confirmedA1(), view: view2, epics: [epicSummary()] }), NOW).next).toBeNull();
  });
  it("the affected attention reads the view's confirmed flag, not the model", () => {
    const base = {
      items: [item("AC-1")], tickets: [ticket("T1", "Do AC-1 thing")],
      digests: { "item:AC-1": "n", "ticket:T1": "t" }, lastLooked: { "item:AC-1": "o", "ticket:T1": "t" },
    };
    const kinds = (s) => projectDashboard(s, NOW).attention.map((a) => a.kind);
    expect(kinds(snap({ ...base, model: model(), view: view({ readiness: READY }) }))).toContain("affected");
    expect(kinds(snap({ ...base, model: confirmedModel(), view: view() }))).not.toContain("affected");
  });
});
