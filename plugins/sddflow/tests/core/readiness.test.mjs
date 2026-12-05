import { describe, expect, it } from "../helpers/expect.mjs";
import { criteriaDigest, digestFor } from "../../src/core/model.mjs";
import { briefDigest, deriveReadiness, EMPTY_BRIEF, flaggedCriteria, initiativeReady, levels, } from "../../src/core/readiness.mjs";
import { check, criterion, emptyModel, epicCriterion, epicSummary, initiativeView, snapshot, ticket } from "../fixtures/model.mjs";

const brief = (over = {}) => ({ description: "d", references: [{ label: "a", target: "docs/a.md" }, { label: "b", target: "docs/b.md" }], notes: [], ...over });
const finding = (id, status) => ({ id, kind: "gap", text: id, refs: [], status, closedReason: "" });
const conf = (over = {}) => ({ kind: "initiative", id: "initiative", digest: "", at: "2026-12-01", ...over });
const model = (over = {}) => ({ ...emptyModel(), ...over });

describe("briefDigest", () => {
  it("is stable, ignores notes and a trailing newline, and follows description and reference order", () => {
    const b = brief();
    expect(briefDigest(b)).toBe(briefDigest(brief()));
    expect(briefDigest({ ...b, notes: [{ at: "2026-12-01", text: "n" }] })).toBe(briefDigest(b));
    expect(briefDigest({ ...b, description: "e" })).not.toBe(briefDigest(b));
    expect(briefDigest({ ...b, references: [...b.references].reverse() })).not.toBe(briefDigest(b));
    expect(briefDigest(brief({ description: "x\n" }))).toBe(briefDigest(brief({ description: "x" })));
  });
});

describe("initiativeReady", () => {
  it("needs an initiative confirmation at the hash", () => {
    expect(initiativeReady(model(), "h")).toBe(false);
    expect(initiativeReady(model({ confirmations: [conf({ digest: "h" })] }), "h")).toBe(true);
    expect(initiativeReady(model({ confirmations: [conf({ digest: "" })] }), "h")).toBe(false);
  });
});

describe("deriveReadiness", () => {
  const b = brief();
  const h = briefDigest(b);
  it("empty model: not reviewed", () => {
    expect(deriveReadiness(model(), EMPTY_BRIEF, [])).toEqual({ confirmed: false, ready: false, changed: false, reviewed: "never", openFindings: 0, digest: briefDigest(EMPTY_BRIEF), state: "not-reviewed" });
  });
  it("current review with open findings", () => {
    const r = deriveReadiness(model({ briefReview: { digest: h, at: "t" } }), b, [finding("F1", "open"), finding("F2", "open"), finding("F3", "closed")]);
    expect(r).toMatchObject({ reviewed: "current", openFindings: 2, state: "open-findings" });
  });
  it("current review, none open", () => {
    expect(deriveReadiness(model({ briefReview: { digest: h, at: "t" } }), b, []).state).toBe("nothing-open");
  });
  it("a review of another hash is older", () => {
    expect(deriveReadiness(model({ briefReview: { digest: "x", at: "t" } }), b, [])).toMatchObject({ reviewed: "older", state: "not-reviewed" });
  });
  it("confirmed at the current hash is ready whatever is open", () => {
    expect(deriveReadiness(model({ confirmations: [conf({ digest: h })] }), b, [finding("F1", "open")])).toMatchObject({ confirmed: true, ready: true, state: "ready", openFindings: 1 });
  });
  it("a confirmation with an empty digest is changed", () => {
    expect(deriveReadiness(model({ confirmations: [conf()] }), b, [])).toMatchObject({ changed: true, state: "changed" });
  });
});

describe("flaggedCriteria", () => {
  it("flags only a Criterion confirmed against another Brief hash", () => {
    const m = model({ confirmations: [
      { kind: "criterion", id: "A", digest: "d", at: "t", brief: "h" },
      { kind: "criterion", id: "B", digest: "d", at: "t", brief: "old" },
      { kind: "criterion", id: "C", digest: "d", at: "t" },
    ] });
    expect(flaggedCriteria(m, "h")).toEqual(["B"]);
  });
});

describe("deriveView flagged", () => {
  it("counts only Criteria that currently exist", () => {
    const b = brief();
    const m = model({ confirmations: [
      { kind: "criterion", id: "A", digest: "d", at: "t", brief: "old" },
      { kind: "criterion", id: "GONE", digest: "d", at: "t", brief: "old" },
    ] });
    expect(initiativeView(m, [criterion("A")], [], [], b).flagged).toEqual(["A"]);
  });
});

