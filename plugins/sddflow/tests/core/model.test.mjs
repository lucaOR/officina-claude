import { describe, expect, it } from "../helpers/expect.mjs";
import { canConfirm, checkIsFresh, criteriaDigest, criterionGate, criterionState, digestFor, gates, holes, isPaused, isStale, textMap } from "../../src/core/model.mjs";
import { linkTicketToCriterion } from "../../src/core/links.mjs";
import { initiativeView } from "../fixtures/model.mjs";

const tk = (id) => ({ id, title: id, type: "task", description: "", verify: "", unknown: "" });
const model = (o = {}) => ({
  codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [], ...o,
});
const check = (id, kind, refs, status = "open") => ({
  id, kind, text: "t", refs, status, closedReason: "",
});
const TXT = { A1: "one", B1: "other", T1: "ticket" };
const conf = (kind, id, digest) => ({ kind, id, digest, at: "2026-11-30" });

describe("gates carry the cause", () => {
  it("deriveView says whether the checker ran on the current Criteria", () => {
    const item = { id: "A1", kind: "criterion", text: "t" };
    expect(initiativeView(model(), [item], []).gates.checkerRun).toBe(false);
    expect(initiativeView(model({ checkRun: { digest: criteriaDigest([{ id: "A1", text: "t" }]), at: "t" } }), [item], []).gates.checkerRun).toBe(true);
  });
});

describe("a check names an item by id only", () => {
  it("a check whose ref equals another item's code does not touch that item", () => {
    // P1 has code C1, stored C1 has code C2: a check on id C1 must hit C1 only, not P1 (whose code is also C1).
    const m = model({
      codes: { P1: "C1", C1: "C2" },
      links: [{ ticket: "T1", criterion: "P1" }, { ticket: "T1", criterion: "C1" }],
      checks: [check("K1", "conflict", ["C1"])],
    });
    expect(criterionState("P1", m, [tk("T1")])).toBe("satisfied");
    expect(criterionState("C1", m, [tk("T1")])).toBe("conflict");
  });
});

describe("criterionState", () => {
  it("a Criterion with no linked ticket is no-ticket, not a hole", () => {
    expect(criterionState("A1", model(), [tk("T1")])).toBe("no-ticket");
  });
  it("an open hole check wins over no-ticket", () => {
    expect(criterionState("A1", model({ checks: [check("K1", "hole", ["A1"])] }), [tk("T1")])).toBe("hole");
  });
  it("a linked ticket makes it satisfied", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("satisfied");
  });
  it("an open conflict check makes it a conflict even when covered", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], checks: [check("K1", "conflict", ["A1"])] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("conflict");
  });
  it("a closed conflict check does not count", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], checks: [check("K1", "conflict", ["A1"], "closed")] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("satisfied");
  });
});

describe("derivation edge cases", () => {
  it("does not match a check by a C<n> code, only by id", () => {
    const m = model({ codes: { A1: "C1" }, links: [{ ticket: "T1", criterion: "A1" }], checks: [check("K1", "conflict", ["C1"])] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("satisfied");
  });
  it("ignores links from unknown tickets", () => {
    const m = model({ links: [{ ticket: "T9", criterion: "A1" }] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("no-ticket");
  });
  it("an open hole check turns a linked Criterion into a hole", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], checks: [check("K1", "hole", ["A1"])] });
    expect(criterionState("A1", m, [tk("T1")])).toBe("hole");
  });
});

describe("canConfirm ticket guards", () => {
  const m = model({
    codes: { A1: "C1", T1: "T1" },
    links: [{ ticket: "T1", criterion: "A1" }],
    confirmations: [conf("criterion", "A1", digestFor("criterion", "A1", TXT, model()))],
  });
  it("refuses a ticket whose Criterion changed since confirmation", () => {
    const r = canConfirm("ticket", "T1", m, { ...TXT, A1: "edited" });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("C1 changed since it was confirmed");
    expect(canConfirm("ticket", "T1", m, TXT)).toEqual({ ok: true });
  });
  it("refuses a ticket that serves no Criterion", () => {
    const r = canConfirm("ticket", "T2", model({ codes: { T2: "T2" } }), TXT);
    expect(r).toEqual({ ok: false, reason: "T2 serves no Criterion" });
  });
});

describe("holes", () => {
  it("lists Criteria without a ticket and tickets without a Criterion", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }] });
    expect(holes(m, ["A1", "A2"], ["T1", "T2"])).toEqual({ criteriaWithoutTicket: ["A2"], ticketsWithoutCriterion: ["T2"] });
  });
  it("a ticket serving Criteria of two areas is no finding and is not refused", () => {
    const m = model({
      links: [{ ticket: "T1", criterion: "A1" }, { ticket: "T1", criterion: "B1" }],
      areas: [{ id: "X", name: "x", criteria: ["A1"] }, { id: "Y", name: "y", criteria: ["B1"] }],
      confirmations: [
        conf("criterion", "A1", digestFor("criterion", "A1", TXT, model())),
        conf("criterion", "B1", digestFor("criterion", "B1", TXT, model())),
      ],
    });
    expect(holes(m, ["A1", "B1"], ["T1"])).toEqual({ criteriaWithoutTicket: [], ticketsWithoutCriterion: [] });
    expect(m.checks).toEqual([]);
    expect(canConfirm("ticket", "T1", m, TXT)).toEqual({ ok: true });
  });
});

