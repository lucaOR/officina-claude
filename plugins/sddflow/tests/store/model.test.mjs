import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { loadModel, mutateModel, recordBriefReview, validateModel } from "../../src/store/model.mjs";

async function make() {
  return mkdtemp(join(tmpdir(), "model-"));
}
const EMPTY = { codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [] };

describe("model store", () => {
  it("a missing file gives an empty model", async () => {
    expect(await loadModel(await make())).toEqual(EMPTY);
  });

  it("the checker-run marker round-trips through model.toml and is absent until recorded", async () => {
    const d = await make();
    expect((await loadModel(d)).checkRun).toBeUndefined();
    await mutateModel(d, (m) => void (m.checkRun = { digest: "abc", at: "2026-11-30T10:00:00Z" }));
    expect((await loadModel(d)).checkRun).toEqual({ digest: "abc", at: "2026-11-30T10:00:00Z" });
    await mutateModel(d, (m) => void m.links.push({ ticket: "T1", criterion: "C1" }));
    expect((await loadModel(d)).checkRun?.digest).toBe("abc");
  });

  it("a Criterion confirmation keeps its Brief hash", async () => {
    const d = await make();
    await mutateModel(d, (m) => void m.confirmations.push({ kind: "criterion", id: "C1", digest: "x", at: "2026-12-01T00:00:00Z", brief: "b" }));
    expect((await loadModel(d)).confirmations[0]).toEqual({ kind: "criterion", id: "C1", digest: "x", at: "2026-12-01T00:00:00Z", brief: "b" });
  });

  it("recordBriefReview stores the Brief review marker", async () => {
    const d = await make();
    expect((await loadModel(d)).briefReview).toBeUndefined();
    await recordBriefReview(d, "h", "2026-12-01T00:00:00Z");
    expect((await loadModel(d)).briefReview).toEqual({ digest: "h", at: "2026-12-01T00:00:00Z" });
  });

  it("a confirmation row with a non-string brief is skipped and reported as B1", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), '[[confirmation]]\nkind = "criterion"\nid = "C1"\ndigest = "x"\nat = "t"\nbrief = 5\n');
    const m = await loadModel(d);
    expect(m.confirmations).toEqual([]);
    expect(m.checks.map((c) => c.id)).toEqual(["B1"]);
  });

  it("an old model.toml without brief hashes loads and is not rewritten with brief", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"),
      '[[confirmation]]\nkind = "initiative"\nid = "initiative"\ndigest = ""\nat = "2026-11-30T10:00:00Z"\n\n' +
      '[[confirmation]]\nkind = "criterion"\nid = "C1"\ndigest = "x"\nat = "2026-11-30T10:00:00Z"\n');
    const m = await loadModel(d);
    expect(m.checks).toEqual([]);
    expect(m.confirmations).toHaveLength(2);
    await mutateModel(d, (x) => void x.links.push({ ticket: "T1", criterion: "C1" }));
    expect(await readFile(join(d, "model.toml"), "utf8")).not.toContain("brief =");
  });

  it("mutateModel persists every list and loadModel returns it", async () => {
    const d = await make();
    await mutateModel(d, (m) => {
      m.codes.I1 = "C1";
      m.links.push({ ticket: "T1", criterion: "I1" });
      m.refines.push({ criterion: "I1", initiative: "C1" });
      m.areas.push({ id: "A1", name: "Area", criteria: ["I1"] });
      m.reqs.push({ id: "R1", criterion: "I1", relation: "implements", text: "x\ny" });
      m.confirmations.push({ kind: "ticket", id: "T1", digest: "abc", at: "2026-11-30T10:00:00Z" });
      m.checks.push({ id: "K1", kind: "hole", text: "t", refs: ["I1"], status: "open", closedReason: "" });
    });
    const m = await loadModel(d);
    expect(m.links).toEqual([{ ticket: "T1", criterion: "I1" }]);
    expect(m.codes).toEqual({ I1: "C1" });
    expect(m.refines).toEqual([{ criterion: "I1", initiative: "C1" }]);
    expect(m.reqs[0].text).toBe("x\ny");
    expect(m.checks).toHaveLength(1);
  });

  it("an invalid file gives an empty model and one open conflict", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), "not toml [[[");
    const m = await loadModel(d);
    expect({ ...m, checks: [] }).toEqual(EMPTY);
    expect(m.checks).toHaveLength(1);
    expect(m.checks[0]).toMatchObject({ kind: "conflict", text: "model.toml is not valid", status: "open" });
  });

  it("a wrongly shaped row is skipped, not a throw", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), '[[link]]\nticket = 3\n');
    const m = await loadModel(d);
    expect(m.links).toEqual([]);
    expect(m.checks[0].text).toContain("link[0]");
  });

  it("validateModel flags one finding per bad row", async () => {
    const d = await make();
    await mutateModel(d, (m) => {
      m.links.push({ ticket: "T9", criterion: "I1" }, { ticket: "T1", criterion: "I1" }, { ticket: "T1", criterion: "I7" });
    });
    const f = validateModel(await loadModel(d), { criteria: ["I1"], tickets: ["T1"] });
    expect(f).toHaveLength(2);
    expect(f.every((x) => x.status === "open")).toBe(true);
    expect(await readFile(join(d, "model.toml"), "utf8")).toContain("[[link]]");
  });

  it("mutateModel refuses an invalid file and leaves its bytes alone", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), "not toml [[[");
    await expect(mutateModel(d, (m) => { m.links.push({ ticket: "T1", criterion: "I1" }); })).rejects.toThrow(/not valid/);
    expect(await readFile(join(d, "model.toml"), "utf8")).toBe("not toml [[[");
  });

  it("empty lists write nothing and a mixed model round-trips", async () => {
    const d = await make();
    await mutateModel(d, (m) => {
      m.links.push({ ticket: "T1", criterion: "I1" });
      m.areas.push({ id: "A1", name: "n", criteria: [] });
    });
    const text = await readFile(join(d, "model.toml"), "utf8");
    expect(text).toBe('[[link]]\nticket = "T1"\ncriterion = "I1"\n\n[[area]]\nid = "A1"\nname = "n"\ncriteria = []\n');
    const m = await loadModel(d);
    expect(m.links).toHaveLength(1);
    expect(m.areas[0].criteria).toEqual([]);
    expect(m.checks).toEqual([]);
  });

  it("one malformed row is skipped with a finding and the rest loads", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"),
      '[[link]]\nticket = "T1"\ncriterion = "I1"\n\n[[link]]\nticket = 3\n\n[[link]]\nticket = "T2"\ncriterion = "I2"\n');
    const m = await loadModel(d);
    expect(m.links.map((l) => l.ticket)).toEqual(["T1", "T2"]);
    expect(m.checks).toHaveLength(1);
    expect(m.checks[0]).toMatchObject({ kind: "conflict", status: "open", id: "B1" });
    expect(m.checks[0].text).toContain("link[1]");
  });

  it("an unknown table is ignored without a finding", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), '[[future]]\nx = 1\n\n[[link]]\nticket = "T1"\ncriterion = "I1"\n');
    const m = await loadModel(d);
    expect(m.links).toHaveLength(1);
    expect(m.checks).toEqual([]);
  });

  it("mutateModel refuses a file with a bad row and leaves its bytes alone", async () => {
    const d = await make();
    const text = '[[link]]\nticket = "T1"\ncriterion = "I1"\n\n[[link]]\nticket = 3\n';
    await writeFile(join(d, "model.toml"), text);
    await expect(mutateModel(d, (m) => { m.links.push({ ticket: "T2", criterion: "I2" }); })).rejects.toThrow(/link\[1\].*fix or remove/);
    expect(await readFile(join(d, "model.toml"), "utf8")).toBe(text);
  });

  it("refine rows round-trip", async () => {
    const d = await make();
    await mutateModel(d, (m) => {
      m.refines.push({ criterion: "C1", initiative: "C2" });
    });
    expect((await loadModel(d)).refines).toEqual([{ criterion: "C1", initiative: "C2" }]);
  });

  it("a refine row without initiative is skipped and reported", async () => {
    const d = await make();
    await writeFile(join(d, "model.toml"), '[[refine]]\ncriterion = "C1"\n');
    const m = await loadModel(d);
    expect(m.refines).toEqual([]);
    expect(m.checks).toContainEqual(expect.objectContaining({ id: "B1", kind: "conflict", text: "model.toml row refine[0] is not valid and was skipped" }));
  });

  it("validateModel names a refine row with an unknown id", async () => {
    const m = { ...EMPTY, refines: [{ criterion: "C1", initiative: "C9" }] };
    const checks = validateModel(m, { criteria: ["C1"], tickets: [], initiative: ["C1"] });
    expect(checks).toHaveLength(1);
    expect(checks[0]).toMatchObject({ kind: "conflict", text: "refine C1 -> C9 names unknown C9", refs: ["C9"] });
    expect(validateModel(m, { criteria: ["C1"], tickets: [] })).toEqual([]);
  });
});
