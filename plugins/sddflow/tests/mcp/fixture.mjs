import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCriterion } from "../../src/actions/text.mjs";
import { confirmInitiative } from "../../src/actions/signoff.mjs";
import { checkDigest, isCriterionItem, relatedOf } from "../../src/core/model.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { recordCheckRun } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";

export const T0 = Date.parse("2026-12-04T10:00:00.000Z");

/** A temp project with initiative `x`, one initiative Criterion (C1) and epic E1 with one epic Criterion (E1.C1). */
export async function makeProject() {
  const project = await mkdtemp(join(tmpdir(), "mcp-project-"));
  const state = await mkdtemp(join(tmpdir(), "mcp-state-"));
  const init = (await initInitiative(project, "x", [], "Big one")).dir;
  const epic = join(init, "epics", (await createEpic(init, "Import")).id);
  await addCriterion(init, { text: "Users can log in" });
  await addCriterion(epic, { text: "A login form exists", refines: ["C1"] });
  const clock = { now: T0 };
  return { ctx: { project, state, now: () => clock.now }, project, state, init, epic, clock };
}

/** The registry's tools by name, each as a function of its arguments. */
export function callerOf(ctx) {
  const tools = new Map(buildRegistry(ctx).map((t) => [t.name, t]));
  return (name, args = {}) => {
    const t = tools.get(name);
    if (!t) throw new Error(`no tool ${name}`);
    return t.call(args);
  };
}

/** Confirms the initiative the way the user does, after a checker run, so tools that need confirmation work. */
export async function confirm(init) {
  const s = await loadSnapshot(init);
  await recordCheckRun(init, new Date().toISOString(), checkDigest(s.items.filter(isCriterionItem), relatedOf(s)));
  const { digest, openFindings } = (await loadSnapshot(init)).view.readiness;
  await confirmInitiative(init, { digest, openFindings });
}
