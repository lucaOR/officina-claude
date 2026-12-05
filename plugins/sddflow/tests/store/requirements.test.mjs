import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { appendMemlog } from "../../src/store/memlog.mjs";
import { activeRequirementIds, proposeSpec, readRequirements, writeSpec } from "../../src/store/requirements.mjs";

const PY = process.env.SDDFLOW_PY;
async function make() {
  const d = await mkdtemp(join(tmpdir(), "req-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}
const req = (d, text, supersedes = null) =>
  appendMemlog(d, { type: "requirement", date: "2026-05-30", source: "s", supersedes, text });

describe("requirements", () => {
  it("proposeSpec derives R1 and R2 from two requirement entries", async () => {
    const d = await make();
    await req(d, "first");
    await appendMemlog(d, { type: "note", date: "2026-05-30", source: "s", supersedes: null, text: "n" });
    await req(d, "second");
    const p = await proposeSpec(d);
    expect(p.new.map((r) => [r.id, r.text, r.sources, r.supersedes])).toEqual([
      ["R1", "first", ["M1"], null],
      ["R2", "second", ["M3"], null],
    ]);
    expect(p.superseded).toEqual([]);
    await expect(readFile(join(d, "requirements.md"))).rejects.toThrow();
  });

  it("writeSpec refuses an id that was not proposed", async () => {
    const d = await make();
    await req(d, "first");
    await expect(writeSpec(d, ["R9"])).rejects.toThrow(/proposal/);
    await expect(writeSpec(d, ["R1", "R1"])).rejects.toThrow(/proposal/);
    await expect(readFile(join(d, "requirements.md"))).rejects.toThrow();
    expect(await writeSpec(d, ["R1"])).toEqual(["R1"]);
    expect((await readRequirements(d)).map((r) => r.id)).toEqual(["R1"]);
    expect([...(await activeRequirementIds(d))]).toEqual(["R1"]);
  });

  it("writeSpec accepts a superseded id only with its replacement", async () => {
    const d = await make();
    await req(d, "old");
    await writeSpec(d, ["R1"]);
    await req(d, "new", "M1");
    expect(await proposeSpec(d)).toMatchObject({
      new: [{ id: "R2", supersedes: "R1" }],
      superseded: [{ id: "R1", by: "R2" }],
    });
    await expect(writeSpec(d, ["R1"])).rejects.toThrow(/proposal/);
    expect(await writeSpec(d, ["R2", "R1"])).toEqual(["R2"]);
    const all = await readRequirements(d);
    expect(all.find((r) => r.id === "R1")?.supersededBy).toBe("R2");
    expect(all.find((r) => r.id === "R2")?.supersedes).toBe("R1");
    expect([...(await activeRequirementIds(d))]).toEqual(["R2"]);
  });

  it("a spec text containing U+FFFD round-trips, but invalid UTF-8 on disk still errors", async () => {
    const d = await make();
    const text = "keep the \uFFFD glyph";
    await req(d, text);
    await writeSpec(d, ["R1"]);
    expect((await readRequirements(d))[0]?.text).toBe(text);
    const raw = await readFile(join(d, "requirements.md"));
    const at = raw.indexOf(Buffer.from("keep"));
    await writeFile(join(d, "requirements.md"), Buffer.concat([raw.subarray(0, at), Buffer.from([0xff, 0xfe]), raw.subarray(at)]));
    await expect(readRequirements(d)).rejects.toThrow(/requirements/);
  });

  it("ids are not reused after a supersede", async () => {
    const d = await make();
    await req(d, "old");
    await writeSpec(d, ["R1"]);
    await req(d, "new", "M1");
    await writeSpec(d, ["R2", "R1"]);
    await req(d, "third");
    expect((await proposeSpec(d)).new.map((r) => r.id)).toEqual(["R3"]);
  });

  it("an unapproved proposal is dropped, and ids still never go back", async () => {
    const d = await make();
    await req(d, "a");
    await req(d, "b");
    await writeSpec(d, ["R2"]);
    expect((await proposeSpec(d)).new).toEqual([]);
    await req(d, "c");
    expect((await proposeSpec(d)).new.map((r) => r.id)).toEqual(["R3"]);
  });

  it("a memlog entry superseded in the same batch is proposed once", async () => {
    const d = await make();
    await req(d, "draft");
    await req(d, "final", "M1");
    const p = await proposeSpec(d);
    expect(p.new.map((r) => [r.id, r.text, r.sources])).toEqual([["R1", "final", ["M2"]]]);
    expect(p.superseded).toEqual([]);
  });

  it("round-trips multi-line and backslash text and rejects a corrupt file", async () => {
    const d = await make();
    await req(d, "a\\b\nc");
    await writeSpec(d, ["R1"]);
    expect((await readRequirements(d))[0]?.text).toBe("a\\b\nc");
    await writeFile(join(d, "requirements.md"), "garbage\n");
    await expect(readRequirements(d)).rejects.toThrow(/requirements/);
  });

  it("returns empty results when there is no requirements.md", async () => {
    const d = await make();
    expect(await readRequirements(d)).toEqual([]);
    expect((await activeRequirementIds(d)).size).toBe(0);
    expect(await writeSpec(d, [])).toEqual([]);
  });

  it("concurrent writeSpec calls are serialised", async () => {
    const d = await make();
    await req(d, "a");
    const r = await Promise.allSettled([writeSpec(d, ["R1"]), writeSpec(d, ["R1"])]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it.skipIf(!PY)("matches the plugin: same requirements.md bytes, and a plugin-written file round-trips", async () => {
    const a = await make();
    const b = await make();
    for (const d of [a, b]) {
      await req(d, "old\nline");
      await req(d, "other");
    }
    await writeSpec(a, ["R1", "R2"]);
    execFileSync("python3", [PY, "--init", b, "spec-write", "R1", "R2"], { encoding: "utf8" });
    for (const d of [a, b]) await req(d, "new", "M1");
    await writeSpec(a, ["R3", "R1"]);
    execFileSync("python3", [PY, "--init", b, "spec-write", "R3", "R1"], { encoding: "utf8" });
    const got = await readFile(join(a, "requirements.md"), "utf8");
    expect(got).toBe(await readFile(join(b, "requirements.md"), "utf8"));
    await req(a, "z");
    await req(b, "z");
    await writeSpec(a, ["R4"]);
    execFileSync("python3", [PY, "--init", b, "spec-write", "R4"], { encoding: "utf8" });
    expect(await readFile(join(a, "requirements.md"), "utf8")).toBe(await readFile(join(b, "requirements.md"), "utf8"));
  });
});
