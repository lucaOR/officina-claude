import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { archivePath, archiveStamp, moveToArchive, slugOf } from "../../src/store/archive.mjs";
import { tempDir } from "../helpers/tmp.mjs";

describe("archive", () => {
  let src;
  let dest;
  beforeEach(() => {
    const root = tempDir("archive-");
    src = join(root, "initiative-x");
    dest = join(root, "archive", "initiatives", "x-1");
    mkdirSync(join(src, "epics", "E1"), { recursive: true });
    writeFileSync(join(src, "a.txt"), "a");
    writeFileSync(join(src, ".sddflow.lock"), "");
    writeFileSync(join(src, "epics", "E1", ".sddflow.lock"), "");
    writeFileSync(join(src, "epics", "E1", "epic.toml"), 'title = "E"\n');
  });

  it("stamps a time with no colon or dot", () => {
    expect(archiveStamp(Date.parse("2026-12-05T10:11:12.345Z"))).toBe("2026-12-05T10-11-12-345Z");
  });
  it("takes the slug from an initiative folder", () => {
    expect(slugOf("/p/.claude/sddflow/initiative-pay-ments")).toBe("pay-ments");
  });
  it("builds the archive path", () => {
    expect(archivePath("/s", "epics", "E1-x")).toBe(join("/s", "archive", "epics", "E1-x"));
  });
  it("moves a folder and drops the lock files that moved with it", async () => {
    await moveToArchive(src, dest);
    expect(existsSync(src)).toBe(false);
    expect(readFileSync(join(dest, "a.txt"), "utf8")).toBe("a");
    expect(existsSync(join(dest, ".sddflow.lock"))).toBe(false);
    expect(existsSync(join(dest, "epics", "E1", ".sddflow.lock"))).toBe(false);
  });
  it("copies then removes when rename fails with EXDEV", async () => {
    const exdev = async () => { throw Object.assign(new Error("cross-device"), { code: "EXDEV" }); };
    await moveToArchive(src, dest, exdev);
    expect(existsSync(src)).toBe(false);
    expect(readFileSync(join(dest, "epics", "E1", "epic.toml"), "utf8")).toBe('title = "E"\n');
    expect(existsSync(join(dest, ".sddflow.lock"))).toBe(false);
  });
  // An unreadable file (mode 000) needs POSIX modes: Windows has none, and root reads it anyway.
  it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("removes the partial copy when the EXDEV copy fails part way", async () => {
    const exdev = async () => { throw Object.assign(new Error("cross-device"), { code: "EXDEV" }); };
    writeFileSync(join(src, "z-unreadable.txt"), "z");
    chmodSync(join(src, "z-unreadable.txt"), 0o000);
    await expect(moveToArchive(src, dest, exdev)).rejects.toThrow();
    expect(existsSync(dest)).toBe(false);
    expect(readFileSync(join(src, "a.txt"), "utf8")).toBe("a");
    chmodSync(join(src, "z-unreadable.txt"), 0o600);
  });
  it("refuses a destination that exists and leaves the source", async () => {
    mkdirSync(dest, { recursive: true });
    await expect(moveToArchive(src, dest)).rejects.toThrow();
    expect(existsSync(src)).toBe(true);
  });
});
