import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addItem, loadItems } from "../../src/store/imports.mjs";
import { decide, defer, recordVerdict, verifyBatch } from "../../src/store/verify.mjs";
import { loadTickets } from "../../src/store/tickets.mjs";
import { getStatus } from "../../src/store/status.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";

const FIXTURE = process.env.SDDFLOW_FIXTURE;
const mk = async () => mkdtemp(join(tmpdir(), "ver-"));
const it0 = { text: "t", date: "2026-02-03", source: "old/t.md", commit: "abc1234" };
const pt = (status = "open", date = "2026-02-03") =>
  ({ ...it0, kind: "point", status, date });
const cr = (status = "open") => ({ ...it0, kind: "criterion", status });

describe("verify", () => {
  it("verifyBatch lists only imported-unverified ids in file order, done points last (newest first)", async () => {
    const d = await mk();
    await addItem(d, pt("done", "2026-01-01")); // P1
    await addItem(d, cr()); // C1
    await addItem(d, pt("done", "2026-03-01")); // P2
    await addItem(d, pt("open")); // P3
    await addItem(d, cr()); // C2
    await recordVerdict(d, "C1", "unknowable", "");
    expect(await verifyBatch(d, 10)).toEqual(["P3", "C2", "P2", "P1"]);
    expect(await verifyBatch(d, 2)).toEqual(["P3", "C2"]);
    await expect(verifyBatch(d, 0)).rejects.toThrow("n must be a positive integer");
  });

  it("recordVerdict confirmed without file:line evidence throws", async () => {
    const d = await mk();
    await addItem(d, cr());
    for (const ev of ["", "nofile", "a.py:0", "a.py:5-3", "a b:1"]) {
      await expect(recordVerdict(d, "C1", "confirmed", ev)).rejects.toThrow("evidence");
      await expect(recordVerdict(d, "C1", "contradicted", ev)).rejects.toThrow("evidence");
    }
    expect((await loadItems(d))[0]?.state).toBe("imported-unverified");
  });

  it("recordVerdict unknowable without evidence succeeds", async () => {
    const d = await mk();
    await addItem(d, cr());
    await recordVerdict(d, "C1", "unknowable", "");
    const i = (await loadItems(d))[0];
    expect(i).toMatchObject({ state: "unknowable", evidence: "" });
    const m = await readMemlog(d);
    expect(m.at(-1)?.text).toBe("Unknown: C1 cannot be settled from the code");
  });

  it("confirmed criterion writes the Verified note then a requirement; a second verdict is refused", async () => {
    const d = await mk();
    await addItem(d, cr());
    await recordVerdict(d, "C1", "confirmed", "src/a.ts:10-12");
    const m = await readMemlog(d);
    expect(m.slice(-2).map((e) => [e.type, e.text, e.date])).toEqual([
      ["note", "Verified: C1 at src/a.ts:10-12", expect.any(String)],
      ["requirement", "t", "2026-02-03"],
    ]);
    await expect(recordVerdict(d, "C1", "unknowable", "")).rejects.toThrow("already verified");
    await expect(recordVerdict(d, "C9", "unknowable", "")).rejects.toThrow("unknown id");
    await expect(recordVerdict(d, "C1", "maybe", "")).rejects.toThrow("verdict");
  });

  it("confirmed done point is built and its unknown cleared; contradicted sets the conflict", async () => {
    const d = await mk();
    await addItem(d, pt("done"));
    await addItem(d, pt("open"));
    await recordVerdict(d, "P1", "confirmed", "a.ts:1");
    expect(await getStatus(d, "P1")).toBe("built");
    expect((await loadTickets(d))[0]?.unknown).toBe("");
    await recordVerdict(d, "P2", "contradicted", "b.ts:2");
    expect((await loadTickets(d))[1]?.unknown).toBe("Source conflict: contradicted at b.ts:2");
    expect((await readMemlog(d)).at(-1)?.text).toBe("Source conflict: P2 contradicted at b.ts:2");
  });

  it("a point without a ticket row is refused before any write", async () => {
    const d = await mk();
    await addItem(d, pt("open"));
    await writeFile(join(d, "tickets", "tickets.toml"), "ticket = []\n");
    const before = await readFile(join(d, ".memlog.md"), "utf8");
    await expect(recordVerdict(d, "P1", "unknowable", "")).rejects.toThrow("no ticket row");
    expect(await readFile(join(d, ".memlog.md"), "utf8")).toBe(before);
  });

  it("decide and defer only record: memlog entries, state unchanged, ruling derived", async () => {
    const d = await mk();
    await addItem(d, cr());
    await addItem(d, cr());
    await expect(decide(d, "C1", "x")).rejects.toThrow("not open");
    await recordVerdict(d, "C1", "unknowable", "");
    await recordVerdict(d, "C2", "contradicted", "a.ts:3");
    await expect(decide(d, "C1", "  ")).rejects.toThrow("text");
    await decide(d, "C1", "Keep it | as is");
    let e = (await readMemlog(d)).at(-1);
    expect([e?.type, e?.text, e?.source]).toEqual(["decision", "Decision: C1: Keep it | as is", "old/t.md"]);
    await defer(d, "C2");
    e = (await readMemlog(d)).at(-1);
    expect([e?.type, e?.text]).toEqual(["note", "Deferred: C2"]);
    const items = await loadItems(d);
    expect(items.map((i) => [i.state, i.ruling])).toEqual([["unknowable", "Keep it | as is"], ["contradicted", ""]]);
    await expect(defer(d, "C9")).rejects.toThrow("unknown id");
  });

  it("decide refuses a point", async () => {
    const d = await mk();
    await addItem(d, pt("open"));
    await expect(decide(d, "P1", "x")).rejects.toThrow("not a criterion");
  });

  it.skipIf(!FIXTURE)("fixture: verifyBatch on a copy returns the 75 unverified ids", async () => {
    const d = await mk();
    await cp(join(FIXTURE, "imports.toml"), join(d, "imports.toml"));
    expect(await verifyBatch(d, 1000)).toHaveLength(75);
  });
});
