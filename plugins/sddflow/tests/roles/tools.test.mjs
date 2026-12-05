import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { schemaOf } from "../../src/actions/check.mjs";
import { loadFindings } from "../../src/store/findings.mjs";
import { writeBrief } from "../../src/store/brief.mjs";

const dir = async () => {
  const d = await mkdtemp(join(tmpdir(), "roletools-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
};
const named = (tools, name) => tools.find((t) => t.name === name);

describe("role tools on check.ts", () => {
  it("every tool's input has an object schema", async () => {
    const all = Object.values(buildTools({ initDir: await dir() })).flat();
    expect(all.length).toBeGreaterThan(10);
    for (const t of all) expect(schemaOf(t.input), t.name).toMatchObject({ type: "object" });
  });

  it("add_ticket requires title and type", async () => {
    const t = named(buildTools({ initDir: await dir() }).tickets, "add_ticket");
    expect((schemaOf(t.input)).required).toEqual(["title", "type"]);
  });

  it("an invalid input answers with the first issue as <path>: <why>", async () => {
    const t = named(buildTools({ initDir: await dir() }).tickets, "add_ticket");
    expect(await t.run({ type: "story" })).toEqual({ ok: false, error: "title: expected a string" });
  });

  it("an unknown key is accepted and dropped", async () => {
    const d = await dir();
    await writeBrief(d, { description: "d" });
    const t = named(buildTools({ initDir: d }).clarifier, "add_finding");
    const r = (await t.run({ kind: "gap", text: "x", extra: "y" }));
    expect(r.ok).toBe(true);
    const [f] = await loadFindings(d);
    expect(f).not.toHaveProperty("extra");
  });

  it("the findings cap lives in the counters and survives a rebuild", async () => {
    const d = await dir();
    await writeBrief(d, { description: "d" });
    const counters = { findings: 0, checks: 0 };
    const file = (tools) => named(tools.clarifier, "add_finding").run({ kind: "gap", text: "x" });
    const first = buildTools({ initDir: d, counters });
    for (let n = 0; n < 3; n++) expect(await file(first)).toMatchObject({ ok: true });
    expect(counters).toEqual({ findings: 3, checks: 0 });
    const refusal = { ok: false, error: "a review files at most 3 findings and this run has filed 3: file no more" };
    expect(await file(first)).toEqual(refusal);
    expect(await file(buildTools({ initDir: d, counters }))).toEqual(refusal);
  });
});
