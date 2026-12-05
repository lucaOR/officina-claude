import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { claimNext, enqueue, listJobs, removeJob, writeOutcome } from "../../src/state/queue.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const setup = () => {
  const s = join(realpathSync(tempDir("state-remove-job-")), "state");
  mkdirSync(s, { recursive: true });
  return s;
};
const req = { action: "runClustering", initiative: "x", epic: "E1" };
const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const archived = (s, name) => join(s, "archive", "queue", name);
const outcomeOf = (s, id) => JSON.parse(readFileSync(join(archived(s, `${id}.claim`), "outcome.json"), "utf8"));

describe("removeJob", () => {
  it("a queued job ends failed with the note and moves to the archive", async () => {
    const s = setup();
    const job = await enqueue(s, req);
    expect(await removeJob(s, job.id, "removed: initiative x deleted by the owner", NOW)).toBe(true);
    expect(await listJobs(s)).toEqual([]);
    expect(await claimNext(s, "w", NOW)).toBe(null);
    expect(existsSync(archived(s, `${job.id}.json`))).toBe(true);
    expect(outcomeOf(s, job.id)).toMatchObject({ status: "failed", note: "removed: initiative x deleted by the owner" });
  });

  it("keeps an outcome that is already there", async () => {
    const s = setup();
    const job = await enqueue(s, req);
    await claimNext(s, "w", NOW);
    await writeOutcome(s, job.id, { status: "done", result: { n: 1 } }, NOW);
    expect(await removeJob(s, job.id, "removed", NOW)).toBe(true);
    expect(outcomeOf(s, job.id)).toMatchObject({ status: "done", result: { n: 1 } });
    expect(outcomeOf(s, job.id).note).toBe(undefined);
  });

  it("finishes a half-done move: claim folder left in queue/ with no job file", async () => {
    const s = setup();
    const job = await enqueue(s, req);
    expect(await removeJob(s, job.id, "removed", NOW)).toBe(true);
    // Put the claim folder back, as a crash between the two renames would leave it.
    renameSync(archived(s, `${job.id}.claim`), join(s, "queue", `${job.id}.claim`));
    expect(await removeJob(s, job.id, "removed", NOW)).toBe(true);
    expect(existsSync(archived(s, `${job.id}.claim`))).toBe(true);
    expect(existsSync(join(s, "queue", `${job.id}.claim`))).toBe(false);
  });

  it("is false for a job that is gone and leaves no claim folder behind", async () => {
    const s = setup();
    const id = "0000000000001-abcdef";
    expect(await removeJob(s, id, "n", NOW)).toBe(false);
    expect(existsSync(join(s, "queue", `${id}.claim`))).toBe(false);
    expect(existsSync(archived(s, `${id}.claim`))).toBe(false);
  });

  it("two removals of the same queued job at once both settle, and the job is archived once", async () => {
    const s = setup();
    const job = await enqueue(s, req);
    const results = await Promise.allSettled([
      removeJob(s, job.id, "removed", NOW),
      removeJob(s, job.id, "removed", NOW + 1),
    ]);
    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    expect(results.filter((r) => r.value === true)).toHaveLength(1);
    expect(readdirSync(join(s, "archive", "queue")).sort()).toEqual([`${job.id}.claim`, `${job.id}.json`]);
    expect(readdirSync(join(s, "queue")).filter((n) => n.startsWith(job.id))).toEqual([]);
  });

  it("throws on a malformed id", async () => {
    await expect(removeJob(setup(), "../x", "n", NOW)).rejects.toThrow(/malformed job id/);
  });
});
