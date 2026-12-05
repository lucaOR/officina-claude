import { writeRun } from "../../src/state/records.mjs";
import { T0 } from "./fixture.mjs";

export const RUN_ID_FOR_TESTS = "11111111-2222-3333-4444-555555555555";

/** Writes a run record that is fresh at T0, for a test that needs a run before start_run exists. */
export async function writeFreshRun(
  p,
  over,
) {
  const at = new Date(T0).toISOString();
  await writeRun(p.state, {
    run: RUN_ID_FOR_TESTS, job: "j", initDir: p.init, dir: p.epic, project: p.project, role: "clarifier", agent: "sddflow:clarifier",
    level: "epic", epic: "E1", status: "running", startedAt: at, touchedAt: at, proposals: [], counters: { findings: 0, checks: 0 }, ...over,
  });
}
