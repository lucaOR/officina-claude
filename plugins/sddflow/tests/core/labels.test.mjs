import { describe, expect, it } from "../helpers/expect.mjs";
import { labeller, reqCode, upLabeller } from "../../src/core/labels.mjs";
import { snapshot, criterion } from "../fixtures/model.mjs";

describe("labeller", () => {
  const s = snapshot({ items: [criterion("P1"), criterion("C1")], model: { codes: { P1: "C1", C1: "C2" } } });
  const label = labeller(s);
  it("shows a Criterion's code, never Backlog item, Criterion N or a raw P<n>", () => {
    expect(label("P1")).toBe("C1");
    expect(label("C1")).toBe("C2");
  });
  it("shows a requirement's Q id as R<n> and leaves other ids alone", () => {
    expect(label("Q3")).toBe("R3");
    expect(reqCode("Q3")).toBe("R3");
    for (const id of ["T1", "E3", "unlinked", "M4"]) expect(label(id)).toBe(id);
  });
});

describe("an epic labeller", () => {
  it("qualifies every id", () => {
    const up = { epic: { id: "E1", title: "Import" }, items: [], codes: { C2: "C2" }, states: {} };
    const s = snapshot({ level: "epic", up, items: [criterion("C1")], model: { codes: { C1: "C1" } } });
    const label = labeller(s);
    expect([label("C1"), label("T4"), label("Q1"), label("K2")]).toEqual(["E1.C1", "E1.T4", "E1.R1", "E1.K2"]);
    expect(upLabeller(s)("C2")).toBe("C2");
    expect(labeller(snapshot({ items: [criterion("C1")], model: { codes: { C1: "C1" } } }))("C1")).toBe("C1");
  });
});
