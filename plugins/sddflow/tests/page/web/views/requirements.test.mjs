import { describe, expect, it } from "../../../helpers/expect.mjs";
import { epicSnapshot } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderRequirements } from "../../../../src/page/web/views/requirements.mjs";
import { builtRequests, expectAcceptedByActions, fieldsOutsideScope } from "./controls.mjs";
import { epicViewData, targetsOf, viewData, xssEpicSnapshot } from "../fixtures.mjs";

describe("renderRequirements", () => {
  it("opens with the spec count, links each Criterion to its graph by its bare code and lists the active specs", () => {
    const out = renderRequirements(epicViewData("requirements")).html;
    expect(out.startsWith('<p class="gate-line">1 spec written, 2 proposed')).toBe(true);
    expect(out).toContain('href="#/demo/epics/E1/requirements/C1"');
    expect(out).toContain('href="#/demo/epics/E1/requirements/C2"');
    expect(out).toContain("Rows are read");
    expect(out).not.toContain("Old rule");
    expect(out).toContain("(from E1.C1)");
  });

  it("offers each proposed spec as a box, one that replaces another standing for both ids", () => {
    const out = renderRequirements(epicViewData("requirements")).html;
    expect(out).toContain('aria-label="Write R5"');
    expect(out).toContain('value="R5 R4"');
    expect(out).toContain('value="R6"');
    expect(out).toContain("(replaces R4)");
  });

  it("writeSpec carries the ticked ids, the replaced one beside its replacement, and the action accepts the body", () => {
    const out = renderRequirements(epicViewData("requirements")).html;
    const all = builtRequests(out, "demo", "E1");
    expect(all).toHaveLength(1);
    expect(all[0]?.request.url).toBe("/api/initiative/demo/actions/writeSpec?epic=E1");
    expect(all[0]?.request.body).toEqual({ ids: ["R5", "R4", "R6"] });
    expect(expectAcceptedByActions(out, "demo", "E1")).toEqual(["writeSpec"]);
    expect(fieldsOutsideScope(out)).toBe(0);
  });

  it("shows no write control when nothing is proposed, and says when there are no specs", () => {
    const s = epicSnapshot({ items: [] });
    const out = renderRequirements(viewData({ route: { slug: "demo", view: "requirements", epic: "E1" }, snapshot: s })).html;
    expect(out).not.toContain("writeSpec");
    expect(out).toContain("No Criteria yet.");
    expect(out).toContain("No specs yet.");
  });

  it("escapes hostile text, and every link parses to a route", () => {
    expect(renderRequirements(epicViewData("requirements", { snapshot: xssEpicSnapshot() })).html).not.toContain("<script");
    for (const t of targetsOf(renderRequirements(epicViewData("requirements")).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});
