import { describe, expect, it } from "../helpers/expect.mjs";
import { CONTROLS_RECT, initiativeTitle, LEGEND_RECTS, overviewLayout, TOOLBAR_CLEAR, TRAY, wedgeLabel, wedgePath } from "../../src/core/overview-layout.mjs";

const crit = (code, area) => ({ code, area });
const input = {
  criteria: [crit("C1", "A1"), crit("C2", "A1"), crit("C3", "A2"), crit("C4", "A3")],
  tickets: [
    { id: "T1", criteria: ["C1"] },
    { id: "T2", criteria: ["C1", "C3"] },
    { id: "T3", criteria: [] },
  ],
};

const apart = (nodes) => {
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++)
      expect(Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y), `${nodes[i].id} vs ${nodes[j].id}`).toBeGreaterThanOrEqual(nodes[i].r + nodes[j].r);
};

describe("overviewLayout", () => {
  it("places every node inside the 900 by 600 box, the initiative at the centre", () => {
    const { nodes } = overviewLayout(input);
    for (const n of nodes) {
      expect(n.x - n.r).toBeGreaterThanOrEqual(0);
      expect(n.x + n.r).toBeLessThanOrEqual(900);
      expect(n.y - n.r).toBeGreaterThanOrEqual(0);
      expect(n.y + n.r).toBeLessThanOrEqual(600);
    }
    const i = nodes.find((n) => n.kind === "initiative");
    expect([i.x, i.y]).toEqual([450, 300]);
    expect(nodes.map((n) => n.id).sort()).toEqual(["C1", "C2", "C3", "C4", "T1", "T2", "T3", "initiative"]);
  });

  it("puts two Criteria of one area in the same wedge", () => {
    const { nodes, wedges } = overviewLayout(input);
    const angle = (id) => {
      const n = nodes.find((x) => x.id === id);
      return Math.atan2(n.y - 300, n.x - 450);
    };
    const w = wedges.find((x) => x.area === "A1");
    for (const id of ["C1", "C2"]) {
      expect(angle(id)).toBeGreaterThanOrEqual(w.from - 1e-9);
      expect(angle(id)).toBeLessThanOrEqual(w.to + 1e-9);
    }
    expect(wedges.map((x) => x.area)).toEqual(["A1", "A2", "A3"]);
  });

  it("places a ticket serving two areas and gives it two edges", () => {
    const { nodes, edges } = overviewLayout(input);
    expect(nodes.some((n) => n.id === "T2")).toBe(true);
    expect(edges.filter((e) => e.to === "T2")).toEqual([{ from: "C1", to: "T2" }, { from: "C3", to: "T2" }]);
  });

  it("puts an unassigned ticket in the top-right tray, joined to the initiative", () => {
    const { nodes, edges, tray } = overviewLayout(input);
    const t = nodes.find((n) => n.id === "T3");
    expect(t.x).toBeGreaterThan(700);
    expect(t.y).toBeLessThan(150);
    expect(edges).toContainEqual({ from: "initiative", to: "T3", tray: true });
    expect(edges.filter((e) => e.to !== "T3").every((e) => !("tray" in e))).toBe(true);
    expect(tray).toEqual({ x: 884, y: TRAY.labelY, count: 1 });
  });

  it("the tray label's top edge is below the toolbar band, and no tray ticket reaches up into the label", () => {
    const { nodes, tray } = overviewLayout(input);
    expect(tray.y - 11).toBeGreaterThanOrEqual(TOOLBAR_CLEAR);
    const t = nodes.find((n) => n.id === "T3");
    expect(t.y - t.r).toBeGreaterThan(tray.y + 6);
  });

  it("no tray without unassigned tickets", () => {
    expect(overviewLayout({ ...input, tickets: input.tickets.slice(0, 2) }).tray).toBeNull();
  });

  it("60 tickets with no Criterion fill straight columns from the right edge", () => {
    const tickets = Array.from({ length: 60 }, (_, i) => ({ id: `U${i + 1}`, criteria: [] }));
    const { nodes } = overviewLayout({ criteria: [], tickets });
    const ts = nodes.filter((n) => n.kind === "ticket");
    expect(ts).toHaveLength(60);
    for (const n of ts) {
      expect(n.x).toBeGreaterThanOrEqual(650);
      expect(n.y).toBeGreaterThanOrEqual(TRAY.top);
      expect(n.y).toBeLessThanOrEqual(TRAY.bottom);
    }
    expect(new Set(ts.map((n) => n.x)).size).toBe(6);
    for (const n of nodes)
      for (const k of [CONTROLS_RECT, ...LEGEND_RECTS]) {
        const d = Math.hypot(Math.max(k.x0 - n.x, 0, n.x - k.x1), Math.max(k.y0 - n.y, 0, n.y - k.y1));
        expect(d).toBeGreaterThanOrEqual(n.r);
      }
    apart(nodes);
  });

  it("tray tickets keep at least 4px between their rings, and none touches a Criterion or the initiative", () => {
    // A ticket is drawn with a 2px ring centred on its edge, so it reaches r + 1.
    const reach = (n) => n.r + 1;
    const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) - reach(a) - reach(b);
    const tickets = Array.from({ length: 60 }, (_, i) => ({ id: `U${i + 1}`, criteria: [] }));
    const { nodes } = overviewLayout({ criteria: [crit("C1", "A1"), crit("C2", "A2")], tickets });
    const ts = nodes.filter((n) => n.kind === "ticket");
    expect(ts).toHaveLength(60);
    for (let i = 0; i < ts.length; i++)
      for (let j = i + 1; j < ts.length; j++) expect(gap(ts[i], ts[j]), `${ts[i].id} vs ${ts[j].id}`).toBeGreaterThanOrEqual(4);
    for (const t of ts) for (const o of nodes.filter((n) => n.kind !== "ticket")) expect(gap(t, o), `${t.id} vs ${o.id}`).toBeGreaterThanOrEqual(4);
    for (const t of ts) expect(t.y + t.r).toBeLessThanOrEqual(CONTROLS_RECT.y0);
  });

  it("places an epic Criterion on the outer ring, joined to each Criterion it refines, and one that refines none in the tray", () => {
    const { nodes, edges, tray } = overviewLayout({
      criteria: [crit("C1", ""), crit("C2", "")],
      epicCriteria: [{ id: "E1.C1", criteria: ["C1"] }, { id: "E1.C2", criteria: ["C1", "C2"] }, { id: "E2.C1", criteria: ["C9"] }],
    });
    const kinds = Object.fromEntries(nodes.map((n) => [n.id, n.kind]));
    expect(kinds).toMatchObject({ "E1.C1": "epic-criterion", "E1.C2": "epic-criterion", "E2.C1": "epic-criterion", C1: "criterion" });
    expect(edges.filter((e) => e.to === "E1.C2")).toEqual([{ from: "C1", to: "E1.C2" }, { from: "C2", to: "E1.C2" }]);
    expect(edges).toContainEqual({ from: "initiative", to: "E2.C1", tray: true });
    expect(tray).toMatchObject({ count: 1 });
    const outer = nodes.find((n) => n.id === "E1.C1");
    expect(Math.hypot(outer.x - 450, outer.y - 300)).toBeGreaterThan(150);
    apart(nodes);
  });

  it("tickets are optional", () => {
    expect(overviewLayout({ criteria: [crit("C1", "")] }).nodes.map((n) => n.id)).toEqual(["initiative", "C1"]);
  });

  it("with zero Criteria returns only the initiative node (and corner tickets)", () => {
    const r = overviewLayout({ criteria: [], tickets: [] });
    expect(r.nodes.map((n) => n.kind)).toEqual(["initiative"]);
    expect(r.edges).toEqual([]);
    expect(r.wedges).toEqual([]);
  });

  const inside = (nodes) => {
    for (const n of nodes) {
      expect(n.x - n.r).toBeGreaterThanOrEqual(0);
      expect(n.x + n.r).toBeLessThanOrEqual(900);
      expect(n.y - n.r).toBeGreaterThanOrEqual(0);
      expect(n.y + n.r).toBeLessThanOrEqual(600);
    }
  };
  const clearOfLegend = (nodes) => {
    for (const n of nodes)
      for (const k of LEGEND_RECTS) {
        const dx = Math.max(k.x0 - n.x, 0, n.x - k.x1);
        const dy = Math.max(k.y0 - n.y, 0, n.y - k.y1);
        expect(Math.hypot(dx, dy)).toBeGreaterThanOrEqual(n.r);
      }
  };

  it("83 tickets over a few Criteria stay in the box and never overlap", () => {
    const tickets = Array.from({ length: 83 }, (_, i) => ({ id: `T${i + 1}`, criteria: [["C1"], ["C2"], ["C1", "C3"]][i % 3] }));
    const { nodes } = overviewLayout({ criteria: [crit("C1", "A1"), crit("C2", "A1"), crit("C3", "A2")], tickets });
    expect(nodes).toHaveLength(87);
    inside(nodes);
    apart(nodes);
    clearOfLegend(nodes);
  });

  it("14 or more unassigned tickets overlap neither the ring nodes nor the legend", () => {
    const tickets = [
      ...Array.from({ length: 30 }, (_, i) => ({ id: `T${i + 1}`, criteria: ["C1"] })),
      ...Array.from({ length: 83 }, (_, i) => ({ id: `U${i + 1}`, criteria: [] })),
    ];
    const { nodes } = overviewLayout({ criteria: [crit("C1", "A1"), crit("C2", "A2")], tickets });
    inside(nodes);
    apart(nodes);
    clearOfLegend(nodes);
  });

  for (const count of [30, 83]) {
    it(`${count} Criteria stay in the box, apart, with every wedge angle kept`, () => {
      const criteria = Array.from({ length: count }, (_, i) => crit(`C${i + 1}`, `A${(i % 5) + 1}`));
      const tickets = Array.from({ length: 20 }, (_, i) => ({ id: `T${i + 1}`, criteria: [`C${(i % count) + 1}`] }));
      const { nodes, wedges } = overviewLayout({ criteria, tickets });
      expect(nodes.filter((n) => n.kind === "criterion")).toHaveLength(count);
      inside(nodes);
      apart(nodes);
      clearOfLegend(nodes);
      // 30 keeps its code inside the ring (15, above the dot threshold of 14) once neighbouring rings leave paper between them.
      // 83 is the documented deviation: no labelled radius holds on two rings, so it drops to 4 at the least.
      for (const n of nodes.filter((x) => x.kind === "criterion")) expect(n.r).toBeGreaterThanOrEqual(count === 30 ? 15 : 4);
      for (const n of nodes.filter((x) => x.kind === "criterion")) {
        const a = Math.atan2(n.y - 300, n.x - 450);
        const area = criteria.find((c) => c.code === n.id).area;
        const w = wedges.find((x) => x.area === area);
        expect(a).toBeGreaterThanOrEqual(w.from - 1e-9);
        expect(a).toBeLessThanOrEqual(w.to + 1e-9);
      }
    });
  }

  // Criteria spread over `areas` areas in blocks, the way a real model groups them.
  const blocks = (count, areas) =>
    Array.from({ length: count }, (_, i) => crit(`C${i + 1}`, `A${Math.floor((i * areas) / count) + 1}`));
  const wrapDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

  for (const [count, areas] of [[5, 3], [12, 3], [21, 4], [30, 5]]) {
    it(`${count} Criteria in ${areas} areas: no wedge border passes through a Criterion`, () => {
      const { nodes, wedges } = overviewLayout({ criteria: blocks(count, areas), tickets: [] });
      for (const w of wedges)
        for (const border of [w.from, w.to])
          for (const n of nodes.filter((x) => x.kind === "criterion")) {
            const R = Math.hypot(n.x - 450, n.y - 300);
            const d = wrapDiff(Math.atan2(n.y - 300, n.x - 450), border);
            const dist = d >= Math.PI / 2 ? R : R * Math.sin(d);
            expect(dist, `${n.id} vs border of ${w.area}`).toBeGreaterThan(n.r + 1);
          }
    });
  }

  it("21 Criteria in 4 areas keep the nodes at least 19 across", () => {
    const { nodes } = overviewLayout({ criteria: blocks(21, 4), tickets: [] });
    for (const n of nodes.filter((x) => x.kind === "criterion")) expect(n.r).toBeGreaterThanOrEqual(19);
  });

  // A Criterion ring is drawn with a 2.5 stroke centred on r, so two rings only read as apart with a few units of paper between their outer edges.
  for (const [count, areas] of [[16, 1], [13, 3], [16, 3], [20, 2], [21, 4], [30, 5], [83, 5]]) {
    it(`${count} Criteria in ${areas} areas: neighbouring rings keep 3 units of paper between them`, () => {
      const cs = overviewLayout({ criteria: blocks(count, areas), tickets: [] }).nodes.filter((x) => x.kind === "criterion");
      for (let i = 0; i < cs.length; i++)
        for (let j = i + 1; j < cs.length; j++)
          expect(Math.hypot(cs[i].x - cs[j].x, cs[i].y - cs[j].y), `${cs[i].id} vs ${cs[j].id}`).toBeGreaterThanOrEqual(cs[i].r + cs[j].r + 2.5 + 3);
    });
  }

  it("reports the guide rings it used", () => {
    expect(overviewLayout({ criteria: blocks(4, 2), tickets: [] }).rings).toEqual([125]);
    expect(overviewLayout({ criteria: blocks(21, 4), tickets: [] }).rings).toEqual([105, 138]);
  });

  describe("initiative title", () => {
    const LONG = "Third parties terminals number reconciliation for the yearly audit";
    const boxes = (lines) => lines.map((l) => ({ x0: l.x - l.w / 2, x1: l.x + l.w / 2, y0: l.y - 11, y1: l.y + 3 }));

    it("a short title stays whole on one line under the initiative", () => {
      const layout = overviewLayout({ criteria: blocks(4, 2), tickets: [] });
      const lines = initiativeTitle("Hotel import", layout);
      expect(lines.map((l) => l.text)).toEqual(["Hotel import"]);
      expect(lines[0].y - 11).toBeGreaterThan(300 + 38);
    });

    it("a long title wraps at spaces and ends with an ellipsis where it is cut", () => {
      const layout = overviewLayout({ criteria: blocks(21, 4), tickets: [] });
      const lines = initiativeTitle(LONG, layout);
      expect(lines.length).toBeGreaterThanOrEqual(2);
      expect(lines.at(-1).text.endsWith("…")).toBe(true);
      const shown = lines.map((l) => l.text.replace(/…$/, "")).join(" ");
      expect(LONG.startsWith(shown)).toBe(true);
      // Only the last line may break inside a word.
      for (const l of lines.slice(0, -1)) for (const word of l.text.split(" ")) expect(LONG.split(" ")).toContain(word);
    });

    for (const count of [0, 5, 16, 21, 30, 83])
      it(`with ${count} Criteria no title line touches a Criterion or the initiative`, () => {
        const layout = overviewLayout({ criteria: blocks(count, 4), tickets: [] });
        const lines = initiativeTitle(LONG, layout);
        expect(lines.length).toBeGreaterThanOrEqual(1);
        for (const b of boxes(lines))
          for (const n of layout.nodes.filter((x) => x.kind !== "ticket")) {
            const d = Math.hypot(Math.max(b.x0 - n.x, 0, n.x - b.x1), Math.max(b.y0 - n.y, 0, n.y - b.y1));
            expect(d, `${n.id}`).toBeGreaterThan(n.r + 1);
          }
      });
  });

  describe("area wedges", () => {
    const P = Math.PI;
    it("a long area name that fits nowhere on one line wraps to two lines clear of the legend", () => {
      // The bottom-left wedge of a 21 Criteria model in 4 areas, as the user saw it.
      const l = wedgeLabel({ area: "Existing extensions backfill", from: (111 * P) / 180, to: P });
      expect(l.lines).toEqual(["AREA · EXISTING", "EXTENSIONS BACKFILL"]);
      const pad = 4;
      for (const k of LEGEND_RECTS) expect(l.x1 + pad < k.x0 || l.x0 - pad > k.x1 || l.y1 + pad < k.y0 || l.y0 - pad > k.y1).toBe(true);
      expect(l.x0).toBeGreaterThanOrEqual(0);
    });
    it("a wrapped label above the centre grows upward, so its last line sits where one line would", () => {
      const l = wedgeLabel({ area: "Existing extensions backfill", from: -P, to: -0.8 * P });
      expect(l.lines).toHaveLength(2);
      expect(l.y1).toBeCloseTo(300 + 285 * Math.sin(l.angle) + 3);
    });
    it("a wedge is a circular sector: two radii and an arc, large-arc only above a half turn", () => {
      expect(wedgePath({ area: "a", from: -P, to: -P / 2 })).toMatch(/^M450 300 L[-\d. e]+ A270 270 0 0 1 [-\d. e]+ Z$/);
      expect(wedgePath({ area: "a", from: -P, to: 0 })).toMatch(/A270 270 0 0 1 /);
      expect(wedgePath({ area: "a", from: -P, to: P / 4 })).toMatch(/A270 270 0 1 1 /);
    });
    it("a wedge spanning the whole circle uses two arcs", () => {
      const d = wedgePath({ area: "a", from: -P, to: P });
      expect(d.match(/A270 270/g)).toHaveLength(2);
    });
    it("every label is clear of the legend and the zoom controls, whatever the wedge", () => {
      const pad = 4;
      const spans = [[-P, P], [-P, 0], [0, P], [0, 2 * P / 3], [2 * P / 3, P], [P / 2, P], [P / 2, 5 * P / 6]];
      for (const [from, to] of spans)
        for (const area of ["x", "Sessions", "A very long area name"]) {
          const l = wedgeLabel({ area, from, to });
          for (const k of [...LEGEND_RECTS, CONTROLS_RECT])
            expect(l.x1 + pad < k.x0 || l.x0 - pad > k.x1 || l.y1 + pad < k.y0 || l.y0 - pad > k.y1, `${area} ${from}..${to} vs rect`).toBe(true);
          expect(l.y0).toBeGreaterThanOrEqual(48);
          expect(l.x0).toBeGreaterThanOrEqual(0);
          expect(l.x1).toBeLessThanOrEqual(900);
        }
    });
    it("a label stays in the wedge's angular span", () => {
      const l = wedgeLabel({ area: "Sessions", from: 2 * P / 3, to: P });
      expect(l.angle).toBeGreaterThanOrEqual(2 * P / 3);
      expect(l.angle).toBeLessThanOrEqual(P);
    });
  });
});
