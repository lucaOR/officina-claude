import { mkdir, mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { createEpic, listEpics, renameEpic } from "../../src/store/epics.mjs";
import { withInitiativeLock } from "../../src/store/fsx.mjs";
import { initInitiative, isOldFormat } from "../../src/store/initiative.mjs";
import { mutateModel } from "../../src/store/model.mjs";
import { epicDir, scopeOf, withScopeLock } from "../../src/store/scope.mjs";
import { parseToml } from "../../src/store/toml.mjs";

async function project() {
  const root = await mkdtemp(join(tmpdir(), "epics-"));
  return (await initInitiative(root, "a")).dir;
}

describe("epic store", () => {
  it("scopeOf tells an epic folder from an initiative folder", async () => {
    const init = await project();
    expect(scopeOf(join(init, "epics", "E2"))).toEqual({
      level: "epic", initDir: init, epic: "E2", epicDir: join(init, "epics", "E2"),
    });
    expect(scopeOf(init)).toEqual({ level: "initiative", initDir: init });
    expect(scopeOf(join(init, "epics", "X2")).level).toBe("initiative");
  });

  it("createEpic numbers epics and listEpics lists them in numeric order", async () => {
    const init = await project();
    for (let i = 0; i < 10; i++) await createEpic(init, i === 0 ? "Import" : `Epic ${i + 1}`);
    expect((await listEpics(init)).map((e) => e.id).slice(-2)).toEqual(["E9", "E10"]);
    expect(parseToml(await readFile(join(epicDir(init, "E1"), "epic.toml"), "utf8"))).toEqual({ title: "Import" });
    expect((await stat(join(epicDir(init, "E1"), ".memlog.md"))).isFile()).toBe(true);
  });

  it("a hand-made E3 folder without epic.toml is not listed and its code is not reused", async () => {
    const init = await project();
    await createEpic(init, "One");
    await createEpic(init, "Two");
    await mkdir(epicDir(init, "E3"), { recursive: true });
    expect(await createEpic(init, "Auth")).toEqual({ id: "E4", title: "Auth" });
    expect((await listEpics(init)).map((e) => e.id)).toEqual(["E1", "E2", "E4"]);
    expect(await readdir(epicDir(init, "E3"))).toEqual([]);
  });

  it("renameEpic changes only epic.toml", async () => {
    const init = await project();
    await createEpic(init, "Import");
    await renameEpic(init, "E1", "Import v2");
    expect(await listEpics(init)).toEqual([{ id: "E1", title: "Import v2" }]);
    await expect(renameEpic(init, "E9", "x")).rejects.toThrow(/unknown epic E9/);
    await expect(renameEpic(init, "../x", "y")).rejects.toThrow(/unknown epic \.\.\/x/);
    await expect(renameEpic(init, "E1", "  ")).rejects.toThrow(/title must not be empty/);
    expect(await listEpics(init)).toEqual([{ id: "E1", title: "Import v2" }]);
    await expect(createEpic(init, "  ")).rejects.toThrow(/title must not be empty/);
    await expect(createEpic(init, "a\nb")).rejects.toThrow();
  });

  it("initInitiative writes the format marker and mutateModel keeps it", async () => {
    const init = await project();
    expect(await isOldFormat(init)).toBe(false);
    await mutateModel(init, (m) => { m.checks = []; });
    expect(await readFile(join(init, "model.toml"), "utf8")).toContain("format = 2");
    const bare = await mkdtemp(join(tmpdir(), "epics-old-"));
    expect(await isOldFormat(bare)).toBe(true);
    await mutateModel(bare, (m) => { m.checks = []; });
    expect(await isOldFormat(bare)).toBe(true);
  });

  it("withScopeLock takes the initiative lock before the epic lock", async () => {
    const init = await project();
    await createEpic(init, "One");
    const order = [];
    let release;
    const gate = new Promise((r) => (release = r));
    const inside = withScopeLock(epicDir(init, "E1"), async () => {
      order.push("in");
      await gate;
      order.push("out");
    });
    await new Promise((r) => setTimeout(r, 100));
    const other = withInitiativeLock(init, async () => void order.push("other"));
    await new Promise((r) => setTimeout(r, 100));
    expect(order).toEqual(["in"]);
    release();
    await Promise.all([inside, other]);
    expect(order).toEqual(["in", "out", "other"]);
  });
});
