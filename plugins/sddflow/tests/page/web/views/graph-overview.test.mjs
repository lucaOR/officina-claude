import { describe, expect, it } from "../../../helpers/expect.mjs";
import { LEGEND_RECTS } from "../../../../src/core/overview-layout.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderLegend } from "../../../../src/page/web/views/graph-legend.mjs";
import { renderOverview } from "../../../../src/page/web/views/graph-overview.mjs";
import { snapshot, criterion, initiativeConfirmation } from "../../../fixtures/model.mjs";
import { HOSTILE, graphData, graphSnapshot, targetsOf } from "../fixtures.mjs";

const draw = (over = {}) => renderOverview(graphData("graph", over)).html;
const node = (markup, id) => markup.match(new RegExp(`<g class="graph-node[^>]*data-node="${id.replace(/[.]/g, "\\.")}"[\\s\\S]*?</g>(?=\\s*<g class="graph-node|\\s*<text class="chrome"|\\s*</g>\\s*<g class="graph-legend)`))?.[0];
const nodeIds = (markup) => [...markup.matchAll(/<g class="graph-node[^>]*data-node="([^"]*)"/g)].map((m) => m[1] ?? "");
const edgeKeys = (markup) => [...markup.matchAll(/data-edge="([^"]*)"/g)].map((m) => (m[1] ?? "").replace(/&gt;/g, ">"));

describe("renderOverview", () => {
  it("draws the initiative, its Criteria and the epic Criteria, never an epic itself or a stored id", () => {
    expect(nodeIds(draw()).sort()).toEqual(["C1", "C2", "E1.C1", "E1.C2", "E2.C1", "initiative"]);
  });

  it("joins each epic Criterion to the Criterion it refines, with a button for each line", () => {
    const out = draw();
    expect(edgeKeys(out)).toEqual(expect.arrayContaining(["C1>E1.C1", "C1>E1.C2", "C2>E2.C1", "initiative>C1"]));
    expect(edgeKeys(out)).not.toContain("C2>E1.C1");
    expect(out).toContain('aria-label="Line C1 to E1.C1"');
    expect(out).toContain('aria-label="Line initiative to C1"');
  });

  it("an epic Criterion refining two Criteria is joined to both", () => {
    const s = graphSnapshot();
    (s.epics[1]?.criteria[0]).refines = ["AC-1", "AC-2"];
    const keys = edgeKeys(renderOverview(graphData("graph", { snapshot: s })).html);
    expect(keys).toEqual(expect.arrayContaining(["C1>E2.C1", "C2>E2.C1"]));
  });

  it("draws a Criterion with no epic grey dashed, and the legend says so", () => {
    const base = graphSnapshot();
    const s = snapshot({ items: base.items, model: base.model, refinedBy: { "AC-1": ["E1.C1"] }, epics: [base.epics[0]] });
    const out = renderOverview(graphData("graph", { snapshot: s })).html;
    const c2 = node(out, "C2") ?? "";
    expect(c2).toContain('stroke="var(--faint)"');
    expect(c2).toContain('stroke-dasharray="5 4"');
    expect(out).toContain("grey dashed: none below yet");
  });

  it("draws an epic Criterion by its state: conflict red, a hole amber dashed, no ticket grey dashed, satisfied green", () => {
    const s = graphSnapshot();
    (s.epics[0]?.criteria[1]).state = "hole";
    const out = renderOverview(graphData("graph", { snapshot: s })).html;
    expect(node(out, "E2.C1")).toContain('stroke="var(--danger)"');
    expect(node(out, "E1.C2")).toContain('stroke="var(--warn)"');
    expect(node(out, "E1.C2")).toContain('stroke-dasharray="5 4"');
    expect(node(out, "E1.C1")).toContain('stroke="var(--ok)"');
  });

  it("draws each area as a circular sector, filled faintly, with no inline style", () => {
    const out = draw();
    const paths = [...out.matchAll(/<path d="([^"]*)"[^>]*fill-opacity="([^"]*)"/g)];
    expect(paths).toHaveLength(2);
    for (const [, d, opacity] of paths) {
      expect(d).toMatch(/^M450 300 L[-\d. e]+ A270 270 0 0 1 [-\d. e]+ Z$/);
      expect(opacity).toBe("0.02");
    }
    expect(out).not.toContain(" style=");
  });

  it("a node's click carries its id and its tooltip is a title, not a styled box", () => {
    const out = draw();
    expect(node(out, "E2.C1")).toContain("<title>E2.C1 · epic Criterion\nState: conflict\nRefines C2</title>");
    expect(out).not.toContain("graph-tip");
  });

  it("the search dims every node whose label does not hold it, ignoring case", () => {
    const out = draw({ search: "e1.c" });
    expect(node(out, "E1.C1")).toContain('opacity="1"');
    expect(node(out, "E1.C2")).toContain('opacity="1"');
    expect(node(out, "E2.C1")).toContain('opacity="0.2"');
    expect(node(out, "C1")).toContain('opacity="0.2"');
    expect(node(draw(), "C1")).toContain('opacity="1"');
  });

  it("hiding a node's leaves removes them and their lines, and shows a +2 badge", () => {
    const out = draw({ hidden: new Set(["C1"]) });
    expect(nodeIds(out)).not.toContain("E1.C1");
    expect(nodeIds(out)).not.toContain("E1.C2");
    expect(nodeIds(out)).toContain("E2.C1");
    expect(edgeKeys(out)).not.toContain("C1>E1.C1");
    expect(node(out, "C1")).toContain(">+2<");
    expect(node(out, "C1")).toContain('aria-expanded="false"');
  });

  it("an epic Criterion's node opens its page and its requirements graph from the bar", () => {
    const e = draw({ selected: "E2.C1" });
    expect(targetsOf(e)).toEqual(expect.arrayContaining(["#/demo/epics/E2/criteria/C1", "#/demo/epics/E2/requirements/C1"]));
    const c = draw({ selected: "C1" });
    expect(targetsOf(c)).toContain("#/demo/criteria/C1");
    expect(c).not.toContain("Requirements graph");
    expect(draw()).toContain("Click a node to hide or show its leaves, double-click to open its page.");
    expect(draw({ selected: "initiative" })).toContain('href="#/demo/initiative"');
    expect(draw()).toContain('data-open="#/demo/criteria/C1"');
  });

  it("focuses one line, and draws the focused line last", () => {
    const out = draw({ focus: "C1>E1.C2" });
    expect(out.match(/data-edge-focused/g)).toHaveLength(1);
    expect(out).toContain('data-edge="C1&gt;E1.C2" data-edge-focused');
    expect(edgeKeys(out).at(-1)).toBe("C1>E1.C2");
    expect(draw()).not.toContain("data-edge-focused");
  });

  it("labels the tray, inside the zoom layer, draws no line to its nodes and keeps them hideable from the initiative", () => {
    const s = snapshot({ items: [criterion("AC-1")], model: { codes: { "AC-1": "C1" }, confirmations: [initiativeConfirmation] }, epics: [{ ...(graphSnapshot().epics[0]), criteria: [{ ...(graphSnapshot().epics[0]?.criteria[0]), id: "P9", code: "E1.C9", refines: ["AC-9"] }] }] });
    const out = renderOverview(graphData("graph", { snapshot: s })).html;
    expect(out).toContain("Epic Criteria refining no Criterion · 1");
    expect(out.indexOf("Epic Criteria refining no Criterion")).toBeLessThan(out.indexOf('class="graph-legend"'));
    expect(edgeKeys(out)).not.toContain("initiative>E1.C9");
    expect(nodeIds(out)).toContain("E1.C9");
    expect(nodeIds(renderOverview(graphData("graph", { snapshot: s, hidden: new Set(["initiative"]) })).html)).not.toContain("E1.C9");
  });

  it("a long initiative title is drawn on several lines under the node", () => {
    const items = Array.from({ length: 21 }, (_, k) => criterion(`AC-${k + 1}`));
    const codes = Object.fromEntries(items.map((it, k) => [it.id, `C${k + 1}`]));
    const s = { ...snapshot({ items, model: { codes, confirmations: [initiativeConfirmation] } }), title: "Third parties terminals number reconciliation for the yearly audit" };
    const lines = [...(renderOverview(graphData("graph", { snapshot: s })).html.match(/data-initiative-title[\s\S]*?<\/text>/)?.[0] ?? "").matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1] ?? "");
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines.at(-1)?.endsWith("…")).toBe(true);
  });

  it("83 Criteria draw as dots with a hit circle and a label shown only by hover or selection, with guides at both radii", () => {
    const items = Array.from({ length: 83 }, (_, k) => criterion(`AC-${k + 1}`));
    const codes = Object.fromEntries(items.map((it, k) => [it.id, `C${k + 1}`]));
    const s = snapshot({ items, model: { codes, confirmations: [initiativeConfirmation] } });
    const out = renderOverview(graphData("graph", { snapshot: s })).html;
    expect(out.match(/data-hit/g)).toHaveLength(83);
    expect(out.match(/data-guide="(\d+)"/g)).toEqual(['data-guide="105"', 'data-guide="138"']);
    expect(out.match(/class="dot-label"/g)).toHaveLength(83);
    expect(out).not.toMatch(/<text x="[^"]*" y="[^"]*" text-anchor="middle" fill="var\(--text\)" font-size="12" font-weight="600">C5</);
    expect(renderOverview(graphData("graph", { snapshot: s, selected: "C5" })).html).toContain("data-selected");
  });

  it("draws a snapshot with no model, and a model with no Criteria", () => {
    expect(() => renderOverview(graphData("graph", { snapshot: snapshot({ items: Array.from({ length: 83 }, (_, i) => criterion(`AC-${i}`)) }) }))).not.toThrow();
    expect(nodeIds(renderOverview(graphData("graph", { snapshot: snapshot() })).html)).toEqual(["initiative"]);
  });

  it("the initiative tooltip carries the first line of the brief description as plain text, clipped, and the counts", () => {
    const tip = (description) => node(renderOverview(graphData("graph", { snapshot: { ...graphSnapshot(), brief: { description, references: [], notes: [] } } })).html, "initiative")?.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "";
    expect(tip("\n\n  Import hotels from the vendor file.\nSecond line stays out.")).toContain("Import hotels from the vendor file.");
    expect(tip("\n\n  Import hotels from the vendor file.\nSecond line stays out.")).not.toContain("Second line");
    expect(tip("**Bold** start\nmore")).toContain("Bold start");
    expect(tip("**Bold** start\nmore")).not.toContain("**");
    expect(tip("L".repeat(300))).not.toContain("L".repeat(150));
    expect(tip("").split("\n")).toHaveLength(3);
  });

  it("the initiative node draws its title under it, with no letter inside, and names itself", () => {
    const n = node(draw(), "initiative") ?? "";
    expect(n).toContain("data-initiative-title");
    expect(n).toContain('aria-label="Hotel import initiative"');
    expect([...n.matchAll(/<text/g)]).toHaveLength(1);
  });

  it("escapes a title, an area and an epic Criterion label holding markup", () => {
    const s = graphSnapshot({ title: `Hotel ${HOSTILE}`, area: HOSTILE });
    const out = renderOverview(graphData("graph", { snapshot: { ...s, brief: { description: HOSTILE, references: [], notes: [] } } })).html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain(" style=");
  });

  it("every link parses to a route that is not notfound", () => {
    for (const sel of ["initiative", "C1", "E1.C2"]) for (const t of targetsOf(draw({ selected: sel }))) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("graph views hold no colour literal", () => {
    const out = draw({ selected: "C1", focus: "C1>E1.C1" });
    expect(out).not.toMatch(/["']#[0-9a-fA-F]{3,8}["']/);
    expect(out).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/);
  });

  it("the legend's reserved boxes hold every legend line", () => {
    // 11px text: cap tops about 9 above the baseline, descenders about 3 below.
    for (const [, x, y, text] of renderLegend().html.matchAll(/<text x="(\d+)" y="(\d+)"[^>]*>([^<]*)</g)) {
      expect(LEGEND_RECTS.some((k) => Number(x) >= k.x0 && Number(y) - 9 >= k.y0 && Number(y) + 3 <= k.y1), text).toBe(true);
    }
  });
});

describe("legend", () => {
  it("sets stroke-dasharray only on the dashed rows", () => {
    const out = renderLegend().html;
    expect(out).not.toContain('stroke-dasharray=""');
    expect(out.match(/stroke-dasharray="3 3"/g)).toHaveLength(2);
  });
});
