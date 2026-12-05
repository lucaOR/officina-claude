import { describe, expect, it } from "../helpers/expect.mjs";
import { gateStatuses, nextStep } from "../../src/page/web/logic/readiness-gates.mjs";

/** A Readiness filled the way deriveReadiness fills it, state included. */
const make = (reviewed, openFindings, confirmed, ready) => ({
  confirmed, ready, changed: confirmed && !ready, reviewed, openFindings, digest: "d",
  state: confirmed ? (ready ? "ready" : "changed") : reviewed !== "current" ? "not-reviewed" : openFindings > 0 ? "open-findings" : "nothing-open",
});

describe("gateStatuses and nextStep", () => {
  const cases = [
    ["fresh", make("never", 0, false, false), ["now", "later", "todo"], { lead: "Next: ", bold: "run the review" }],
    ["2 open", make("current", 2, false, false), ["done", "now", "todo"], { lead: "Next: ", bold: "close or fix 2 findings" }],
    ["1 open", make("current", 1, false, false), ["done", "now", "todo"], { lead: "Next: ", bold: "close or fix 1 finding" }],
    ["clean", make("current", 0, false, false), ["done", "done", "now"], { lead: "Next: ", bold: "confirm" }],
    ["ready after fresh", make("never", 0, true, true), ["kept", "later", "done"], null],
    ["never reviewed, 2 open, ready", make("never", 2, true, true), ["kept", "later", "done"], null],
    ["never reviewed, 2 open, not ready", make("never", 2, false, false), ["now", "later", "todo"], null],
    ["ready after 2 open", make("current", 2, true, true), ["done", "kept", "done"], null],
    ["changed, older review", make("older", 0, true, false), ["now", "later", "kept"], { lead: "Changed since ready · next: ", bold: "run the review" }],
    ["changed, current review, none open", make("current", 0, true, false), ["done", "done", "now"], { lead: "Changed since ready · next: ", bold: "confirm again" }],
  ];
  for (const [name, r, [review, findings, confirm], next] of cases) {
    it(name, () => {
      expect(gateStatuses(r)).toEqual({ review, findings, confirm });
      if (next) expect(nextStep(r, [])).toEqual(next);
    });
  }

  const lv = (over = {}) =>
    (["initiative", "criteria", "epics", "tickets"]).map((name) => ({ name, done: !over[name], reason: over[name] ?? "" }));
  const ready = make("current", 0, true, true);

  it("ready with every level done reads Ready · all done", () => {
    expect(nextStep(ready, lv())).toEqual({ lead: "Ready · ", bold: "all done" });
  });

  it("ready with Criteria not confirmed names the level and its reason", () => {
    expect(nextStep(ready, lv({ criteria: "3 not confirmed" }))).toEqual({ lead: "Ready · next: ", bold: "Criteria · 3 not confirmed" });
  });

  it("ready with Epics not done names Epics", () => {
    expect(nextStep(ready, lv({ epics: "2 not in an epic" }))).toEqual({ lead: "Ready · next: ", bold: "Epics · 2 not in an epic" });
  });

  it("the first not-done level after the initiative wins", () => {
    expect(nextStep(ready, lv({ tickets: "1 not green", epics: "1 not in an epic" })).bold).toBe("Epics · 1 not in an epic");
  });

  it("at most one gate is now, and none exactly when ready", () => {
    for (const reviewed of ["never", "current", "older"]) {
      for (const open of [0, 2]) {
        for (const [confirmed, ready] of [[false, false], [true, true], [true, false]]) {
          const g = gateStatuses(make(reviewed, open, confirmed, ready));
          const now = Object.values(g).filter((s) => s === "now").length;
          expect(now, `${reviewed} ${open} ${confirmed} ${ready}`).toBe(ready ? 0 : 1);
        }
      }
    }
  });
});
