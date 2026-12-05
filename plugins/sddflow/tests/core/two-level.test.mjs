import { describe, expect, it } from "../helpers/expect.mjs";
import { sha256 } from "../../src/core/sha256.mjs";
import { initiativeKey } from "../../src/core/ids.mjs";
import {
  canConfirm, checkDigest, checkIsFresh, criteriaDigest, criterionGate, criterionState, deriveView, digestFor, gates, initiativeCriterionState,
  isStale, textMap, upStates,
} from "../../src/core/model.mjs";

const model = (o = {}) => ({ codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [], ...o });
const check = (kind, refs) => ({ id: "K1", kind, text: "t", refs, status: "open", closedReason: "" });
const item = (id, text) => ({
  id, kind: "criterion", text, status: "open", date: "d", source: "s", commit: "c", state: "imported-unverified", evidence: "", ruling: "",
});
const tk = (id) => ({ id, title: id, type: "task", description: "", verify: "", unknown: "" });
const conf = (kind, id, digest = "") => ({ kind, id, digest, at: "t" });
const rd = (o = {}) => ({ confirmed: true, ready: true, changed: false, reviewed: "current", openFindings: 0, digest: "h", state: "ready", ...o });
const link = (ticket, criterion) => ({ ticket, criterion });

describe("digests", () => {
  it("a Criterion that refines nothing keeps today's digest", () => {
    expect(digestFor("criterion", "C1", { C1: "a" }, model())).toBe(sha256(JSON.stringify(["a", []])));
  });
  it("an epic Criterion's digest covers the initiative texts it refines", () => {
    const m = model({ refines: [{ criterion: "C1", initiative: "C2" }] });
    const x = { C1: "a", [initiativeKey("C2")]: "x" };
    const y = { C1: "a", [initiativeKey("C2")]: "y" };
    expect(digestFor("criterion", "C1", x, m)).not.toBe(digestFor("criterion", "C1", y, m));
    const at = conf("criterion", "C1", digestFor("criterion", "C1", x, m));
    expect(isStale(at, textMap([item("C1", "a")], [], [{ id: "C2", text: "y" }]), m)).toBe(true);
    expect(isStale(at, textMap([item("C1", "a")], [], [{ id: "C2", text: "x" }]), m)).toBe(false);
  });
});

describe("states", () => {
  it("epic states", () => {
    const t = [tk("T1")];
    expect(criterionState("C1", model(), t)).toBe("no-ticket");
    const linked = model({ links: [link("T1", "C1")] });
    expect(criterionState("C1", linked, t)).toBe("satisfied");
    expect(criterionState("C1", { ...linked, checks: [check("not-enough", ["C1"])] }, t)).toBe("not-enough");
    expect(criterionState("C1", { ...linked, checks: [check("not-enough", ["C1"]), check("hole", ["C1"])] }, t)).toBe("hole");
  });
  it("initiative states", () => {
    expect(initiativeCriterionState("C1", model(), 0)).toBe("no-epic");
    expect(initiativeCriterionState("C1", model({ checks: [check("conflict", ["C1"])] }), 2)).toBe("conflict");
    expect(initiativeCriterionState("C1", model({ checks: [check("not-enough", ["C1"])] }), 1)).toBe("not-enough");
    expect(initiativeCriterionState("C1", model(), 1)).toBe("satisfied");
  });
});

describe("check marker", () => {
  const own = [{ id: "C1", text: "a" }];
  it("checkDigest equals criteriaDigest without related, and moves with related text", () => {
    expect(checkDigest(own, [])).toBe(criteriaDigest(own));
    expect(checkDigest(own, [{ id: "initiative:C2", text: "x" }])).not.toBe(checkDigest(own, []));
    expect(checkDigest(own, [{ id: "initiative:C2", text: "x" }])).not.toBe(checkDigest(own, [{ id: "initiative:C2", text: "y" }]));
  });
  it("checkIsFresh goes false when a related text changes", () => {
    const items = [{ id: "C1", text: "a", kind: "criterion" }];
    const m = model({ checkRun: { digest: checkDigest(own, [{ id: "initiative:C2", text: "x" }]), at: "t" } });
    expect(checkIsFresh(m, items, [{ id: "initiative:C2", text: "x" }])).toBe(true);
    expect(checkIsFresh(m, items, [{ id: "initiative:C2", text: "y" }])).toBe(false);
  });
});

describe("criterionGate", () => {
  it("criterionGate reads readiness", () => {
    expect(criterionGate({ confirmed: false, ready: false })).toBe("not-ready");
    expect(criterionGate({ confirmed: true, ready: false })).toBe("changed");
    expect(criterionGate({ confirmed: true, ready: true }, false)).toBe("checker-not-run");
    expect(criterionGate({ confirmed: true, ready: true }, true)).toBeNull();
  });
});

