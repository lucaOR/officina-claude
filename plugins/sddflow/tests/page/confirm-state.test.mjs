import { describe, expect, it } from "../helpers/expect.mjs";
import { confirmState } from "../../src/page/web/logic/helpers.mjs";
import { briefDigest } from "../../src/core/readiness.mjs";
import { criterion, snapshot, ticket } from "../fixtures/model.mjs";

const BRIEF = { description: "What we build", references: [], notes: [] };
const HASH = briefDigest(BRIEF);
const initiative = { kind: "initiative", id: "initiative", digest: HASH, at: "2026-11-30" };

describe("confirmState mirrors the server on a stale checker marker", () => {
  it("disables Confirm criterion when the checker has not run on the current Criteria", () => {
    const base = snapshot({ brief: BRIEF, items: [criterion("AC-1", "Export works")], model: { confirmations: [initiative] } });
    const stale = { ...base, view: { ...base.view, gates: { ...base.view.gates, checkerRun: false } } };
    const r = confirmState(stale, "criterion", "AC-1");
    expect(r.ok).toBe(false);
    expect(r.reason).toContain("checker has not run");
  });
});

describe("confirmState board flag", () => {
  it("board is true when the board gate blocks", () => {
    const base = snapshot({ brief: BRIEF, items: [criterion("AC-1", "Export works")], model: { confirmations: [initiative] } });
    const stale = { ...base, view: { ...base.view, gates: { ...base.view.gates, checkerRun: false } } };
    expect(confirmState(stale, "criterion", "AC-1").board).toBe(true);
  });
  it("board is false for an open hole", () => {
    const base = snapshot({
      brief: BRIEF, items: [criterion("AC-1", "Export works")],
      model: { confirmations: [initiative], checks: [{ id: "K1", kind: "hole", text: "t", refs: ["AC-1"], status: "open", closedReason: "" }] },
    });
    const stale = { ...base, view: { ...base.view, gates: { ...base.view.gates, checkerRun: false } } };
    const r = confirmState(stale, "criterion", "AC-1");
    expect(r.ok).toBe(false);
    expect(r.board).toBe(false);
  });
});

describe("confirmState and a Brief change", () => {
  const build = (criterionBrief) => {
    const items = [criterion("AC-1", "Export works")];
    const tickets = [ticket("T1")];
    const base = snapshot({
      brief: BRIEF, items, tickets, refinedBy: { "AC-1": ["E1.C1"] },
      model: { links: [{ ticket: "T1", criterion: "AC-1" }], confirmations: [initiative, { kind: "criterion", id: "AC-1", digest: "x", at: "2026-11-30", brief: criterionBrief }] },
    });
    return { ...base, view: { ...base.view, gates: { ...base.view.gates, checkerRun: true } } };
  };
  it("offers Confirm again for a flagged Criterion", () => {
    const s = build("older-hash");
    expect(s.view.flagged).toContain("AC-1");
    expect(confirmState({ ...s, view: { ...s.view, stale: [] } }, "criterion", "AC-1")).toEqual({ ok: true, label: "Confirm again", reason: "", board: false });
  });
  it("shows Confirmed for an unflagged one", () => {
    const s = build(HASH);
    const r = confirmState({ ...s, view: { ...s.view, stale: [] } }, "criterion", "AC-1");
    expect(r.label).toBe("Confirmed");
  });
});
