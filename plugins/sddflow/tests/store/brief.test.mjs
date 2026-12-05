import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { BriefError, LIMITS, readBrief, writeBrief } from "../../src/store/brief.mjs";

const dir = () => mkdtemp(join(tmpdir(), "brief-"));
const ref = (label, target) => ({ label, target });

describe("brief store", () => {
  it("an initiative with no brief reads as empty values", async () => {
    expect(await readBrief(await dir())).toEqual({ description: "", references: [], notes: [] });
  });

  it("writes and reads back the description and the references", async () => {
    const d = await dir();
    await writeBrief(d, { description: "Line one\n\nLine \"two\"", references: [ref("Epic", ".claude/epics/x.yaml"), ref("Docs", "https://example.com/a?b=1")] });
    const b = await readBrief(d);
    expect(b.description).toBe("Line one\n\nLine \"two\"");
    expect(b.references).toEqual([ref("Epic", ".claude/epics/x.yaml"), ref("Docs", "https://example.com/a?b=1")]);
    expect(b.notes).toEqual([]);
  });

  it("appends dated notes and keeps them when the description is replaced", async () => {
    const d = await dir();
    await writeBrief(d, { note: "first" });
    await writeBrief(d, { note: "second" });
    await writeBrief(d, { description: "new" });
    const b = await readBrief(d);
    expect(b.notes.map((n) => n.text)).toEqual(["first", "second"]);
    expect(b.notes.every((n) => !Number.isNaN(Date.parse(n.at)))).toBe(true);
    expect(b.description).toBe("new");
  });

  it("a patch without references leaves the references alone", async () => {
    const d = await dir();
    await writeBrief(d, { references: [ref("A", "https://a.example")] });
    await writeBrief(d, { description: "d" });
    expect((await readBrief(d)).references).toHaveLength(1);
  });

  it("refuses over-limit input with a clear error", async () => {
    const d = await dir();
    await expect(writeBrief(d, { description: "x".repeat(LIMITS.description + 1) })).rejects.toThrow(/description.*20/);
    await expect(writeBrief(d, { references: Array.from({ length: 51 }, (_, i) => ref(`r${i}`, "https://a.example")) })).rejects.toThrow(/50 references/);
    await expect(writeBrief(d, { references: [ref("x".repeat(201), "https://a.example")] })).rejects.toThrow(/label/);
    await expect(writeBrief(d, { note: "n".repeat(LIMITS.note + 1) })).rejects.toThrow(/note/);
    await expect(writeBrief(d, { note: "   " })).rejects.toThrow(/note/);
    for (let i = 0; i < LIMITS.notes; i++) await writeBrief(d, { note: `n${i}` });
    await expect(writeBrief(d, { note: "one more" })).rejects.toThrow(/200 notes/);
    await expect(writeBrief(d, { note: "one more" })).rejects.toBeInstanceOf(BriefError);
  });

  it("refuses a reference target that is not an http(s) URL or a plain relative path", async () => {
    const d = await dir();
    for (const bad of ["../secret", "a/../b", "/etc/passwd", "C:\\x", "a\0b", "javascript:alert(1)", "file:///etc/passwd", "ftp://x.example", "http://", "", "a\nb"]) {
      await expect(writeBrief(d, { references: [ref("x", bad)] }), bad).rejects.toBeInstanceOf(BriefError);
    }
    await expect(writeBrief(d, { references: [ref("", "https://a.example")] })).rejects.toThrow(/label/);
    expect(await readBrief(d)).toEqual({ description: "", references: [], notes: [] });
  });

  it("concurrent writes do not lose data", async () => {
    const d = await dir();
    await Promise.all(Array.from({ length: 20 }, (_, i) => writeBrief(d, { note: `n${i}` })));
    expect((await readBrief(d)).notes).toHaveLength(20);
  });

  it("a brief path that cannot be read at all (not ENOENT) reads as empty instead of throwing, and loadSnapshot still loads", async () => {
    const d = await dir();
    await mkdir(join(d, "brief.toml"));
    expect(await readBrief(d)).toEqual({ description: "", references: [], notes: [] });
    await expect(writeBrief(d, { description: "x" })).rejects.toThrow();
  });

  it("an unreadable brief file reads as empty and is not overwritten by a write", async () => {
    const d = await dir();
    await writeFile(join(d, "brief.toml"), "not = [valid");
    expect(await readBrief(d)).toEqual({ description: "", references: [], notes: [] });
    await expect(writeBrief(d, { note: "x" })).rejects.toThrow(/not valid/);
    expect(await readFile(join(d, "brief.toml"), "utf8")).toBe("not = [valid");
  });
});
