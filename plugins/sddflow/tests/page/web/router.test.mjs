import { describe, expect, it } from "../../helpers/expect.mjs";
import { hrefFor, parseRoute } from "../../../src/page/web/router.mjs";

const ROUND_TRIP = [
  "#/", "#/demo", "#/demo/dashboard", "#/demo/initiative", "#/demo/criteria", "#/demo/criteria/C2", "#/demo/criteria/E1.C3",
  "#/demo/epics", "#/demo/epics/E1", "#/demo/epics/E1/tickets", "#/demo/epics/E1/tickets/T4", "#/demo/epics/E1/criteria/C3",
  "#/demo/epics/E1/requirements", "#/demo/epics/E1/requirements/C3", "#/demo/epics/E1/lanes", "#/demo/lanes", "#/demo/graph", "#/demo/delivery", "#/demo/delivery/E1",
];

describe("router", () => {
  it.each(ROUND_TRIP)("round-trips %s", (h) => {
    expect(hrefFor(parseRoute(h))).toBe(h);
    expect(parseRoute(h).view).not.toBe("notfound");
  });

  it("reads the fields of a route", () => {
    expect(parseRoute("#/demo/epics/E1/tickets/T4")).toEqual({ slug: "demo", view: "ticket", epic: "E1", ticket: "T4" });
    expect(parseRoute("#/demo/epics/E1/criteria/C3")).toEqual({ slug: "demo", view: "criterion", epic: "E1", code: "C3" });
    expect(parseRoute("#/demo/criteria/C2")).toEqual({ slug: "demo", view: "criterion", code: "C2" });
  });

  it("reads a Delivery route with and without an epic, and refuses a malformed one", () => {
    expect(parseRoute("#/demo/delivery")).toEqual({ slug: "demo", view: "delivery" });
    expect(parseRoute("#/demo/delivery/E1")).toEqual({ slug: "demo", view: "delivery", epic: "E1" });
    expect(parseRoute("#/demo/delivery/x").view).toBe("notfound");
    expect(parseRoute("#/demo/delivery/E1/more").view).toBe("notfound");
  });

  it("gives a slug alone no view, so the page picks the stored one", () => {
    expect(parseRoute("#/demo")).toEqual({ slug: "demo" });
    expect(parseRoute("")).toEqual({ slug: null });
  });

  it.each(["#/demo/epics/../x", "#/demo/criteria/<x>", "#/demo/criteria/C", "#/demo/epics/E", "#/demo/epics/E1/tickets/X1", "#/demo/nope", "#/demo/epics/E1/tickets/T1/x", "#/demo/", "#/Demo", "#/../x", "demo", "#/demo/epics/E1/criteria/E1.C3", "#/demo/criteria/C1/extra", "#/demo/epics/E1/lanes/x"])("gives notfound for %s", (h) => {
    expect(parseRoute(h).view).toBe("notfound");
  });

  it("sends notfound back to the start", () => {
    expect(hrefFor({ slug: null, view: "notfound" })).toBe("#/");
  });
});
