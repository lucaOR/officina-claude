import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { getStatus, markStatus, STATUSES } from "../../src/store/status.mjs";
import { setUnknown } from "../../src/store/tickets.mjs";

const SYNTH = join(import.meta.dirname, "..", "fixtures", "synthetic");
const PY = process.env.SDDFLOW_PY;
async function synth() {
  const d = join(await mkdtemp(join(tmpdir(), "st-")), "initiative-synthetic");
  await cp(SYNTH, d, { recursive: true });
  return join(d, "epics", "E1");
}
const plan = (d, id) => join(d, "tickets", `${id}.plan.md`);

describe("status", () => {
  it("lists the eight statuses", () => {
    expect([...STATUSES]).toEqual([
      "draft", "ready-for-dev", "in-progress", "in-review", "built", "done", "blocked", "dropped",
    ]);
  });

  it("getStatus is draft when there is no plan file and rejects unknown ids", async () => {
    const d = await synth();
    expect(await getStatus(d, "P1")).toBe("draft");
    await expect(getStatus(d, "Q9")).rejects.toThrow(/unknown id/);
  });

  it("markStatus refuses done and dropped for actor agent", async () => {
    const d = await synth();
    await expect(markStatus(d, "P1", "done", "agent")).rejects.toThrow(/user/);
    await expect(markStatus(d, "P1", "dropped", "agent")).rejects.toThrow(/user/);
    expect(await getStatus(d, "P1")).toBe("draft");
  });

  it("markStatus refuses in-progress while the ticket has an open unknown", async () => {
    const d = await synth();
    await expect(markStatus(d, "P1", "in-progress", "user")).rejects.toThrow(/unknown/);
    await expect(markStatus(d, "P1", "ready-for-dev", "agent")).rejects.toThrow(/unknown/);
    await setUnknown(d, "P1", "");
    await markStatus(d, "P1", "in-progress", "agent");
    expect(await getStatus(d, "P1")).toBe("in-progress");
  });

  it("writes the header and keeps the rest of the plan on later marks", async () => {
    const d = await synth();
    await setUnknown(d, "P1", "");
    await markStatus(d, "P1", "ready-for-dev", "user");
    expect(await readFile(plan(d, "P1"), "utf8")).toBe("<!-- written only by sddflow -->\nstatus: ready-for-dev");
    await writeFile(plan(d, "P1"), "<!-- written only by sddflow -->\nstatus: ready-for-dev\n\n## Steps\n- a\n");
    await markStatus(d, "P1", "in-review", "agent");
    expect(await readFile(plan(d, "P1"), "utf8")).toBe(
      "<!-- written only by sddflow -->\nstatus: in-review\n\n## Steps\n- a\n",
    );
    await markStatus(d, "P1", "done", "user");
    expect(await getStatus(d, "P1")).toBe("done");
  });

  it("done needs an existing plan file; draft without a file is a no-op", async () => {
    const d = await synth();
    await expect(markStatus(d, "P1", "done", "user")).rejects.toThrow(/plan/);
    await markStatus(d, "P1", "draft", "user");
    await expect(readFile(plan(d, "P1"), "utf8")).rejects.toThrow();
    await expect(markStatus(d, "P1", "bogus", "user")).rejects.toThrow(/status/);
    await expect(markStatus(d, "Q9", "blocked", "user")).rejects.toThrow(/unknown id/);
  });

  it("getStatus on a plan file with a bad header throws", async () => {
    const d = await synth();
    const bad = [
      "status: done\n",
      "<!-- other -->\nstatus: done\n",
      "<!-- written only by sddflow -->\nstate: done\n",
      "<!-- written only by sddflow -->\nstatus: finished\n",
      "<!-- written only by sddflow -->",
      "",
    ];
    for (const text of bad) {
      await writeFile(plan(d, "P2"), text);
      await expect(getStatus(d, "P2")).rejects.toThrow(/plan/);
      await expect(markStatus(d, "P2", "blocked", "user")).rejects.toThrow(/plan/);
    }
  });

  it("can mark a ticket in a folder that has no tickets dir yet only after tickets exist", async () => {
    const d = await mkdtemp(join(tmpdir(), "st-"));
    await mkdir(d, { recursive: true });
    await expect(markStatus(d, "P1", "blocked", "user")).rejects.toThrow(/unknown id/);
  });

  it.skipIf(!PY)("the plugin CLI reads the status the app wrote", async () => {
    const d = await synth();
    await setUnknown(d, "P1", "");
    await markStatus(d, "P1", "in-review", "user");
    const out = execFileSync("python3", [PY, "--init", d, "status", "P1"], { encoding: "utf8" });
    expect(JSON.parse(out)).toEqual({ id: "P1", status: "in-review" });
  });
});
