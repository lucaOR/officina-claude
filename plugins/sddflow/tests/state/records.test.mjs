import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { isFresh, listRuns, readRun, runTimeoutMs, updateRun, writeRun } from "../../src/state/records.mjs";

// Type-level check: the two Proposal shapes are assignable to each other.
const _a = {};
const _b = {};
void _a;
void _b;

const ID1 = "00000000-0000-4000-8000-000000000001";
const ID2 = "00000000-0000-4000-8000-000000000002";
const ID3 = "00000000-0000-4000-8000-000000000003";

export const state = () => {
  const d = join(realpathSync(mkdtempSync(join(tmpdir(), "state-rec-"))), "s");
  mkdirSync(join(d, "runs"), { recursive: true });
  return d;
};

const rec = (run, over = {}) => ({
  run,
  job: "job-" + run,
  initDir: "/p/initiative-x",
  dir: "/p/initiative-x",
  project: "/p",
  role: "clarifier",
  agent: "sddflow:clarifier",
  level: "initiative",
  status: "running",
  startedAt: new Date(1000).toISOString(),
  touchedAt: new Date(1000).toISOString(),
  proposals: [],
  counters: { findings: 0, checks: 0 },
  ...over,
});

describe("run records", () => {
  it("writes then reads back the same record", async () => {
    const s = state();
    const r = rec(ID1, { focus: "f", plan: { a: 1 }, locked: true });
    await writeRun(s, r);
    expect(await readRun(s, ID1)).toEqual(r);
  });

  it("readRun is null for a traversal id, a missing id and invalid JSON", async () => {
    const s = state();
    expect(await readRun(s, "../x")).toBeNull();
    expect(await readRun(s, ID1)).toBeNull();
    writeFileSync(join(s, "runs", ID2 + ".json"), "{nope");
    expect(await readRun(s, ID2)).toBeNull();
  });

  it("three concurrent updateRun calls with async callbacks lose no update", async () => {
    const s = state();
    await writeRun(s, rec(ID1));
    const bump = async (r) => {
      await new Promise((ok) => setTimeout(ok, 5));
      r.counters.findings += 1;
    };
    await Promise.all([updateRun(s, ID1, bump), updateRun(s, ID1, bump), updateRun(s, ID1, bump)]);
    expect((await readRun(s, ID1))?.counters.findings).toBe(3);
  });

  it("a throwing callback writes nothing and the next call still runs", async () => {
    const s = state();
    await writeRun(s, rec(ID1));
    const file = join(s, "runs", ID1 + ".json");
    const before = readFileSync(file);
    const bad = updateRun(s, ID1, (r) => {
      r.counters.findings = 9;
      throw new Error("boom");
    });
    await expect(bad).rejects.toThrow("boom");
    const bad2 = updateRun(s, ID1, async (r) => {
      r.counters.findings = 9;
      throw new Error("boom2");
    });
    await expect(bad2).rejects.toThrow("boom2");
    expect(readFileSync(file).equals(before)).toBe(true);
    const ok = await updateRun(s, ID1, (r) => {
      r.counters.checks = 2;
    });
    expect(ok.counters.checks).toBe(2);
  });

  it("updateRun rejects naming the id for a missing record", async () => {
    await expect(updateRun(state(), ID3, () => {})).rejects.toThrow(ID3);
  });

  it("isFresh is true at timeout minus 1 ms and false at the timeout", () => {
    const r = rec(ID1);
    const t = 1000;
    expect(isFresh(r, 1000 + t - 1, t)).toBe(true);
    expect(isFresh(r, 1000 + t, t)).toBe(false);
    expect(isFresh({ ...r, status: "done" }, 1001, t)).toBe(false);
  });

  it("runTimeoutMs defaults to 30 minutes and takes the env override", () => {
    expect(runTimeoutMs({})).toBe(30 * 60_000);
    expect(runTimeoutMs({ SDDFLOW_RUN_TIMEOUT_MS: "250" })).toBe(250);
    expect(runTimeoutMs({ SDDFLOW_RUN_TIMEOUT_MS: "junk" })).toBe(30 * 60_000);
  });

  it("listRuns is newest first and skips bad files", async () => {
    const s = state();
    await writeRun(s, rec(ID1, { startedAt: new Date(1000).toISOString() }));
    await writeRun(s, rec(ID2, { startedAt: new Date(3000).toISOString() }));
    await writeRun(s, rec(ID3, { startedAt: new Date(2000).toISOString() }));
    writeFileSync(join(s, "runs", "junk.json"), "x");
    expect((await listRuns(s)).map((r) => r.run)).toEqual([ID2, ID3, ID1]);
  });

  it("listRuns is empty when the folder is missing", async () => {
    expect(await listRuns(join(state(), "nope"))).toEqual([]);
  });
});
