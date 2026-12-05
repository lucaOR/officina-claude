import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { briefDigest, EMPTY_BRIEF } from "../../src/core/readiness.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { checkDigest, isCriterionItem, relatedOf } from "../../src/core/model.mjs";
import { addItem, editItemText } from "../../src/store/imports.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { mutateModel, recordCheckRun } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";

const base = { kind: "criterion", text: "", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
let init;
let e1;

async function confirm(dir) {
  await mutateModel(dir, (m) => {
    m.confirmations.push({ kind: "initiative", id: "initiative", digest: briefDigest(EMPTY_BRIEF), at: "2026-12-04" });
  });
}

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "levels-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
  await addItem(init, { ...base, text: "Users are imported" });
  await addItem(init, { ...base, text: "Users sign in" });
  const epic = await createEpic(init, "Import");
  e1 = join(init, "epics", epic.id);
  await addItem(e1, { ...base, text: "Rows map to accounts" });
  await mutateModel(e1, (m) => {
    m.refines.push({ criterion: "C1", initiative: "C1" });
  });
});

describe("level-aware snapshot", () => {
  it("the initiative snapshot summarises each epic", async () => {
    const s = await loadSnapshot(init);
    expect(s.level).toBe("initiative");
    expect(s.epics[0]).toMatchObject({ id: "E1", title: "Import", criteria: [{ id: "C1", code: "E1.C1", refines: ["C1"], confirmed: false, stale: false }] });
    expect(s.view.refinedBy).toEqual({ C1: ["E1.C1"] });
    await confirm(init);
    expect((await loadSnapshot(init)).view.states.C2).toBe("no-epic");
  });

  it("the epic snapshot reads the initiative from above", async () => {
    const i = await loadSnapshot(init);
    const s = await loadSnapshot(e1);
    expect(s.level).toBe("epic");
    expect(s.up?.epic).toEqual({ id: "E1", title: "Import" });
    expect(s.up?.items.map((x) => x.id)).toEqual(["C1", "C2"]);
    expect(s.up?.states.C1).toBe("unconfirmed");
    expect(s.view.codeOf.C1).toBe("E1.C1");
    expect(s.brief).toEqual(i.brief);
    expect(s.findings).toEqual(i.findings);
    expect(s.title).toBe(i.title);
    expect(s.epics).toEqual([]);
  });

  it("an unlinked epic Criterion reads no-ticket once the initiative is confirmed", async () => {
    expect((await loadSnapshot(e1)).view.states.C1).toBe("draft");
    await confirm(init);
    const s = await loadSnapshot(e1);
    expect(s.view.states.C1).toBe("no-ticket");
    expect(s.up?.states.C1).toBe("unconfirmed");
  });

  it("a refine row naming a removed initiative Criterion is a V conflict", async () => {
    await mutateModel(e1, (m) => {
      m.refines.push({ criterion: "C1", initiative: "C9" });
    });
    const s = await loadSnapshot(e1);
    expect(s.model.checks.some((c) => c.id.startsWith("V") && c.kind === "conflict" && c.status === "open" && c.refs.join() === "C9")).toBe(true);
  });

  it("an edit in an epic never changes the initiative's confirmations", async () => {
    await confirm(init);
    const before = await loadSnapshot(init);
    await recordCheckRun(init, "2026-12-04T10:00:00.000Z", checkDigest(before.items.filter(isCriterionItem), relatedOf(before)));
    expect((await loadSnapshot(init)).view.gates.checkerRun).toBe(true);
    await editItemText(e1, "C1", "Rows map to accounts by e-mail");
    const s = await loadSnapshot(init);
    expect(s.view.stale).toEqual([]);
    expect(s.view.gates.checkerRun).toBe(false);
  });
});
