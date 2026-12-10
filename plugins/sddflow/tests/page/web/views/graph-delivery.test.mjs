import { describe, expect, it } from "../../../helpers/expect.mjs";
import { snapshot } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderDelivery } from "../../../../src/page/web/views/graph-delivery.mjs";
import { HOSTILE, graphData, graphSnapshot, targetsOf } from "../fixtures.mjs";

const draw = (over = {}) => renderDelivery(graphData("delivery", over)).html;
const ids = (markup) => [...markup.matchAll(/data-node="([^"]*)"/g)].map((m) => m[1] ?? "");
const labels = (markup) => [...markup.matchAll(/<text x="[^"]*" y="[^"]*" text-anchor="middle"[^>]*>([^<]*)</g)].map((m) => m[1] ?? "");

describe("renderDelivery", () => {
  it("draws a column per epic with every name qualified", () => {
    const out = draw();
    expect([...ids(out)].sort()).toEqual(["E1", "E1/P1", "E1/P2", "E1/T1", "E1/T2", "E2", "E2/P1"]);
    expect(labels(out).sort()).toEqual(["E1", "E1.C1", "E1.C2", "E1.T1", "E1.T2", "E2", "E2.C1"]);
  });

  it("colours rings by state: conflict and blocked red, satisfied and done green, the rest plain", () => {
    const out = draw();
    const ring = (id) => out.match(new RegExp(`data-node="${id}"[\\s\\S]*?stroke="([^"]*)"`))?.[1] ?? "";
    expect(ring("E2/P1")).toBe("var(--danger)");
    expect(ring("E1/T2")).toBe("var(--danger)");
    expect(ring("E1/T1")).toBe("var(--ok)");
    expect(ring("E1/P1")).toBe("var(--ok)");
    expect(ring("E1/P2")).toBe("var(--faint)");
  });

  it("each node links to its page", () => {
    expect(targetsOf(draw())).toEqual(expect.arrayContaining(["#/demo/epics/E1", "#/demo/epics/E1/tickets/T2", "#/demo/epics/E2/criteria/C1"]));
    for (const t of targetsOf(draw())) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("the search dims the nodes that do not match", () => {
    const out = draw({ search: "t2" });
    expect(out.match(/opacity="1"/g)).toHaveLength(1);
    expect(out.match(/opacity="0.2"/g)).toHaveLength(6);
  });

  it("with no ticket in any epic, swaps the graph for an empty panel that links to the Epics page", () => {
    const base = graphSnapshot();
    const out = draw({ snapshot: { ...base, epics: base.epics.map((e) => ({ ...e, tickets: [] })) } });
    expect(out).toContain("No tickets yet");
    expect(out).toContain('href="#/demo/epics"');
    expect(out).not.toContain("<svg");
  });

  it("gives no such note once an epic has a ticket, and keeps the graph at its own width", () => {
    const out = draw();
    expect(out).not.toContain("No tickets yet");
    expect(out).toMatch(/<svg[^>]* width="\d+"/);
  });

  it("says so and links to the epics when there are none", () => {
    const out = renderDelivery(graphData("delivery", { snapshot: snapshot() })).html;
    expect(out).toContain("No epics yet.");
    expect(out).toContain('href="#/demo/epics"');
  });

  it("escapes an epic title holding markup, and draws no inline style", () => {
    const out = renderDelivery(graphData("delivery", { snapshot: graphSnapshot({ epic: HOSTILE }) })).html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain(" style=");
  });
});
