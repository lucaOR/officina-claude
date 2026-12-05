import { describe, expect, it } from "../../../helpers/expect.mjs";
import { navigationPlan } from "../../../../src/page/web/logic/navigation.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";

describe("navigationPlan", () => {
  it("redirects a bare slug to the stored view, on first load and later", () => {
    expect(navigationPlan(undefined, parseRoute("#/demo"))).toBe("redirect");
    expect(navigationPlan("demo", parseRoute("#/demo"))).toBe("redirect");
  });

  it("reloads on the first load with a view and on an empty hash", () => {
    expect(navigationPlan(undefined, parseRoute("#/demo/graph"))).toBe("reload");
    expect(navigationPlan(undefined, parseRoute(""))).toBe("reload");
  });

  it("loads once after a bare-slug redirect: the redirect records nothing, so its hashchange reloads", () => {
    let loaded;
    const loads = [];
    for (const hash of ["#/demo", "#/demo/graph"]) {
      const next = parseRoute(hash);
      const plan = navigationPlan(loaded, next);
      if (plan === "reload") { loaded = next.slug; loads.push(hash); }
    }
    expect(loads).toEqual(["#/demo/graph"]);
  });

  it("only redraws on a view change inside the loaded initiative", () => {
    expect(navigationPlan("demo", parseRoute("#/demo/dashboard"))).toBe("redraw");
    expect(navigationPlan("demo", parseRoute("#/demo/epics/E1"), "E1")).toBe("redraw");
    expect(navigationPlan("demo", parseRoute("#/demo/criteria/C1"), "E1")).toBe("redraw");
  });

  it("reloads when the route names an epic whose snapshot the page has not asked for", () => {
    expect(navigationPlan("demo", parseRoute("#/demo/epics/E1"))).toBe("reload");
    expect(navigationPlan("demo", parseRoute("#/demo/epics/E2/criteria/C1"), "E1")).toBe("reload");
  });

  it("reloads on a slug change and on leaving an initiative", () => {
    expect(navigationPlan("demo", parseRoute("#/other/graph"))).toBe("reload");
    expect(navigationPlan("demo", parseRoute("#/"))).toBe("reload");
  });
});
