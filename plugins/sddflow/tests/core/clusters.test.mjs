import { describe, expect, it } from "../helpers/expect.mjs";
import { validateClusters } from "../../src/core/clusters.mjs";

const ids = ["C1", "C2", "C3"];
describe("validateClusters", () => {
  it("accepts a partition", () => {
    const r = validateClusters({ areas: [{ name: "A", criteria: ["C1", "C2"] }, { name: "B", criteria: ["C3"] }] }, ids);
    expect(r).toEqual({ ok: true, areas: [{ id: "A1", name: "A", criteria: ["C1", "C2"] }, { id: "A2", name: "B", criteria: ["C3"] }] });
  });
  it("rejects an unknown code", () => {
    const r = validateClusters({ areas: [{ name: "A", criteria: ["C1", "C2", "C3", "C9"] }] }, ids);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("unknown Criterion C9") });
  });
  it("rejects a missing Criterion", () => {
    const r = validateClusters({ areas: [{ name: "A", criteria: ["C1", "C2"] }] }, ids);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("C3") });
  });
  it("rejects a Criterion in two areas", () => {
    const r = validateClusters({ areas: [{ name: "A", criteria: ["C1", "C2"] }, { name: "B", criteria: ["C2", "C3"] }] }, ids);
    expect(r).toMatchObject({ ok: false, error: expect.stringContaining("two areas") });
  });
  it("rejects duplicate names and empty areas", () => {
    expect(validateClusters({ areas: [{ name: "A", criteria: ["C1"] }, { name: "A", criteria: ["C2", "C3"] }] }, ids).ok).toBe(false);
    expect(validateClusters({ areas: [{ name: "A", criteria: [] }, { name: "B", criteria: ids }] }, ids).ok).toBe(false);
  });
});
