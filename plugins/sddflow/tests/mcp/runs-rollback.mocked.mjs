import { mkdir, rm } from "node:fs/promises";
import { mock } from "node:test";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";

// Run by runs-rollback.test.mjs with --experimental-test-module-mocks, which this file needs for mock.module.

// Hooks that let a test break start_run after it has taken the slot.
const hooks = { afterAcquire: null, failWriteNo: 0, writes: 0 };

const slotUrl = new URL("../../src/state/slot.mjs", import.meta.url).href;
const recordsUrl = new URL("../../src/state/records.mjs", import.meta.url).href;

// The real modules are loaded once under a query string, so the wrappers can call them while the plain URLs are mocked.
const realSlot = await import(`${slotUrl}?real`);
const realRecords = await import(`${recordsUrl}?real`);

mock.module(slotUrl, {
  namedExports: {
    ...realSlot,
    acquireSlot: async (...args) => {
      await realSlot.acquireSlot(...args);
      await hooks.afterAcquire?.();
    },
  },
});
mock.module(recordsUrl, {
  namedExports: {
    ...realRecords,
    writeRun: async (...args) => {
      hooks.writes += 1;
      if (hooks.writes === hooks.failWriteNo) throw new Error("disk full");
      return await realRecords.writeRun(...args);
    },
  },
});

// Everything that imports src/state loads only now, after the mocks are in place.
const { createTicket } = await import("../../src/actions/text.mjs");
const { claimNext, enqueue, jobStatus } = await import("../../src/state/queue.mjs");
const { listRuns } = await import(recordsUrl);
const { slotHolder } = await import(slotUrl);
const { callerOf, confirm, makeProject } = await import("./fixture.mjs");

let p;
let call;
beforeEach(async () => {
  hooks.afterAcquire = null;
  hooks.failWriteNo = 0;
  hooks.writes = 0;
  p = await makeProject();
  call = callerOf(p.ctx);
});

const runFiles = async () => (await listRuns(p.state)).map((r) => r.run);

describe("start_run rollback after the slot is taken", () => {
  it("deletes the records already written and frees the slot when a later record fails to write", async () => {
    await confirm(p.init);
    await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    await createTicket(p.epic, { title: "b", type: "story", verify: "v" });
    hooks.failWriteNo = 2;
    await expect(call("start_run", { action: "recheckLinks", epic: "E1" })).rejects.toThrow("disk full");
    expect(hooks.writes).toBe(2);
    expect(await runFiles()).toEqual([]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("deletes the record and frees the slot when the persona-opened log line cannot be written", async () => {
    await rm(join(p.init, ".memlog.md"), { force: true });
    await mkdir(join(p.init, ".memlog.md"));
    await expect(call("start_run", { role: "persona:developer" })).rejects.toThrow();
    expect(await runFiles()).toEqual([]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("frees the slot and writes no run when the claim was released between the slot and the records", async () => {
    const job = await enqueue(p.state, { action: "runChecks", initiative: "x", epic: "E1" });
    await claimNext(p.state, "w", p.clock.now);
    hooks.afterAcquire = async () => {
      expect(await slotHolder(p.state, p.init)).not.toBeNull();
      await rm(join(p.state, "queue", `${job.id}.claim`), { recursive: true, force: true });
    };
    await expect(call("start_run", { queue_job: job.id })).rejects.toThrow(`job ${job.id} is no longer claimed`);
    expect(await runFiles()).toEqual([]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
    // A claim that was lost is no failure of the job: no outcome is written.
    expect((await jobStatus(p.state, job.id))?.status).toBe("queued");
  });
});
