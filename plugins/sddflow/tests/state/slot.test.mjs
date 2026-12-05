import { mkdirSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { slotKey } from "../../src/state/paths.mjs";
import { SlotBusyError, acquireSlot, releaseSlot, slotHolder, touchSlot } from "../../src/state/slot.mjs";

const TIMEOUT_ENV = { SDDFLOW_RUN_TIMEOUT_MS: "1000" };
const setup = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "state-slot-")));
  const s = join(root, "state");
  mkdirSync(s, { recursive: true });
  return { s, init: join(root, "initiative-a"), other: join(root, "initiative-b") };
};
const TIMEOUT = 30 * 60_000;
const withTimeout = async (fn) => {
  const prev = process.env.SDDFLOW_RUN_TIMEOUT_MS;
  process.env.SDDFLOW_RUN_TIMEOUT_MS = TIMEOUT_ENV.SDDFLOW_RUN_TIMEOUT_MS;
  try {
    await fn();
  } finally {
    if (prev === undefined) delete process.env.SDDFLOW_RUN_TIMEOUT_MS;
    else process.env.SDDFLOW_RUN_TIMEOUT_MS = prev;
  }
};
void TIMEOUT;

describe("slot", () => {
  it("a second acquire throws SlotBusyError naming what holds the slot", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "j1", "a link check", 1000);
    const err = await acquireSlot(s, init, "j2", null, 1001).catch((e) => e);
    expect(err).toBeInstanceOf(SlotBusyError);
    expect((err).message).toBe("a link check is already running for this initiative");
    expect((err).holds).toBe("a link check");
  });

  it("a null holder gives the generic wording", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "j1", null, 1000);
    const err = await acquireSlot(s, init, "j2", null, 1001).catch((e) => e);
    expect((err).message).toBe("a run is already active for this initiative");
    expect((err).holds).toBeNull();
  });

  it("two initiatives do not collide, an epic dir shares its initiative's slot", async () => {
    const { s, init, other } = setup();
    await acquireSlot(s, init, "j1", null, 1000);
    await acquireSlot(s, other, "j2", null, 1000);
    await expect(acquireSlot(s, join(init, "epics", "E1"), "j3", null, 1000)).rejects.toBeInstanceOf(SlotBusyError);
  });

  it("a stale holder is replaced and one at timeout minus 1 ms is not", async () => {
    await withTimeout(async () => {
      const { s, init } = setup();
      await acquireSlot(s, init, "j1", null, 5000);
      await expect(acquireSlot(s, init, "j2", null, 5000 + 999)).rejects.toBeInstanceOf(SlotBusyError);
      await acquireSlot(s, init, "j3", null, 5000 + 1000);
      expect((await slotHolder(s, init))?.job).toBe("j3");
    });
  });

  it("releaseSlot with another job's id leaves the slot, the owner's id frees it", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "j1", "x", 1000);
    await releaseSlot(s, init, "other");
    expect((await slotHolder(s, init))?.job).toBe("j1");
    await releaseSlot(s, init, "j1");
    expect(await slotHolder(s, init)).toBeNull();
    await releaseSlot(s, init, "j1");
  });

  it("touchSlot refreshes only for the holding job", async () => {
    const { s, init } = setup();
    await acquireSlot(s, init, "j1", "x", 1000);
    await touchSlot(s, init, "other", 9000);
    expect((await slotHolder(s, init))?.touchedAt).toBe(new Date(1000).toISOString());
    await touchSlot(s, init, "j1", 9000);
    expect((await slotHolder(s, init))?.touchedAt).toBe(new Date(9000).toISOString());
  });

  it("slotHolder is null for an unparsable file", async () => {
    const { s, init } = setup();
    mkdirSync(join(s, "slots"), { recursive: true });
    const { writeFileSync } = await import("node:fs");
    writeFileSync(join(s, "slots", slotKey(init) + ".json"), "{no");
    expect(await slotHolder(s, init)).toBeNull();
  });

  it("20 parallel acquires on an empty slot give exactly one winner", async () => {
    const { s, init } = setup();
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => acquireSlot(s, init, "j" + i, null, 1000)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(SlotBusyError);
  });

  it("20 parallel acquires over a stale holder give one winner and leave no stray files", async () => {
    await withTimeout(async () => {
      const { s, init } = setup();
      await acquireSlot(s, init, "old", null, 1000);
      const now = 1000 + 5000;
      const jobs = Array.from({ length: 20 }, (_, i) => "j" + i);
      const results = await Promise.allSettled(jobs.map((j) => acquireSlot(s, init, j, null, now)));
      const winners = results.flatMap((r, i) => (r.status === "fulfilled" ? [jobs[i]] : []));
      expect(winners).toHaveLength(1);
      for (const r of results) if (r.status === "rejected") expect(r.reason).toBeInstanceOf(SlotBusyError);
      expect((await slotHolder(s, init))?.job).toBe(winners[0]);
      expect(readdirSync(join(s, "slots"))).toEqual([slotKey(init) + ".json"]);
    });
  });
});
