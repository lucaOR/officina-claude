import { describe, expect, it } from "../helpers/expect.mjs";
import { parseInput } from "../../src/actions/check.mjs";
import { criterionId, line, refinesList, stamp, ticketId, ymd } from "../../src/actions/fields.mjs";
import { ActionError } from "../../src/actions/helpers.mjs";

const refused = (fn) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ActionError);
    return (e).message;
  }
  throw new Error("expected a refusal");
};

describe("shared fields", () => {
  it("ticketId and criterionId take letters then a number without a leading zero", () => {
    expect(parseInput(ticketId, "T12")).toBe("T12");
    expect(parseInput(criterionId, "C1")).toBe("C1");
    for (const v of ["C0", "C01", "1", "C", "C1 ", 1]) expect(() => parseInput(ticketId, v)).toThrow(ActionError);
    expect(refused(() => parseInput(ticketId, "x"))).toBe("input: not a ticket id");
    expect(refused(() => parseInput(criterionId, "x"))).toBe("input: not a Criterion id");
  });
  it("ymd takes YYYY-MM-DD", () => {
    expect(parseInput(ymd, "2026-12-04")).toBe("2026-12-04");
    for (const v of ["2026-1-4", "2026-12-04T00:00", 20261204]) expect(() => parseInput(ymd, v)).toThrow(ActionError);
  });
  it("stamp is optional and must parse as a date", () => {
    expect(parseInput(stamp, undefined)).toBeUndefined();
    expect(parseInput(stamp, "2026-12-04T10:00:00Z")).toBe("2026-12-04T10:00:00Z");
    for (const v of ["", "soon", 5]) expect(() => parseInput(stamp, v)).toThrow(ActionError);
  });
  it("line trims, bounds to 1..500 and refuses a line break", () => {
    const c = line("title");
    expect(parseInput(c, "  hi ")).toBe("hi");
    for (const v of ["", "   ", "x".repeat(501), 3]) expect(() => parseInput(c, v)).toThrow(ActionError);
    expect(refused(() => parseInput(c, "a\nb"))).toBe("input: title must be a single line");
  });
  it("refinesList takes 1 to 50 Criterion ids", () => {
    expect(parseInput(refinesList, ["C1"])).toEqual(["C1"]);
    for (const v of [[], ["x"], "C1", Array.from({ length: 51 }, (_, i) => `C${i + 1}`)]) expect(() => parseInput(refinesList, v)).toThrow(ActionError);
  });
});
