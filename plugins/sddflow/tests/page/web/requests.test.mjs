import { describe, expect, it } from "../../helpers/expect.mjs";
import { collectFields, requestFor } from "../../../src/page/web/requests.mjs";

describe("requestFor", () => {
  it("maps a sign-off to the action route with its args", () => {
    expect(requestFor({ dataset: { signoff: "confirmCriterion", args: '{"id":"AC-1"}' } }, "demo")).toEqual({ url: "/api/initiative/demo/actions/confirmCriterion", body: { id: "AC-1" } });
  });

  it("adds the epic as a query, from the page or from data-epic", () => {
    expect(requestFor({ dataset: { signoff: "confirmTicket" } }, "demo", "E1")?.url).toBe("/api/initiative/demo/actions/confirmTicket?epic=E1");
    expect(requestFor({ dataset: { signoff: "verify", epic: "E2" } }, "demo", "E1")?.url).toBe("/api/initiative/demo/actions/verify?epic=E2");
  });

  it("maps a queue button to the jobs route", () => {
    expect(requestFor({ dataset: { queue: "runChecks" } }, "demo")).toEqual({ url: "/api/initiative/demo/jobs", body: { action: "runChecks" } });
    expect(requestFor({ dataset: { queue: "recheckTicket", epic: "E1", focus: "T3", args: '{"ticket":"T3"}' } }, "demo")?.body).toEqual({ action: "recheckTicket", epic: "E1", focus: "T3", input: { ticket: "T3" } });
  });

  it("maps a retry to the retry route", () => {
    expect(requestFor({ dataset: { retry: "job 1/x" } }, "demo")).toEqual({ url: "/api/jobs/job%201%2Fx/retry", body: {} });
  });

  it("merges typed fields over the args: a rule text, a reason, ticked ids", () => {
    expect(requestFor({ dataset: { signoff: "closeFinding", args: '{"id":"F1"}' }, fields: { reason: "not a problem" } }, "demo")?.body).toEqual({ id: "F1", reason: "not a problem" });
    expect(requestFor({ dataset: { signoff: "writeSpec" }, fields: { ids: ["R1", "R2"] } }, "demo")?.body).toEqual({ ids: ["R1", "R2"] });
    expect(requestFor({ dataset: { signoff: "addRule" }, fields: { rule: "A rule" } }, "demo")?.body).toEqual({ rule: "A rule" });
  });

  it("encodes the slug", () => {
    expect(requestFor({ dataset: { signoff: "a" } }, "a b")?.url).toBe("/api/initiative/a%20b/actions/a");
  });

  it("returns null for a control with none of the attributes or with broken args", () => {
    expect(requestFor({ dataset: {} }, "demo")).toBeNull();
    expect(requestFor({ dataset: { nav: "x" } }, "demo")).toBeNull();
    expect(requestFor({ dataset: { signoff: "a", args: "{oops" } }, "demo")).toBeNull();
    expect(requestFor({ dataset: { signoff: "a", args: "[1]" } }, "demo")).toBeNull();
  });
});

describe("collectFields", () => {
  const box = (field, type, value, checked) => ({ dataset: { field }, type, value, ...(checked !== undefined && { checked }) });
  const within = (...els) => ({ querySelectorAll: () => els });

  it("reads text, number and the ticked boxes of a group", () => {
    expect(collectFields(within(box("reason", "text", "why"), box("hours", "number", "2.5"), box("ids", "checkbox", "R1", true), box("ids", "checkbox", "R2", false), box("ids", "checkbox", "R3", true)))).toEqual({ reason: "why", hours: 2.5, ids: ["R1", "R3"] });
  });

  it("gives an empty list when no box is ticked and skips unnamed fields", () => {
    expect(collectFields(within(box("ids", "checkbox", "R1", false), { dataset: {}, value: "x" }))).toEqual({ ids: [] });
  });

  it("a box standing for several words adds each: a spec written with the one it replaces", () => {
    expect(collectFields(within(box("ids", "checkbox", "R5 R4", true), box("ids", "checkbox", "R6", true), box("ids", "checkbox", "R7 R2", false)))).toEqual({ ids: ["R5", "R4", "R6"] });
  });

  it("two ticked specs that replace the same one name it once, because the store refuses a repeated id", () => {
    expect(collectFields(within(box("ids", "checkbox", "R5 R4", true), box("ids", "checkbox", "R6 R4", true), box("ids", "checkbox", "R5", true)))).toEqual({ ids: ["R5", "R4", "R6"] });
  });

  it("reads the chosen radio", () => {
    expect(collectFields(within(box("kind", "radio", "a", false), box("kind", "radio", "b", true)))).toEqual({ kind: "b" });
  });
});
