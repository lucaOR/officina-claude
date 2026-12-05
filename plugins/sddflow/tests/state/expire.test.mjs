import { mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { expireStale } from "../../src/state/expire.mjs";
import { readRun, writeRun } from "../../src/state/records.mjs";
import { acquireSlot, slotHolder } from "../../src/state/slot.mjs";

const T = 60_000;
const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "state-exp-")));
  const s = join(root, "state");
  mkdirSync(join(s, "runs"), { recursive: true });
  return { s, init: join(root, "initiative-a") };
};
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const rec = (n, init, over = {}) => ({
  run: id(n),
  job: "job" + n,
  initDir: init,
  dir: init,
  project: "/p",
  role: "clarifier",
  agent: "sddflow:clarifier",
  level: "initiative",
  status: "running",
  startedAt: new Date(0).toISOString(),
  touchedAt: new Date(0).toISOString(),
  proposals: [],
  counters: { findings: 0, checks: 0 },
  ...over,
});

describe("expireStale", () => {
  it("expires only the stale running run, leaves done alone, and frees its slot", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "job1", null, 0);
    await writeRun(s, rec(1, init));
    await writeRun(s, rec(2, init, { status: "done", job: "job2" }));
    const now = T + 5;
    expect(await expireStale(s, now, T)).toEqual([id(1)]);
    const r = await readRun(s, id(1));
    expect(r?.status).toBe("expired");
    expect(r?.note).toBe("expired: no activity for 1 minutes");
    expect(r?.endedAt).toBe(new Date(now).toISOString());
    expect((await readRun(s, id(2)))?.status).toBe("done");
    expect(await slotHolder(s, init)).toBeNull();
  });

  it("leaves a fresh run alone", async () => {
    const { s, init } = setup();
    await writeRun(s, rec(1, init, { touchedAt: new Date(100).toISOString() }));
    expect(await expireStale(s, T, T)).toEqual([]);
    expect((await readRun(s, id(1)))?.status).toBe("running");
  });

  it("keeps a fresh slot when a job's other run is still alive", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "shared", null, 0);
    const now = T + 5;
    const { touchSlot } = await import("../../src/state/slot.mjs");
    await touchSlot(s, init, "shared", now - 10);
    await writeRun(s, rec(1, init, { job: "shared" }));
    await writeRun(s, rec(2, init, { job: "shared", touchedAt: new Date(now - 10).toISOString() }));
    expect(await expireStale(s, now, T)).toEqual([id(1)]);
    expect((await slotHolder(s, init))?.job).toBe("shared");
    expect((await readRun(s, id(2)))?.status).toBe("running");
  });
});
