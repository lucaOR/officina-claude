import { describe, expect, it } from "../helpers/expect.mjs";
import { deliveryLayout, } from "../../src/core/delivery-layout.mjs";

const groups = [
  { id: "E1", title: "One", criteria: [{ id: "C1", code: "E1.C1" }, { id: "C2", code: "E1.C2" }], tickets: [{ id: "T1", serves: ["C1"] }] },
  { id: "E2", title: "Two", criteria: [{ id: "C1", code: "E2.C1" }], tickets: [] },
];

describe("deliveryLayout", () => {
  it("one column per group, Criteria above, tickets below", () => {
    const { nodes, edges } = deliveryLayout(groups);
    const groupNodes = nodes.filter((n) => n.kind === "epic");
    expect(groupNodes).toHaveLength(2);
    expect(groupNodes[0].y).toBe(groupNodes[1].y);
    const e1 = nodes.find((n) => n.id === "E1");
    const c1 = nodes.find((n) => n.id === "E1/C1");
    const t1 = nodes.find((n) => n.id === "E1/T1");
    expect(c1.y).toBeLessThan(e1.y);
    expect(e1.y).toBeLessThan(t1.y);
    expect(c1.x).toBe(e1.x);
    expect(t1.x).toBe(e1.x);
    expect(nodes.find((n) => n.id === "E2").x).toBeGreaterThan(e1.x);
    expect(edges).toEqual([{ from: "E1/C1", to: "E1/T1" }]);
  });

  it("draws no nodes for no groups", () => {
    expect(deliveryLayout([]).nodes).toEqual([]);
  });
});
