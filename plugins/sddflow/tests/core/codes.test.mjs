import { describe, expect, it } from "../helpers/expect.mjs";
import { assignCodes } from "../../src/core/codes.mjs";

describe("assignCodes", () => {
  it("numbers new ids in input order", () => {
    expect(assignCodes(["a", "b"], {})).toEqual({ a: "C1", b: "C2" });
  });
  it("keeps existing codes and numbers the rest after them", () => {
    expect(assignCodes(["b", "a", "c"], { a: "C1" })).toEqual({ a: "C1", b: "C2", c: "C3" });
  });
  it("never reuses a code, even for an id no longer present", () => {
    const out = assignCodes(["new"], { a: "C1", z: "C9" });
    expect(out.new).toBe("C10");
  });
});