describe("canConfirm", () => {
  it("refuses a ticket whose Criterion has an open conflict and names the finding", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], checks: [check("K7", "conflict", ["A1"])] });
    const r = canConfirm("ticket", "T1", m, TXT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("K7");
  });
  it("refuses a Criterion with an open hole check naming it", () => {
    const r = canConfirm("criterion", "A1", model({ checks: [check("K2", "hole", ["A1"])] }), TXT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain("K2");
  });
  const initConf = conf("initiative", "initiative", "");
  it("ignores a closed hole, but an open not-enough check leaves the Criterion unsatisfied", () => {
    const m = model({
      links: [{ ticket: "T1", criterion: "A1" }], confirmations: [initConf],
      checks: [check("K1", "hole", ["A1"], "closed")],
    });
    expect(canConfirm("criterion", "A1", m, TXT)).toEqual({ ok: true });
    const open = { ...m, checks: [...m.checks, check("K2", "not-enough", ["A1"])] };
    expect(canConfirm("criterion", "A1", open, TXT)).toEqual({ ok: false, reason: "A1 is not satisfied yet" });
  });
  it("refuses a Criterion before the initiative is confirmed", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], codes: { A1: "C12" } });
    expect(canConfirm("criterion", "A1", m, TXT)).toEqual({ ok: false, reason: "the initiative is not ready yet, so C12 stays a draft", gate: "not-ready" });
  });
  it("refuses a Criterion once the Brief changed since the initiative was confirmed", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], confirmations: [conf("initiative", "initiative", "old")] });
    expect(canConfirm("criterion", "A1", m, TXT, true, { confirmed: true, ready: false })).toEqual({ ok: false, reason: "the initiative changed since it was confirmed: confirm it again first", gate: "changed" });
  });
  it("accepts a satisfied Criterion when the initiative was confirmed at the Brief hash and the checker is fresh", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }], confirmations: [conf("initiative", "initiative", "h1")] });
    expect(canConfirm("criterion", "A1", m, TXT, true, { confirmed: true, ready: true })).toEqual({ ok: true });
  });
  it("refuses a Criterion that is not satisfied (no ticket)", () => {
    expect(canConfirm("criterion", "A1", model({ confirmations: [initConf] }), TXT).ok).toBe(false);
    const r = canConfirm("criterion", "A1", model({ confirmations: [initConf] }), TXT);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/not satisfied/);
  });
  it("refuses a ticket whose Criterion is not confirmed and green", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }] });
    expect(canConfirm("ticket", "T1", m, TXT).ok).toBe(false);
  });
});

describe("staleness and pause", () => {
  const base = () => {
    const text = { A1: "one", B1: "other", T1: "ticket" };
    return model({
      links: [{ ticket: "T1", criterion: "A1" }],
      confirmations: [conf("criterion", "A1", digestFor("criterion", "A1", text, model({ links: [{ ticket: "T1", criterion: "A1" }] })))],
    });
  };
  it("the digest of a ticket depends on the Criteria it serves", () => {
    const m = model({ links: [{ ticket: "T1", criterion: "A1" }] });
    expect(digestFor("ticket", "T1", { T1: "t", A1: "a" }, m)).not.toBe(digestFor("ticket", "T1", { T1: "t", A1: "b" }, m));
  });
  it("a ticket's text cannot mask an item's text of the same id", () => {
    const item = (text) => [{ id: "P1", kind: "point", text, status: "open", date: "d", source: "s", commit: "c", state: "imported-unverified", evidence: "", ruling: "" }];
    const tickets = [{ ...tk("P1"), title: "same title" }];
    const m = model();
    const a = textMap(item("first"), tickets);
    const b = textMap(item("second"), tickets);
    expect(digestFor("criterion", "P1", a, m)).not.toBe(digestFor("criterion", "P1", b, m));
  });
  it("a changed confirmed Criterion is stale and pauses its ticket", () => {
    const m = base();
    const text = { A1: "one", B1: "other", T1: "ticket" };
    expect(isStale(m.confirmations[0], text, m)).toBe(false);
    expect(isPaused("T1", m, text)).toBe(false);
    const changed = { ...text, A1: "one edited" };
    expect(isStale(m.confirmations[0], changed, m)).toBe(true);
    expect(isPaused("T1", m, changed)).toBe(true);
  });
  it("changing an unrelated Criterion leaves the ticket running", () => {
    const m = base();
    expect(isPaused("T1", m, { A1: "one", B1: "changed", T1: "ticket" })).toBe(false);
  });
  it("a Criterion confirmation that vanished pauses a confirmed ticket", () => {
    const m = base();
    const text = { A1: "one", B1: "other", T1: "ticket" };
    const gone = { ...m, confirmations: [conf("ticket", "T1", digestFor("ticket", "T1", text, m))] };
    expect(isPaused("T1", gone, text)).toBe(true);
  });
});

