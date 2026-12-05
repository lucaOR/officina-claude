import { execFileSync } from "node:child_process";
import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { recordDecision } from "../../src/store/decisions.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { markStatus } from "../../src/store/status.mjs";

const PY = process.env.SDDFLOW_PY;
const SYNTH = join(import.meta.dirname, "..", "fixtures", "synthetic");
async function synth() {
  const d = join(await mkdtemp(join(tmpdir(), "dec-")), "initiative-synthetic");
  await cp(SYNTH, d, { recursive: true });
  await writeFile(join(d, "epics", "E1", ".memlog.md"), "");
  return join(d, "epics", "E1");
}

describe("decisions", () => {
  it("records a dated Decision entry in the memlog", async () => {
    const d = await synth();
    expect(await recordDecision(d, "use postgres", "2026-06-01")).toBe("M1");
    expect(await readMemlog(d)).toEqual([
      { id: "M1", type: "decision", date: "2026-06-01", source: "sddflow app", supersedes: null, text: "Decision: use postgres" },
    ]);
  });

  it("validates text and date before writing anything", async () => {
    const d = await synth();
    await expect(recordDecision(d, "  ", "2026-06-01")).rejects.toThrow(/text/);
    await expect(recordDecision(d, "a\nb", "2026-06-01")).rejects.toThrow(/newline/);
    await expect(recordDecision(d, "a", "2026-6-1")).rejects.toThrow(/date/);
    await expect(recordDecision(d, "a", "2026-02-30")).rejects.toThrow(/date/);
    expect(await readMemlog(d)).toEqual([]);
  });

  it("with a ticket id it also appends the plan line, status header untouched", async () => {
    const d = await synth();
    await markStatus(d, "P1", "blocked", "user");
    await recordDecision(d, "wait for api", "2026-06-01", { ticketId: "P1" });
    const plan = await readFile(join(d, "tickets", "P1.plan.md"), "utf8");
    expect(plan).toBe("<!-- written only by sddflow -->\nstatus: blocked\nDecision: 2026-06-01: wait for api\n");
    const [m] = await readMemlog(d);
    expect(m).toMatchObject({ source: "tickets/P1.plan.md", text: "Decision: P1: wait for api" });
  });

  it("refuses a ticket with no plan, an in-progress ticket and an unknown id, writing nothing", async () => {
    const d = await synth();
    await expect(recordDecision(d, "x", "2026-06-01", { ticketId: "P1" })).rejects.toThrow(/no plan file/);
    await expect(recordDecision(d, "x", "2026-06-01", { ticketId: "Q9" })).rejects.toThrow(/unknown id/);
    const plan = join(d, "tickets", "P1.plan.md");
    await writeFile(plan, "<!-- written only by sddflow -->\nstatus: in-progress\n");
    await expect(recordDecision(d, "x", "2026-06-01", { ticketId: "P1" })).rejects.toThrow(/in-progress/);
    expect(await readFile(plan, "utf8")).toBe("<!-- written only by sddflow -->\nstatus: in-progress\n");
    expect(await readMemlog(d)).toEqual([]);
  });

  it.skipIf(!PY)("matches the plugin's decision command byte for byte", async () => {
    const a = await synth();
    const b = await synth();
    for (const d of [a, b]) await markStatus(d, "P1", "blocked", "user");
    await recordDecision(a, "wait for api", "2026-06-01", { ticketId: "P1" });
    execFileSync("python3", [PY, "--init", b, "decision", "P1", "wait for api", "--date", "2026-06-01"], { encoding: "utf8" });
    for (const f of [".memlog.md", join("tickets", "P1.plan.md")]) {
      expect(await readFile(join(a, f), "utf8")).toBe(await readFile(join(b, f), "utf8"));
    }
  });
});
