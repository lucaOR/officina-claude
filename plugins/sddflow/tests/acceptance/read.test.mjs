import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "../helpers/expect.mjs";
import { projectDashboard } from "../../src/core/dashboard.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";

const FIXTURE = process.env.SDDFLOW_FIXTURE;

/** Relative path -> bytes (hex) for every file, recursive, hidden files included. */
async function snapshotFiles(root, rel = "") {
  const out = {};
  for (const e of await readdir(join(root, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await snapshotFiles(root, r));
    else out[r] = (await readFile(join(root, r))).toString("hex");
  }
  return out;
}

describe.skipIf(!FIXTURE)("read acceptance", () => {
  let dir = "";
  afterAll(async () => {
    if (dir) await rm(dir, { recursive: true, force: true });
  });

  it.skip("a two-level initiative opens unchanged: epics at the top, the tickets in epic E1 (skipped: old-format fixture; yaml import is off until phase 2)", async () => {
    dir = await mkdtemp(join(tmpdir(), "ms-read-"));
    await cp(FIXTURE, dir, { recursive: true });
    const before = await snapshotFiles(dir);

    const s = await loadSnapshot(dir);
    expect(s.level).toBe("initiative");
    expect(s.epics.map((e) => e.id)).toContain("E1");
    // The initiative holds the Criteria; its tickets live in the epics.
    expect(s.items.length).toBeGreaterThan(0);
    expect(s.tickets).toEqual([]);
    expect(s.model.confirmations).toEqual([]);
    expect(s.view.gates.checkerRun).toBe(false); // no checker has run on it yet

    const e1 = await loadSnapshot(join(dir, "epics", "E1"));
    expect(e1.level).toBe("epic");
    expect(e1.tickets.length).toBeGreaterThan(0);
    expect(e1.epics).toEqual([]);
    expect(e1.model.refines.length).toBeGreaterThan(0);
    // An epic's codes are always qualified.
    expect(Object.values(e1.view.codeOf).every((c) => /^E1\.[A-Z][1-9][0-9]*$/.test(c))).toBe(true);
    // The epic Criteria all show as draft until someone confirms something.
    const dash = projectDashboard(e1, new Date().toISOString());
    expect(dash.progress.unverified).toBe(e1.items.length);

    const after = await snapshotFiles(dir);
    expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
    expect(after).toEqual(before);
  });
});
