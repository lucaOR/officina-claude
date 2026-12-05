import { describe, expect, it } from "../helpers/expect.mjs";
import { initiativeStage } from "../../src/core/stage.mjs";
import { criterion, epicSummary, initiativeConfirmation, snapshot } from "../fixtures/model.mjs";

describe("initiativeStage", () => {
  it("is draft until the initiative is confirmed", () => {
    expect(initiativeStage(snapshot({ items: [criterion("A1")] }))).toBe("draft");
  });
  it("is ready once confirmed at the current Brief but the Criteria are not green", () => {
    expect(initiativeStage(snapshot({ items: [criterion("A1")], model: { confirmations: [initiativeConfirmation] } }))).toBe("ready");
  });
  it("is changed when the Brief moved on after the confirmation", () => {
    const s = snapshot({ items: [criterion("A1")], model: { confirmations: [{ ...initiativeConfirmation, digest: "old" }] } });
    expect(initiativeStage(s)).toBe("changed");
  });
  it("delivering needs at least one epic and every epic green", () => {
    const s = snapshot({ items: [criterion("A1")], model: { confirmations: [initiativeConfirmation] } });
    s.view.gates.criteriaGreen = true;
    expect(initiativeStage({ ...s, epics: [] })).toBe("ready");
    expect(initiativeStage({ ...s, epics: [epicSummary({ id: "E1" }), epicSummary({ id: "E2", criteriaGreen: false })] })).toBe("ready");
    expect(initiativeStage({ ...s, epics: [epicSummary({ id: "E1" }), epicSummary({ id: "E2" })] })).toBe("delivering");
  });
  it("is ready when the epics are green but an initiative Criterion is not", () => {
    const s = snapshot({ items: [criterion("A1")], model: { confirmations: [initiativeConfirmation] }, epics: [epicSummary()] });
    expect(initiativeStage(s)).toBe("ready");
  });
});
