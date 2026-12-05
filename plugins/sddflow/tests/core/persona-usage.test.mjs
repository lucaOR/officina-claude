import { describe, expect, it } from "../helpers/expect.mjs";
import { personaUsage } from "../../src/core/persona-usage.mjs";

const e = (id, text, extra = {}) => ({ id, type: "event", date: "2026-11-30", source: "run:r", supersedes: null, text, ...extra });

describe("personaUsage", () => {
  it("counts opened and used per persona and ignores other entries", () => {
    const log = [
      e("M1", "persona-opened business-analyst"), e("M2", "persona-opened business-analyst"), e("M3", "persona-used business-analyst"),
      e("M4", "persona-opened product-manager"), e("M5", "something else"), { ...e("M6", "persona-opened business-analyst"), type: "note" },
    ];
    expect(personaUsage(log)).toEqual([{ id: "business-analyst", opened: 2, used: 1 }, { id: "product-manager", opened: 1, used: 0 }]);
  });
  it("a used mark that was taken back does not count", () => {
    const log = [e("M1", "persona-opened business-analyst"), e("M2", "persona-used business-analyst"), e("M3", "persona-unused business-analyst", { supersedes: "M2" })];
    expect(personaUsage(log)).toEqual([{ id: "business-analyst", opened: 1, used: 0 }]);
  });
  it("is empty for an empty memlog", () => expect(personaUsage([])).toEqual([]));
});