describe("deriveView readiness", () => {
  it("carries the digest of the Brief, or of the empty Brief", () => {
    const b = brief();
    expect(initiativeView(emptyModel(), [criterion("A")], [ticket("T")], [], b).readiness.digest).toBe(briefDigest(b));
    expect(initiativeView(emptyModel(), [], [], [], EMPTY_BRIEF).readiness.digest).toBe(briefDigest(EMPTY_BRIEF));
  });
});

describe("levels", () => {
  const b = brief();
  const h = briefDigest(b);
  const cc = (id, over = {}) => ({ kind: "criterion", id, digest: "x", at: "t", ...over });
  const snap = (over = {}) => snapshot({ brief: b, ...over });
  const readyModel = (over = {}) => ({ confirmations: [conf({ digest: h })], ...over });
  const get = (s, name) => levels(s).find((l) => l.name === name);

  it("always returns the four levels in order", () => {
    expect(levels(snap()).map((l) => l.name)).toEqual(["initiative", "criteria", "epics", "tickets"]);
  });

  it("initiative: one reason per state", () => {
    expect(get(snap(), "initiative")).toEqual({ name: "initiative", done: false, reason: "not reviewed" });
    const reviewed = { briefReview: { digest: h, at: "t" } };
    expect(get(snap({ model: reviewed, findings: [finding("F1", "open"), finding("F2", "open")] }), "initiative")).toMatchObject({ done: false, reason: "2 open" });
    expect(get(snap({ model: reviewed }), "initiative")).toMatchObject({ done: false, reason: "not confirmed" });
    expect(get(snap({ model: { confirmations: [conf({ digest: "" })] } }), "initiative")).toMatchObject({ done: false, reason: "changed" });
    expect(get(snap({ model: readyModel() }), "initiative")).toMatchObject({ done: true });
  });

  it("criteria: none yet, and epics and tickets are never done without Criteria", () => {
    const s = snap({ model: readyModel() });
    expect(get(s, "criteria")).toMatchObject({ done: false, reason: "none yet" });
    expect(get(s, "epics").done).toBe(false);
    expect(get(s, "tickets").done).toBe(false);
  });

  it("criteria: not confirmed comes before flagged", () => {
    const items = [criterion("AC-1"), criterion("AC-2"), criterion("AC-3")];
    const s = snap({ items, model: readyModel({ confirmations: [conf({ digest: h }), cc("AC-3", { brief: "old" })] }) });
    expect(get(s, "criteria").reason).toBe("2 not confirmed");
  });

  it("criteria: 12 flagged when all are confirmed", () => {
    const items = Array.from({ length: 12 }, (_, i) => criterion(`AC-${i + 1}`));
    const s = snap({ items, model: readyModel({ confirmations: [conf({ digest: h }), ...items.map((i) => cc(i.id, { brief: "old", digest: digestFor("criterion", i.id, { [i.id]: i.text }, emptyModel()) }))] }) });
    expect(get(s, "criteria").reason).toBe("12 flagged");
  });

  it("criteria: stale, checker not run, open checks, then done", () => {
    const items = [criterion("AC-1")];
    const good = cc("AC-1", { brief: h, digest: digestFor("criterion", "AC-1", { "AC-1": items[0].text }, emptyModel()) });
    const base = readyModel({ confirmations: [conf({ digest: h }), good] });
    expect(get(snap({ items, model: { ...base, confirmations: [conf({ digest: h }), { ...good, digest: "stale" }] } }), "criteria").reason).toBe("1 stale");
    expect(get(snap({ items, model: base }), "criteria").reason).toBe("checker not run");
    const run = { checkRun: { digest: criteriaDigest(items), at: "t" } };
    expect(get(snap({ items, model: { ...base, ...run, checks: [check("K1", "hole", []), check("K2", "not-enough", [])] } }), "criteria").reason).toBe("2 open checks");
    expect(get(snap({ items, model: { ...base, ...run, checks: [check("K1", "hole", [])] } }), "criteria").reason).toBe("1 open check");
    expect(get(snap({ items, model: { ...base, ...run, checks: [{ ...check("K1", "hole", []), status: "closed" }] } }), "criteria")).toMatchObject({ done: true, reason: "" });
  });

  const refined = (ids) => Object.fromEntries(ids.map((id, i) => [id, [`E${i + 1}.C1`]]));
  const withEpics = (epics, over = {}) =>
    snap({ items: [criterion("AC-1"), criterion("AC-2")], model: readyModel(), refinedBy: refined(["AC-1", "AC-2"]), epics, ...over });

  it("epics: one Criterion with no epic is named by its code", () => {
    const s = snap({ items: [criterion("AC-1"), criterion("AC-4")], model: { ...readyModel(), codes: { "AC-4": "C4" } }, refinedBy: { "AC-1": ["E1.C1"] }, epics: [epicSummary()] });
    expect(get(s, "epics")).toEqual({ name: "epics", done: false, reason: "C4 has no epic" });
  });
  it("epics: several with no epic are counted, before any epic is read", () => {
    const s = snap({ items: [criterion("AC-1"), criterion("AC-2"), criterion("AC-3")], model: readyModel(), epics: [epicSummary({ criteria: [] })] });
    expect(get(s, "epics").reason).toBe("3 have no epic");
  });
  it("epics: the first epic in code order with a reason", () => {
    const ok = [epicCriterion("C1")];
    expect(get(withEpics([epicSummary({ id: "E1", criteria: ok }), epicSummary({ id: "E2", criteria: [] }), epicSummary({ id: "E3", criteria: [] })]), "epics").reason).toBe("E2: no Criteria");
    const three = [epicCriterion("C1", { confirmed: false }), epicCriterion("C2", { confirmed: false }), epicCriterion("C3", { confirmed: false })];
    expect(get(withEpics([epicSummary({ id: "E2", criteria: three })]), "epics").reason).toBe("E2: 3 not confirmed");
    expect(get(withEpics([epicSummary({ id: "E2", criteria: [epicCriterion("C1", { stale: true })] })]), "epics").reason).toBe("E2: 1 stale");
    expect(get(withEpics([epicSummary({ id: "E2", criteria: ok, checkerFresh: false })]), "epics").reason).toBe("E2: checker not run");
    expect(get(withEpics([epicSummary({ id: "E2", criteria: ok, openChecks: 2 })]), "epics").reason).toBe("E2: 2 open checks");
    expect(get(withEpics([epicSummary({ id: "E2", criteria: ok, openChecks: 1 })]), "epics").reason).toBe("E2: 1 open check");
  });
  it("epics: not confirmed comes before stale, stale before the checker, the checker before open checks", () => {
    const both = [epicCriterion("C1", { confirmed: false }), epicCriterion("C2", { stale: true })];
    expect(get(withEpics([epicSummary({ criteria: both, checkerFresh: false, openChecks: 1 })]), "epics").reason).toBe("E1: 1 not confirmed");
    expect(get(withEpics([epicSummary({ criteria: [epicCriterion("C1", { stale: true })], checkerFresh: false, openChecks: 1 })]), "epics").reason).toBe("E1: 1 stale");
    expect(get(withEpics([epicSummary({ criteria: [epicCriterion("C1")], checkerFresh: false, openChecks: 1 })]), "epics").reason).toBe("E1: checker not run");
  });
  it("epics: done when every Criterion has an epic and every epic is clean", () => {
    expect(get(withEpics([epicSummary({ criteria: [epicCriterion("C1")] })]), "epics")).toEqual({ name: "epics", done: true, reason: "" });
  });
  it("epics: Criteria with no epic at all is not a false green", () => {
    expect(get(withEpics([], { refinedBy: {} }), "epics")).toMatchObject({ done: false, reason: "2 have no epic" });
  });

  it("tickets: the first epic not green, with the count of its Criteria that are not", () => {
    const rows = [epicCriterion("C1"), epicCriterion("C2", { state: "no-ticket" }), epicCriterion("C3", { confirmed: false }), epicCriterion("C4", { stale: true })];
    const s = withEpics([epicSummary({ id: "E1" }), epicSummary({ id: "E2", criteria: rows, criteriaGreen: false }), epicSummary({ id: "E3", criteriaGreen: false })]);
    expect(get(s, "tickets")).toEqual({ name: "tickets", done: false, reason: "E2: 3 not green" });
  });
  it("tickets: an epic with no Criteria reads no Criteria", () => {
    expect(get(withEpics([epicSummary({ id: "E1", criteria: [], criteriaGreen: false })]), "tickets")).toEqual({ name: "tickets", done: false, reason: "E1: no Criteria" });
  });
  it("tickets: stale ticket confirmations once every epic is green", () => {
    const s = withEpics([epicSummary({ id: "E1" }), epicSummary({ id: "E2", staleTickets: 1 })]);
    expect(get(s, "tickets")).toMatchObject({ done: false, reason: "E2: 1 stale" });
  });
  it("tickets: done when every epic is green and no ticket confirmation is stale", () => {
    expect(get(withEpics([epicSummary({ criteria: [epicCriterion("C1")] })]), "tickets")).toEqual({ name: "tickets", done: true, reason: "" });
  });
  it("tickets: not done with no epics", () => {
    expect(get(withEpics([]), "tickets")).toEqual({ name: "tickets", done: false, reason: "no epics yet" });
  });
});
