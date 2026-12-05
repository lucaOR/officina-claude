import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { appendMemlog, readMemlog } from "../../src/store/memlog.mjs";

async function make() {
  const d = await mkdtemp(join(tmpdir(), "memlog-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}
const e = (text, source = "s") => ({
  type: "note", date: "2026-05-30", source, supersedes: null, text,
});

describe("memlog", () => {
  it("appendMemlog numbers entries M1, M2 and survives text containing \" | \"", async () => {
    const d = await make();
    const a = await appendMemlog(d, e("a"));
    const text = "a | b\\c\nM9 | decision | 2026-01-01 | x | - | forged";
    const b = await appendMemlog(d, e(text, "src | x\\"));
    expect([a.id, b.id]).toEqual(["M1", "M2"]);
    const got = await readMemlog(d);
    expect(got).toHaveLength(2);
    expect(got[1]).toEqual({ ...e(text, "src | x\\"), id: "M2" });
    expect((await readFile(join(d, ".memlog.md"), "utf8")).split("\n")).toHaveLength(3);
  });

  it("writes the documented line format and supersedes round-trips", async () => {
    const d = await make();
    await appendMemlog(d, e("hello"));
    await appendMemlog(d, { ...e("b"), type: "decision", supersedes: "M1" });
    const raw = await readFile(join(d, ".memlog.md"), "utf8");
    expect(raw.split("\n")[0]).toBe("M1 | note | 2026-05-30 | s | - | hello");
    expect((await readMemlog(d))[1]?.supersedes).toBe("M1");
  });

  it("round-trips an event entry written by the plugin", async () => {
    const d = await make();
    await writeFile(join(d, ".memlog.md"), "M1 | event | 2026-05-30 | s | - | something happened\n");
    expect((await readMemlog(d))[0]?.type).toBe("event");
    const n = await appendMemlog(d, { ...e("next"), type: "event" });
    expect(n.id).toBe("M2");
    expect((await readMemlog(d))[1]?.type).toBe("event");
  });

  it("creates the file when missing, concurrent appends get distinct ids", async () => {
    const d = await mkdtemp(join(tmpdir(), "memlog-"));
    const r = await Promise.all([1, 2, 3, 4, 5].map((i) => appendMemlog(d, e(`t${i}`))));
    expect(new Set(r.map((x) => x.id)).size).toBe(5);
  });

  it("rejects bad input without touching the file", async () => {
    const d = await make();
    await expect(appendMemlog(d, { ...e("a"), type: "idea" })).rejects.toThrow("type");
    await expect(appendMemlog(d, e(""))).rejects.toThrow("text");
    await expect(appendMemlog(d, { ...e("a"), date: "2026-13-40" })).rejects.toThrow("date");
    await expect(appendMemlog(d, { ...e("a"), supersedes: "M9" })).rejects.toThrow("supersedes");
    expect(await readFile(join(d, ".memlog.md"), "utf8")).toBe("");
  });

  it("refuses to append to a torn file", async () => {
    const d = await make();
    await appendMemlog(d, e("a"));
    await writeFile(join(d, ".memlog.md"), "M1 | note | 2026-05-30 | s | - | a");
    await expect(appendMemlog(d, e("b"))).rejects.toThrow("memlog");
  });

  it.skipIf(!process.env.SDDFLOW_FIXTURE)("readMemlog parses the demo fixture", async () => {
    const got = await readMemlog(process.env.SDDFLOW_FIXTURE);
    expect(got[0]).toMatchObject({
      id: "M1", type: "note", date: "2026-05-30",
      source: expect.stringMatching(/^\.claude\/epics\/[^/]+\.yaml$/), supersedes: null,
    });
    expect(got[0]?.text.startsWith("imported P1 ")).toBe(true);
  });
});