describe("canConfirm across levels", () => {
  const label = (id) => `E1.${id}`;
  const up = (states) => ({ states, codes: { C2: "C2" } });
  const epic = (refines) => model({ links: [link("T1", "C1")], refines });
  const run = (m, opts) => canConfirm("criterion", "C1", m, {}, true, rd(), opts);
  it("refuses an epic Criterion that refines nothing", () => {
    expect(run(epic([]), { up: up({}), label })).toEqual({ ok: false, reason: "E1.C1 refines no initiative Criterion" });
  });
  it("refuses while a refined initiative Criterion is unconfirmed or stale, accepts when confirmed", () => {
    const m = epic([{ criterion: "C1", initiative: "C2" }]);
    expect(run(m, { up: up({ C2: "unconfirmed" }), label })).toEqual({ ok: false, reason: "C2 is not confirmed yet" });
    expect(run(m, { up: up({}), label })).toEqual({ ok: false, reason: "C2 is not confirmed yet" });
    expect(run(m, { up: up({ C2: "stale" }), label })).toEqual({ ok: false, reason: "C2 changed since it was confirmed" });
    expect(run(m, { up: up({ C2: "confirmed" }), label })).toEqual({ ok: true });
  });
  it("refuses an initiative Criterion no epic Criterion refines", () => {
    expect(run(model(), { refiners: 0 })).toEqual({ ok: false, reason: "C1 has no epic Criterion yet" });
    expect(run(model(), { refiners: 1 })).toEqual({ ok: true });
  });
  it("names the item through the label in every refusal", () => {
    const m = model({ links: [link("T1", "C1")], checks: [check("hole", ["C1"])] });
    expect(run(m, { label })).toMatchObject({ reason: expect.stringMatching(/^E1\.C1 has an open hole/) });
    expect(run(model(), { label })).toEqual({ ok: false, reason: "E1.C1 is not satisfied yet" });
    expect(run(m, { label })).toMatchObject({ reason: expect.stringMatching(/^E1\.C1 has an open hole \(E1\.K1\):/) });
    expect(canConfirm("ticket", "T1", model(), {}, undefined, undefined, { label: (id) => `E1.${id}` })).toEqual({ ok: false, reason: "E1.T1 serves no Criterion" });
  });
});

describe("upStates", () => {
  it("reports unconfirmed, confirmed and stale", () => {
    const items = [item("C1", "a"), item("C2", "b"), item("C3", "c")];
    const m = model({ confirmations: [
      conf("criterion", "C2", digestFor("criterion", "C2", { C2: "b" }, model())),
      conf("criterion", "C3", digestFor("criterion", "C3", { C3: "old" }, model())),
    ] });
    expect(upStates(m, items)).toEqual({ C1: "unconfirmed", C2: "confirmed", C3: "stale" });
  });
});

describe("deriveView", () => {
  const upstream = (text) => ({ epic: { id: "E1", title: "e" }, items: [item("C2", text)], codes: { C2: "C2" }, states: { C2: "confirmed" } });
  const epicModel = () => {
    const m = model({ codes: { C1: "C1" }, links: [link("T1", "C1")], refines: [{ criterion: "C1", initiative: "C2" }] });
    const d = digestFor("criterion", "C1", { C1: "a", [initiativeKey("C2")]: "x" }, m);
    return { ...m, confirmations: [conf("criterion", "C1", d)] };
  };
  it("at the epic level", () => {
    const m = epicModel();
    const draft = deriveView(m, [item("C1", "a")], [tk("T1")], { level: "epic", readiness: rd({ confirmed: false }), up: upstream("x"), related: [] });
    expect(draft.states).toEqual({ C1: "draft" });
    const v = deriveView(m, [item("C1", "a")], [tk("T1")], { level: "epic", readiness: rd(), up: upstream("y"), related: [] });
    expect(v.stale).toContain("C1");
    expect(v.paused).toContain("T1");
    expect(v.codeOf.C1).toBe("E1.C1");
    expect(v.refinedBy).toEqual({});
  });
  it("at the initiative level", () => {
    const refinedBy = { C1: ["E1.C1"] };
    const v = deriveView(model(), [item("C1", "a"), item("C2", "b")], [], { level: "initiative", readiness: rd(), refinedBy, related: [] });
    expect(v.states.C1).not.toBe("no-epic");
    expect(v.states.C2).toBe("no-epic");
    expect(v.gates.criteriaGreen).toBe(false);
    expect(v.refinedBy).toEqual(refinedBy);
  });
  it("gates: refinedBy given means initiative level, omitted means epic level", () => {
    const m = model({ links: [link("T1", "C1")], confirmations: [conf("criterion", "C1", digestFor("criterion", "C1", { C1: "a" }, model()))] });
    expect(gates(m, ["C1"], { C1: "a" }, [tk("T1")]).criteriaGreen).toBe(true);
    expect(gates(m, ["C1"], { C1: "a" }, [tk("T1")], {}).criteriaGreen).toBe(false);
    expect(gates(m, ["C1"], { C1: "a" }, [tk("T1")], { C1: ["E1.C1"] }).criteriaGreen).toBe(true);
  });
});
