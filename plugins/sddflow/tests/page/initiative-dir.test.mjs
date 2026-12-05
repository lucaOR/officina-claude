import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { folderOf, resolveInitiativeDir } from "../../src/page/initiative-dir.mjs";

const tmp = (p) => mkdtemp(join(tmpdir(), p));

describe("resolveInitiativeDir", () => {
  it("rejects bad slugs and symlink escapes", async () => {
    const root = await tmp("proj-");
    const base = join(root, ".claude", "sddflow");
    await mkdir(join(base, "initiative-ok"), { recursive: true });
    expect(await resolveInitiativeDir(root, "ok")).toBe(join(base, "initiative-ok"));
    for (const bad of ["../x", "a/b", "A", "", "..", "a b", "a.b"]) {
      await expect(resolveInitiativeDir(root, bad)).rejects.toMatchObject({ status: 400 });
    }
    const outside = await tmp("outside-");
    await symlink(outside, join(base, "initiative-esc"));
    await expect(resolveInitiativeDir(root, "esc")).rejects.toMatchObject({ status: 403 });
    await expect(resolveInitiativeDir(root, "missing")).rejects.toMatchObject({ status: 404 });
  });

  it("refuses an initiative that is a file", async () => {
    const root = await tmp("proj-");
    const base = join(root, ".claude", "sddflow");
    await mkdir(base, { recursive: true });
    await writeFile(join(base, "initiative-f"), "x");
    await expect(resolveInitiativeDir(root, "f")).rejects.toMatchObject({ status: 400 });
  });
});

describe("folderOf", () => {
  it("refuses an old-format initiative, a bad epic and an unknown epic", async () => {
    const root = await tmp("proj-");
    const init = join(root, ".claude", "sddflow", "initiative-a");
    await mkdir(init, { recursive: true });
    await writeFile(join(init, ".memlog.md"), "");
    await writeFile(join(init, "model.toml"), "format = 2\n");
    expect(await folderOf(root, "a", null)).toBe(init);
    await expect(folderOf(root, "a", "../x")).rejects.toMatchObject({ status: 400 });
    await expect(folderOf(root, "a", "E1")).rejects.toMatchObject({ status: 404 });
  });
});
