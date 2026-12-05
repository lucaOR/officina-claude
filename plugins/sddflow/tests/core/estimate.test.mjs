import { describe, expect, it } from "../helpers/expect.mjs";
import { calibration, currentEstimate, elapsedHours, loggedHours, overrun } from "../../src/core/estimate.mjs";

const rev = (o) => ({
  ticket: "T1", hours: 2, by: "user", at: "2026-11-30T10:00:00Z", reason: "", accepted: true, ...o,
});
const tk = (id, type) => ({
  id, title: id, type, description: "", verify: "", unknown: "",
});
const w = (ticket, hours) => ({ ticket, date: "2026-11-30", hours, note: "" });

describe("estimate core", () => {
  it("an unaccepted agent proposal is not the current estimate", () => {
    expect(currentEstimate([rev({ by: "agent", accepted: false })], "T1")).toBeNull();
  });

  it("latest accepted revision wins", () => {
    const revs = [
      rev({ hours: 2, at: "2026-11-01T00:00:00Z" }),
      rev({ hours: 5, at: "2026-11-03T00:00:00Z" }),
      rev({ hours: 9, at: "2026-11-05T00:00:00Z", accepted: false, by: "agent" }),
    ];
    expect(currentEstimate(revs, "T1")).toBe(5);
  });

  it("loggedHours sums entries for the ticket only", () => {
    expect(loggedHours([w("T1", 1.5), w("T2", 4), w("T1", 2)], "T1")).toBe(3.5);
  });

  it("overrun is false when no estimate exists", () => {
    expect(overrun(null, 10)).toBe(false);
    expect(overrun(2, 3)).toBe(true);
    expect(overrun(2, 2)).toBe(false);
  });

  it("elapsedHours is null without a closed span and sums closed ones", () => {
    const open = { ticket: "T1", started: "2026-11-30T10:00:00Z", ended: "" };
    expect(elapsedHours([open], "T1")).toBeNull();
    const closed = { ticket: "T1", started: "2026-11-30T10:00:00Z", ended: "2026-11-30T13:30:00Z" };
    expect(elapsedHours([open, closed], "T1")).toBe(3.5);
  });

  it("calibration of a 2h estimate with 3h logged is 1.5 for its type", () => {
    const c = calibration([tk("T1", "feature")], [rev({})], [w("T1", 3)], { T1: "done" });
    expect(c.byType).toEqual({ feature: 1.5 });
  });

  it("calibration excludes tickets without an accepted estimate", () => {
    const c = calibration(
      [tk("T1", "feature"), tk("T2", "feature")],
      [rev({ ticket: "T1", by: "agent", accepted: false })],
      [w("T1", 3), w("T2", 3)],
      { T1: "done", T2: "done" },
    );
    expect(c.byType).toEqual({});
  });

  it("calibration ignores unfinished tickets and zero logged hours, and averages the ratio per group", () => {
    const c = calibration(
      [tk("T1", "bug"), tk("T2", "bug"), tk("T3", "bug"), tk("T4", "bug")],
      [rev({ ticket: "T1", hours: 2 }), rev({ ticket: "T2", hours: 2 }), rev({ ticket: "T3", hours: 2 }), rev({ ticket: "T4", hours: 2 })],
      [w("T1", 2), w("T2", 4), w("T3", 9)],
      { T1: "done", T2: "done", T3: "in-progress", T4: "done" },
    );
    expect(c.byType).toEqual({ bug: 1.5 });
  });
});
