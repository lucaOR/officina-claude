import { join } from "node:path";
import { checkDigest, isCriterionItem, relatedOf } from "../../src/core/model.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { mutateModel, recordCheckRun } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";

/** Record a fresh checker run over the Criteria of the folder now, and over the epic Criteria below an initiative. */
export async function recordRun(dir) {
  const s = await loadSnapshot(dir);
  await recordCheckRun(dir, new Date().toISOString(), checkDigest(s.items.filter(isCriterionItem).map((i) => ({ id: i.id, text: i.text })), relatedOf(s)));
}

/** Add an epic with one Criterion refining each of the given initiative Criteria, so they can be confirmed. Call it before recordRun. */
export async function refineWithEpic(initDir, criteria) {
  const epic = await createEpic(initDir, "Epic");
  const dir = join(initDir, "epics", epic.id);
  for (const c of criteria) {
    const item = await addItem(dir, { kind: "criterion", text: `Epic work for ${c}`, status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" });
    await mutateModel(dir, (m) => {
      m.refines.push({ criterion: item.id, initiative: c });
    });
  }
}
