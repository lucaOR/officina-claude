import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criterion, epicCriterion, epicSnapshot, epicSummary, snapshot, ticket } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderLanes } from "../../../../src/page/web/views/lanes.mjs";
import { epicViewData, targetsOf, viewData, xssEpicSnapshot } from "../fixtures.mjs";

describe("renderLanes in an epic", () => {
  it("draws one lane per Criterion by its code, with a chip for each ticket that serves it", () => {
    const out = renderLanes(epicViewData("lanes")).html;
    expect(out.match(/class="lane"/g)).toHaveLength(2);
    const [c1, c2] = out.split('<section class="lane"').slice(1);
    expect(c1).toContain('aria-label="Lane E1.C1"');
    expect(c1).toContain('href="#/demo/epics/E1/criteria/C1"');
    expect(c1).toContain('href="#/demo/epics/E1/tickets/T2"');
    expect(c1).toContain('href="#/demo/epics/E1/tickets/T3"');
    expect(c2).toContain('href="#/demo/epics/E1/tickets/T4"');
  });

  it("says a Criterion has no ticket yet, and counts those in the first line", () => {
    const s = epicSnapshot({ items: [criterion("P1"), criterion("P2")], tickets: [ticket("T1")], model: { codes: { P1: "C1", P2: "C2" }, links: [{ ticket: "T1", criterion: "P1" }] } });
    const out = renderLanes(viewData({ route: { slug: "demo", view: "lanes", epic: "E1" }, snapshot: s })).html;
    expect(out.startsWith('<p class="gate-line">2 lanes, 1 with no ticket')).toBe(true);
    expect(out).toContain("No ticket yet");
  });

  it("says so with no Criteria", () => {
    const out = renderLanes(viewData({ route: { slug: "demo", view: "lanes", epic: "E1" }, snapshot: epicSnapshot({ items: [] }) })).html;
    expect(out).toContain("No Criteria yet.");
  });

  it("is read-only, escapes hostile text and every link parses to a route", () => {
    const out = renderLanes(epicViewData("lanes", { snapshot: xssEpicSnapshot() })).html;
    expect(out).not.toMatch(/<button|<input|data-signoff|data-queue|<script/);
    for (const t of targetsOf(renderLanes(epicViewData("lanes")).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});

describe("renderLanes at the initiative", () => {
  it("puts the tickets of the epics under the Criterion their epic Criterion refines", () => {
    const s = snapshot({
      items: [criterion("C1", "fast"), criterion("C2", "safe")], model: { codes: { C1: "C1", C2: "C2" } },
      epics: [epicSummary({ id: "E1", criteria: [epicCriterion("P1", { refines: ["C1"] })], tickets: [{ id: "T1", code: "E1.T1", title: "a", status: "done", serves: ["P1"] }, { id: "T2", code: "E1.T2", title: "b", status: "draft", serves: [] }] })],
    });
    const out = renderLanes(viewData({ route: { slug: "demo", view: "lanes" }, snapshot: s })).html;
    const [c1, c2] = out.split('<section class="lane"').slice(1);
    expect(c1).toContain('href="#/demo/epics/E1/tickets/T1"');
    expect(c1).not.toContain("E1.T2");
    expect(c2).toContain("No ticket yet");
    expect(c1).toContain('href="#/demo/criteria/C1"');
  });
});
