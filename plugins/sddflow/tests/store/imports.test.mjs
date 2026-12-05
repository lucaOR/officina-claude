import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addItem, editItemText, loadItems, removeItem, rewriteItems } from "../../src/store/imports.mjs";
import { loadTickets } from "../../src/store/tickets.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";

const SYNTH = join(import.meta.dirname, "..", "fixtures", "synthetic");
const FIXTURE = process.env.SDDFLOW_FIXTURE;
const PY = process.env.SDDFLOW_PY;

async function synth() {
  const d = join(await mkdtemp(join(tmpdir(), "imp-")), "initiative-synthetic");
  await cp(SYNTH, d, { recursive: true });
  return join(d, "epics", "E1");
}
async function empty() {
  return mkdtemp(join(tmpdir(), "imp-e-"));
}
const base = { kind: "point", text: "AC-4: Export is slow", status: "done", date: "2026-02-03", source: "notes/a.yaml", commit: "abc1234" };

describe("imports", () => {
  it("addItem then loadItems round-trips and imports.toml re-serialises byte-identical to the plugin's format", async () => {
    const d = await empty();
    const p = await addItem(d, base);
    expect(p).toMatchObject({ id: "P1", text: "Export is slow", state: "imported-unverified", evidence: "", ruling: "" });
    const c = await addItem(d, { ...base, kind: "criterion", text: 'say "hi" \\ | x', status: "open" });
    expect(c.id).toBe("C1");
    expect(await loadItems(d)).toEqual([p, c]);
    const raw = await readFile(join(d, "imports.toml"), "utf8");
    expect(raw).toBe(
      '[[item]]\nid = "P1"\nkind = "point"\ntext = "Export is slow"\nstatus = "done"\ndate = "2026-02-03"\n' +
        'source = "notes/a.yaml"\ncommit = "abc1234"\nstate = "imported-unverified"\nevidence = ""\n\n' +
        '[[item]]\nid = "C1"\nkind = "criterion"\ntext = "say \\"hi\\" \\\\ | x"\nstatus = "open"\ndate = "2026-02-03"\n' +
        'source = "notes/a.yaml"\ncommit = "abc1234"\nstate = "imported-unverified"\nevidence = ""\n',
    );
    const tk = (await loadTickets(d)).find((t) => t.id === "P1");
    expect(tk).toMatchObject({ type: "story", title: "Export is slow", verify: "imported: check against the code", unknown: "imported, unverified" });
    expect((await readMemlog(d))[0]).toMatchObject({
      type: "note", date: "2026-02-03", source: "notes/a.yaml",
      text: "imported P1 (point, was done, dated 2026-02-03) from commit abc1234",
    });
  });

  it("point numbering also counts existing P tickets and rejects bad input", async () => {
    const d = await synth();
    const before = await loadItems(d);
    const tickets = await loadTickets(d);
    const maxT = Math.max(0, ...tickets.map((t) => /^P(\d+)$/.exec(t.id)?.[1] ? Number(t.id.slice(1)) : 0));
    const maxI = Math.max(0, ...before.filter((i) => i.kind === "point").map((i) => Number(i.id.slice(1))));
    const it = await addItem(d, base);
    expect(it.id).toBe(`P${Math.max(maxT, maxI) + 1}`);
    await expect(addItem(d, { ...base, date: "2026-02-30" })).rejects.toThrow("date");
    await expect(addItem(d, { ...base, commit: "ABC1234" })).rejects.toThrow("commit");
    await expect(addItem(d, { ...base, kind: "x" })).rejects.toThrow("kind");
    await expect(addItem(d, { ...base, status: "x" })).rejects.toThrow("status");
    await expect(addItem(d, { ...base, text: "" })).rejects.toThrow("text");
    await expect(addItem(d, { ...base, source: "" })).rejects.toThrow("source");
  });

  it("concurrent addItem calls get distinct ids", async () => {
    const d = await empty();
    const r = await Promise.all([1, 2, 3, 4].map(() => addItem(d, { ...base, kind: "criterion" })));
    expect(new Set(r.map((i) => i.id)).size).toBe(4);
    expect((await loadItems(d)).map((i) => i.id).sort()).toEqual(["C1", "C2", "C3", "C4"]);
  });

  it("loadItems rejects a corrupt file with the imports token", async () => {
    const d = await empty();
    await writeFile(join(d, "imports.toml"), "not [ toml");
    await expect(loadItems(d)).rejects.toThrow("imports");
  });

  it.skipIf(!FIXTURE)("loadItems on the fixture counts 83 items, 4 confirmed, 4 contradicted", async () => {
    const it = await loadItems(FIXTURE);
    expect(it).toHaveLength(83);
    expect(it.filter((i) => i.state === "confirmed")).toHaveLength(4);
    expect(it.filter((i) => i.state === "contradicted")).toHaveLength(4);
  });

  it.skipIf(!FIXTURE)("a copy of the fixture's imports.toml re-serialises byte-identical after a no-op rewrite", async () => {
    const d = await mkdtemp(join(tmpdir(), "imp-fx-"));
    await cp(join(FIXTURE, "imports.toml"), join(d, "imports.toml"));
    await cp(join(FIXTURE, "tickets"), join(d, "tickets"), { recursive: true });
    const { rewriteItems } = await import("../../src/store/imports.mjs");
    await rewriteItems(d, (items) => items);
    expect(await readFile(join(d, "imports.toml"), "utf8")).toBe(await readFile(join(FIXTURE, "imports.toml"), "utf8"));
  });

  it.skipIf(!PY)("matches the plugin: same imports.toml and memlog bytes after an import", async () => {
    const a = await empty();
    const b = await empty();
    for (const d of [a, b]) await writeFile(join(d, ".memlog.md"), "");
    await addItem(a, base);
    execFileSync("python3", [PY, "--init", b, "import", "point", base.text, "--status", base.status, "--date", base.date, "--source", base.source, "--commit", base.commit], { encoding: "utf8" });
    expect(await readFile(join(a, "imports.toml"), "utf8")).toBe(await readFile(join(b, "imports.toml"), "utf8"));
    expect(await readFile(join(a, ".memlog.md"), "utf8")).toBe(await readFile(join(b, ".memlog.md"), "utf8"));
    expect(await readFile(join(a, "tickets", "tickets.toml"), "utf8")).toBe(await readFile(join(b, "tickets", "tickets.toml"), "utf8"));
  });

  it("editItemText changes only the text of a stored item and keeps the other keys", async () => {
    const d = await mkdtemp(join(tmpdir(), "edit-"));
    await writeFile(join(d, ".memlog.md"), "");
    await addItem(d, { kind: "criterion", text: "old", status: "open", date: "2026-02-03", source: "manual", commit: "0000000" });
    await addItem(d, { kind: "criterion", text: "other", status: "open", date: "2026-02-03", source: "manual", commit: "0000000" });
    await editItemText(d, "C1", "new text");
    const items = await loadItems(d);
    expect(items.map((i) => [i.id, i.text, i.source, i.state])).toEqual([["C1", "new text", "manual", "imported-unverified"], ["C2", "other", "manual", "imported-unverified"]]);
    await expect(editItemText(d, "C9", "x")).rejects.toThrow(/no such item/);
    await expect(editItemText(d, "C1", "")).rejects.toThrow(/text/);
  });
});

