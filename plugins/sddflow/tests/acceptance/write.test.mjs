import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "../helpers/expect.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { addItem, loadItems, readItems, stripPrefix } from "../../src/store/imports.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { closeCheck, confirmCriterion, confirmInitiative, linkTicket } from "../../src/actions/signoff.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { recordRun } from "../server/check-run.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { parseToml } from "../../src/store/toml.mjs";
import { seen } from "../server/seen.mjs";

const FIXTURE = process.env.SDDFLOW_FIXTURE;
const EVIDENCE = /^[^\s:]+:[1-9][0-9]*(?:-[1-9][0-9]*)?$/;
const FIELDS = ["id", "kind", "text", "status", "date", "source", "commit"];

/** The original items as parsed from the fixture's imports.toml, without state, evidence and ruling. */
async function originalItems() {
  const data = parseToml(await readFile(join(FIXTURE, "imports.toml"), "utf8"));
  return (data.item).map((r) => Object.fromEntries(FIELDS.map((k) => [k, r[k]])));
}

/** Calls the verify role's tools in order, as the run's agent would, and returns what each answered. */
async function play(initDir, script) {
  const tools = buildTools({ initDir }).verify;
  const out = [];
  for (const call of script) {
    const t = tools.find((x) => x.name === call.tool);
    if (!t) throw new Error(`no tool ${call.tool}`);
    out.push({ tool: call.tool, result: await t.run(call.input) });
  }
  return out;
}

const pick = (i) => Object.fromEntries(FIELDS.map((k) => [k, i[k]]));

describe.skipIf(!FIXTURE)("write acceptance", () => {
  const dirs = [];
  afterAll(async () => {
    for (const d of dirs) await rm(d, { recursive: true, force: true });
  });

  it.skip("demo is recreated (skipped: old-format fixture; yaml import is off until phase 2)", { timeout: 60_000 }, async () => {
    const original = await originalItems();
    expect(original).toHaveLength(83);

    const root = await mkdtemp(join(tmpdir(), "ms-write-"));
    dirs.push(root);
    const { dir } = await initInitiative(root, "demo");

    // Deterministic import: no engine involved.
    for (const o of original) {
      const added = await addItem(dir, { kind: o.kind, text: o.text, status: o.status, date: o.date, source: o.source, commit: o.commit });
      expect(added.id).toBe(o.id);
    }

    const raw = parseToml(await readFile(join(dir, "imports.toml"), "utf8"));
    const rebuilt = (raw.item).map(pick);
    expect(rebuilt).toHaveLength(original.length);
    // Field by field: every one of the 83 items must match, not only the counts.
    // The one deliberate difference: addItem drops a leading tracker id ("AC-17: "), as the plugin importer does,
    // and the fixture was written before that rule, so its criteria keep the prefix. Expected text = stripPrefix(original).
    const expected = original.map((o) => ({ ...o, text: stripPrefix(o.text) }));
    expect(expected.some((e, n) => e.text !== original[n]?.text)).toBe(true);
    const diffs = expected.flatMap((o, n) => FIELDS.filter((k) => rebuilt[n]?.[k] !== o[k]).map((k) => `${o.id}.${k}`));
    expect(diffs).toEqual([]);
    expect((await readItems(dir)).every((i) => i.state === "imported-unverified" && i.evidence === "")).toBe(true);

    // Gate order: holes closed and every Criterion served by a ticket, then a checker run, then the initiative,
    // and only then each Criterion (points count as Criteria). Each has an open hole at first, so the scripted
    // confirmCriterion must refuse until the check is closed.
    for (const [n, o] of original.entries()) {
      const k = `K${n + 1}`;
      await mutateModel(dir, (m) => void m.checks.push({ id: k, kind: "hole", text: "nothing covers this yet", refs: [o.id], status: "open", closedReason: "" }));
      await expect(confirmCriterion(dir, { id: o.id })).rejects.toThrow(/open hole/);
      await closeCheck(dir, { id: k, reason: "the code covers it" });
      // A point already has its ticket (same id); a criterion gets one.
      const t = o.kind === "point" ? o.id : await addTicket(dir, { title: `serves ${o.id}`, type: "story", description: "", verify: "check", unknown: "" });
      await linkTicket(dir, { ticket: t, criterion: o.id });
    }
    await expect(confirmCriterion(dir, { id: (original[0]).id })).rejects.toThrow(/initiative is not ready yet/);
    await recordRun(dir);
    await confirmInitiative(dir, await seen(dir));
    for (const o of original) await confirmCriterion(dir, { id: o.id });
    const model = await loadModel(dir);
    expect(model.confirmations.filter((c) => c.kind === "criterion").map((c) => c.id).sort()).toEqual(original.map((o) => o.id).sort());
    expect(model.checks.every((c) => c.status === "closed")).toBe(true);
    const snap = await loadSnapshot(dir);
    expect(Object.values(snap.view.codeOf).sort()).toEqual(original.map((_, n) => `C${n + 1}`).sort());
    expect(model.confirmations.some((c) => c.kind === "initiative")).toBe(true);

    // Evidence must resolve: real files in the project root, each cited line within the file.
    await mkdir(join(root, "src"), { recursive: true });
    for (let n = 0; n < original.length; n++) await writeFile(join(root, "src", `file${n}.ts`), Array.from({ length: n + 2 }, (_, k) => `// line ${k + 1}`).join("\n") + "\n");

    // Verify: a script records a verdict per item through the verify role's real tools. Agents name items by code, and
    // in this data a code can equal another item's stored id (point P1 is C1, criterion C1 is C61), so the script uses the codes.
    const script = [{ tool: "list_unverified", input: { n: 200 } }];
    original.forEach((o, n) => {
      script.push({ tool: "record_verdict", input: { id: snap.view.codeOf[o.id], verdict: "confirmed", evidence: `src/file${n}.ts:${n + 1}` } });
    });
    const results = await play(dir, script);
    const verdicts = results.filter((r) => r.tool === "record_verdict");
    expect(verdicts).toHaveLength(original.length);
    for (const v of verdicts) expect(v.result).toEqual({ ok: true });

    const after = await loadItems(dir);
    expect(after).toHaveLength(83);
    for (const i of after) {
      expect(i.state).toBe("confirmed");
      expect(i.evidence).toMatch(EVIDENCE);
      const at = /^(.+):([0-9]+)(?:-([0-9]+))?$/.exec(i.evidence);
      const lines = (await readFile(join(root, at[1]), "utf8")).split("\n").length - 1;
      expect(Number(at[3] ?? at[2])).toBeLessThanOrEqual(lines);
    }
    // Verdicts change state and evidence only.
    expect(after.map(pick)).toEqual(expected);
  });

  it("the tools refuse a verdict before the initiative is confirmed", async () => {
    const root = await mkdtemp(join(tmpdir(), "ms-write-lock-"));
    dirs.push(root);
    const { dir } = await initInitiative(root, "demo");
    const o = (await originalItems())[0];
    await addItem(dir, { kind: o.kind, text: o.text, status: o.status, date: o.date, source: o.source, commit: o.commit });
    const results = await play(dir, [{ tool: "record_verdict", input: { id: o.id, verdict: "confirmed", evidence: "a.ts:1" } }]);
    expect(results[0]?.result).toMatchObject({ ok: false, locked: true });
    expect((await loadItems(dir))[0]?.state).toBe("imported-unverified");
  });
});
