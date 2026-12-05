import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { checkDigest, digestFor, isCriterionItem, relatedOf, textMap } from "../../src/core/model.mjs";
import { runAction } from "../helpers/actions.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { addItem, editItemText } from "../../src/store/imports.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { loadModel, mutateModel, recordCheckRun } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { seen } from "./seen.mjs";

const base = { kind: "criterion", text: "", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
let init;
let e1;

/** Record a fresh checker run over the initiative's Criteria and the epic Criteria below them. */
async function fresh(d) {
  const s = await loadSnapshot(d);
  await recordCheckRun(d, "2026-12-04T00:00:00Z", checkDigest(s.items.filter(isCriterionItem).map((i) => ({ id: i.id, text: i.text })), relatedOf(s)));
}

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "init-actions-"));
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

describe("initiative actions", () => {
  it("an action at the wrong level is refused", async () => {
    await expect(runAction(init, "linkTicket", { ticket: "T1", criterion: "C1" })).rejects.toMatchObject({ status: 400, message: "linkTicket runs on an epic, not on the initiative" });
    await expect(runAction(e1, "createEpic", { title: "X" })).rejects.toMatchObject({ status: 400, message: "createEpic runs on the initiative, not on an epic" });
  });

  it("createEpic and renameEpic", async () => {
    expect(await runAction(init, "createEpic", { title: "Auth" })).toEqual({ id: "E2", title: "Auth" });
    await runAction(init, "renameEpic", { epic: "E2", title: "Authentication" });
    expect((await loadSnapshot(init)).epics.map((e) => [e.id, e.title])).toEqual([["E1", "Import"], ["E2", "Authentication"]]);
    await expect(runAction(init, "renameEpic", { epic: "../x", title: "Y" })).rejects.toMatchObject({ status: 400 });
    await expect(runAction(init, "createEpic", { title: "  " })).rejects.toMatchObject({ status: 400 });
  });

  it("an initiative Criterion with no epic cannot be confirmed", async () => {
    await runAction(init, "confirmInitiative", await seen(init));
    await fresh(init);
    await expect(runAction(init, "confirmCriterion", { id: "C2" })).rejects.toThrow(/C2 has no epic Criterion yet/);
    await runAction(init, "confirmCriterion", { id: "C1" });
    const m = await loadModel(init);
    const s = await loadSnapshot(init);
    expect(m.confirmations.find((c) => c.kind === "criterion" && c.id === "C1")?.digest).toBe(digestFor("criterion", "C1", { C1: "Users are imported" }, m));
    expect(textMap(s.items, [])["C1"]).toBe("Users are imported");
  });

  it("a refined initiative Criterion cannot be removed", async () => {
    const e2 = await createEpic(init, "Other");
    await addItem(join(init, "epics", e2.id), { ...base, text: "Second" });
    await mutateModel(join(init, "epics", e2.id), (m) => {
      m.refines.push({ criterion: "C1", initiative: "C1" });
    });
    const before = await readFile(join(init, "imports.toml"), "utf8");
    await expect(runAction(init, "removeCriterion", { id: "C1" })).rejects.toThrow("C1 is refined by E1.C1, E2.C1: change what they refine first");
    expect(await readFile(join(init, "imports.toml"), "utf8")).toBe(before);
    await runAction(init, "removeCriterion", { id: "C2" });
    expect((await loadSnapshot(init)).items.map((i) => i.id)).toEqual(["C1"]);
  });

  it("an epic edit leaves initiative confirmations alone but asks for a new initiative check", async () => {
    await runAction(init, "confirmInitiative", await seen(init));
    await fresh(init);
    await runAction(init, "confirmCriterion", { id: "C1" });
    await editItemText(e1, "C1", "Rows map to users");
    expect((await loadSnapshot(init)).view.stale).toEqual([]);
    await expect(runAction(init, "confirmCriterion", { id: "C1" })).rejects.toThrow(/checker has not run/);
  });
});
