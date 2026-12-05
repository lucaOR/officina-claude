import { describe, expect, it } from "../../../helpers/expect.mjs";
import { afterEdgeClick, afterNodeClick, dimmedBy, emptyGraph, toggled } from "../../../../src/page/web/logic/graph-state.mjs";
import { viewToStore } from "../../../../src/page/web/logic/navigation.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";

describe("graph state", () => {
  it("toggled adds, then removes, and leaves its input alone", () => {
    const a = new Set(["C1"]);
    expect([...toggled(a, "C2")]).toEqual(["C1", "C2"]);
    expect([...toggled(a, "C1")]).toEqual([]);
    expect([...a]).toEqual(["C1"]);
  });

  it("a click on a node hides its leaves and selects it; the second click shows them again", () => {
    const one = afterNodeClick(emptyGraph(), "C1");
    expect([...one.hidden]).toEqual(["C1"]);
    expect(one.selected).toBe("C1");
    expect(afterNodeClick(one, "C1").hidden.size).toBe(0);
  });

  it("a click on a line focuses it, and the same line again drops the focus", () => {
    const one = afterEdgeClick(emptyGraph(), "C1>E1.C1");
    expect(one.focus).toBe("C1>E1.C1");
    expect(afterEdgeClick(one, "C1>E1.C1").focus).toBeNull();
    expect(afterEdgeClick(one, "C2>E2.C1").focus).toBe("C2>E2.C1");
  });

  it("dimmedBy dims only when a search is active and the label lacks it", () => {
    expect(dimmedBy("", "C1")).toBe(false);
    expect(dimmedBy("  ", "C1")).toBe(false);
    expect(dimmedBy("e1", "E1.C1")).toBe(false);
    expect(dimmedBy("e1", "C1")).toBe(true);
  });
});

describe("viewToStore", () => {
  const tabs = ["graph", "initiative", "delivery"];
  it("remembers a tab of an initiative", () => {
    expect(viewToStore(parseRoute("#/demo/delivery"), tabs)).toBe("delivery");
  });

  it("remembers nothing for a bare slug, an epic page, a Criterion page or no initiative", () => {
    for (const h of ["#/demo", "#/demo/epics/E1", "#/demo/criteria/C1", "#/", "#/demo/lanes"]) expect(viewToStore(parseRoute(h), tabs), h).toBeNull();
  });
});