describe("gates", () => {
  const text = { A1: "one" };
  const linked = model({ links: [{ ticket: "T1", criterion: "A1" }] });
  it("criteriaGreen is false until satisfied, confirmed and not stale", () => {
    expect(gates(linked, ["A1"], text).criteriaGreen).toBe(false);
    expect(gates(model(), [], text).criteriaGreen).toBe(false);
    const confirmed = { ...linked, confirmations: [conf("criterion", "A1", digestFor("criterion", "A1", text, linked))] };
    expect(gates(confirmed, ["A1"], text).criteriaGreen).toBe(true);
    expect(gates(confirmed, ["A1"], { A1: "edited" }).criteriaGreen).toBe(false);
    expect(gates(model({ confirmations: confirmed.confirmations }), ["A1"], text).criteriaGreen).toBe(false);
  });
  it("a checker run is fresh only while the Criteria text is unchanged", () => {
    const items = [{ id: "A1", text: "one", kind: "criterion" }];
    const run = model({ checkRun: { digest: criteriaDigest(items), at: "t" } });
    expect(checkIsFresh(run, items)).toBe(true);
    expect(checkIsFresh(run, [{ ...items[0], text: "edited" }])).toBe(false);
    expect(checkIsFresh(run, [...items, { id: "A2", text: "new", kind: "criterion" }])).toBe(false);
    expect(checkIsFresh(model(), items)).toBe(false);
  });
  it("an empty initiative is never green in the derived view and carries no initiative gate", () => {
    const v = initiativeView(model({ checkRun: { digest: criteriaDigest([]), at: "t" } }), [], []);
    expect(v.gates).toEqual({ criteriaGreen: false, checkerRun: true });
  });
});

describe("criterionGate", () => {
  it("is not-ready when the initiative is not confirmed", () => {
    expect(criterionGate({ confirmed: false, ready: false })).toBe("not-ready");
  });
  it("is changed when confirmed at another Brief hash", () => {
    expect(criterionGate({ confirmed: true, ready: false })).toBe("changed");
  });
  it("is checker-not-run when ready and the checker is not fresh", () => {
    expect(criterionGate({ confirmed: true, ready: true }, false)).toBe("checker-not-run");
  });
  it("is null when ready and the checker is fresh or unspecified", () => {
    expect(criterionGate({ confirmed: true, ready: true }, true)).toBeNull();
    expect(criterionGate({ confirmed: true, ready: true })).toBeNull();
  });
});

describe("canConfirm tags a gate refusal", () => {
  const links = [{ ticket: "T1", criterion: "A1" }];
  it("sets gate with the unchanged reason for each kind", () => {
    expect(canConfirm("criterion", "A1", model({ links, codes: { A1: "C12" } }), TXT)).toEqual({ ok: false, reason: "the initiative is not ready yet, so C12 stays a draft", gate: "not-ready" });
    expect(canConfirm("criterion", "A1", model({ links, confirmations: [conf("initiative", "initiative", "old")] }), TXT, true, { confirmed: true, ready: false }))
      .toEqual({ ok: false, reason: "the initiative changed since it was confirmed: confirm it again first", gate: "changed" });
    expect(canConfirm("criterion", "A1", model({ links, confirmations: [conf("initiative", "initiative", "h1")] }), TXT, false, { confirmed: true, ready: true }))
      .toEqual({ ok: false, reason: "the checker has not run on the current Criteria: run it first", gate: "checker-not-run" });
  });
  it("leaves gate off for an open hole even when the gate also blocks", () => {
    const r = canConfirm("criterion", "A1", model({ checks: [check("K2", "hole", ["A1"])] }), TXT);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty("gate");
  });
  it("leaves gate off for not satisfied yet", () => {
    const r = canConfirm("criterion", "A1", model({ confirmations: [conf("initiative", "initiative", "")] }), TXT);
    expect(r.ok).toBe(false);
    expect(r).not.toHaveProperty("gate");
  });

  it("linkTicketToCriterion never adds a check", () => {
    const m = model();
    linkTicketToCriterion(m, "T1", "C1");
    linkTicketToCriterion(m, "T1", "C1");
    expect(m.links).toEqual([{ ticket: "T1", criterion: "C1" }]);
    expect(m.checks).toEqual([]);
  });
});
