import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addCriterion } from "../../src/actions/text.mjs";
import { confirmInitiative } from "../../src/actions/signoff.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { seen } from "./seen.mjs";

/**
 * The folder of epic E1: its initiative holds one Criterion per text (C1, C2, ...), confirmed when `confirm`, and E1 holds one
 * Criterion per text that refines the initiative Criterion of the same number. The agents that link and cluster run on such a folder.
 */
export async function epicFolder(texts, confirm = true) {
  const root = await mkdtemp(join(tmpdir(), "epic-folder-"));
  const init = (await initInitiative(root, "x", [], "Big one")).dir;
  for (const text of texts) await addCriterion(init, { text });
  if (confirm) await confirmInitiative(init, await seen(init));
  const epic = join(init, "epics", (await createEpic(init, "Epic")).id);
  for (const [n, text] of texts.entries()) await addCriterion(epic, { text, refines: [`C${n + 1}`] });
  return epic;
}
