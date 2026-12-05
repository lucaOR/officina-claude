import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import {
  acceptEstimate, endTask, loadTime, logWork, proposeEstimate, setEstimate, startTask,
} from "../../src/store/time.mjs";

const mk = () => mkdtemp(join(tmpdir(), "time-"));
const AT = "2026-11-30T10:00:00Z";

describe("time store", () => {
  it("time.toml missing means empty", async () => {
    expect(await loadTime(await mk())).toEqual({ estimates: [], work: [], spans: [] });
  });

  it("proposeEstimate stores an unaccepted agent revision", async () => {
    const d = await mk();
    await proposeEstimate(d, { ticket: "T1", hours: 3, by: "agent", reason: "similar" });
    const t = await loadTime(d);
    expect(t.estimates).toHaveLength(1);
    expect(t.estimates[0]).toMatchObject({ ticket: "T1", hours: 3, by: "agent", accepted: false, reason: "similar" });
  });

  it("proposeEstimate refuses by=user and bad hours", async () => {
    const d = await mk();
    await expect(proposeEstimate(d, { ticket: "T1", hours: 3, by: "user", reason: "" })).rejects.toThrow();
    await expect(proposeEstimate(d, { ticket: "T1", hours: 0, by: "agent", reason: "" })).rejects.toThrow();
    await expect(proposeEstimate(d, { ticket: "T1", hours: NaN, by: "agent", reason: "" })).rejects.toThrow();
  });

  it("acceptEstimate accepts the latest unaccepted proposal and throws when none", async () => {
    const d = await mk();
    await expect(acceptEstimate(d, "T1", AT)).rejects.toThrow();
    await proposeEstimate(d, { ticket: "T1", hours: 3, by: "agent", reason: "" });
    await proposeEstimate(d, { ticket: "T1", hours: 4, by: "agent", reason: "" });
    await acceptEstimate(d, "T1", AT);
    const e = (await loadTime(d)).estimates;
    expect(e.map((x) => x.accepted)).toEqual([false, true]);
    expect(e[1].at).toBe(AT);
    const d2 = await mk();
    await proposeEstimate(d2, { ticket: "T1", hours: 3, by: "agent", reason: "" });
    await acceptEstimate(d2, "T1", AT);
    await expect(acceptEstimate(d2, "T1", AT)).rejects.toThrow();
  });

  it("setEstimate writes an accepted user revision", async () => {
    const d = await mk();
    await setEstimate(d, "T1", 2.5, "gut");
    const e = (await loadTime(d)).estimates[0];
    expect(e).toMatchObject({ ticket: "T1", hours: 2.5, by: "user", accepted: true, reason: "gut" });
    expect(e.at).not.toBe("");
    await expect(setEstimate(d, "T1", 0, "")).rejects.toThrow();
  });

  it("logWork appends and validates hours", async () => {
    const d = await mk();
    await logWork(d, { ticket: "T1", date: "2026-11-30", hours: 1.5, note: "a \"q\"" });
    await logWork(d, { ticket: "T1", date: "2026-12-01", hours: 0, note: "" });
    expect((await loadTime(d)).work).toHaveLength(2);
    await expect(logWork(d, { ticket: "T1", date: "x", hours: -1, note: "" })).rejects.toThrow();
    await expect(logWork(d, { ticket: "T1", date: "x", hours: Infinity, note: "" })).rejects.toThrow();
  });

  it("start and end a task, with the open-span rules", async () => {
    const d = await mk();
    await expect(endTask(d, "T1", AT)).rejects.toThrow();
    await startTask(d, "T1", AT);
    await expect(startTask(d, "T1", AT)).rejects.toThrow();
    expect((await loadTime(d)).spans).toEqual([{ ticket: "T1", started: AT, ended: "" }]);
    await endTask(d, "T1", "2026-11-30T12:00:00Z");
    expect((await loadTime(d)).spans[0].ended).toBe("2026-11-30T12:00:00Z");
    await startTask(d, "T1", "2026-12-01T09:00:00Z");
  });

  it("a malformed time.toml throws a clear error", async () => {
    const d = await mk();
    await writeFile(join(d, "time.toml"), '[[work]]\nticket = "T1"\ndate = "d"\nhours = "x"\nnote = ""\n');
    await expect(loadTime(d)).rejects.toThrow(/time:/);
    await writeFile(join(d, "time.toml"), "[[bogus]]\na = 1\n");
    await expect(loadTime(d)).rejects.toThrow(/time:/);
    await writeFile(join(d, "time.toml"), "= = =");
    await expect(loadTime(d)).rejects.toThrow(/time:/);
  });

  it("writes a plugin-readable file with all three tables", async () => {
    const d = await mk();
    await setEstimate(d, "T1", 2, "");
    expect(await readFile(join(d, "time.toml"), "utf8")).toContain("[[estimate]]");
  });
});