describe("removing items", () => {
  const crit = { kind: "criterion", text: "x", status: "open", date: "2026-02-03", source: "manual", commit: "0000000" };
  async function made(...texts) {
    const d = await mkdtemp(join(tmpdir(), "rm-"));
    await writeFile(join(d, ".memlog.md"), "");
    for (const text of texts) await addItem(d, { ...crit, text });
    return d;
  }

  it("removeItem drops one row, keeps the others and logs the removal", async () => {
    const d = await made("a", "b", "c");
    const gone = await removeItem(d, "C2", "2026-02-04");
    expect(gone.text).toBe("b");
    expect((await loadItems(d)).map((i) => [i.id, i.text])).toEqual([["C1", "a"], ["C3", "c"]]);
    expect((await readMemlog(d)).at(-1)).toMatchObject({ type: "note", source: "manual", text: "removed C2 (criterion) by hand, dated 2026-02-04" });
  });

  it("removeItem refuses an unknown id and writes nothing", async () => {
    const d = await made("a");
    await expect(removeItem(d, "C9", "2026-02-04")).rejects.toThrow("no such item C9");
    expect((await loadItems(d)).length).toBe(1);
    expect((await readMemlog(d)).length).toBe(1);
  });

  it("addItem never reissues a removed id", async () => {
    const d = await made("a", "b");
    await removeItem(d, "C2", "2026-02-04");
    expect((await addItem(d, crit)).id).toBe("C3");
  });

  it("addItem skips an id the memlog says was added, even when imports.toml no longer lists it", async () => {
    const d = await made("a", "b", "c");
    await rewriteItems(d, (xs) => xs.filter((x) => x.id !== "C3")); // a hand edit with no removal note
    expect((await addItem(d, crit)).id).toBe("C4");
  });
});
