import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { runAction } from "../helpers/actions.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { recordRun } from "./check-run.mjs";
import { seen } from "./seen.mjs";

const base = { kind: "criterion", text: "", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
const ticket = { title: "Map rows", type: "story", description: "", verify: "v" };
let init;
let e1;
let e2;

/** An epic Criterion added as a draft that refines the given initiative Criteria. */
async function epicCriterion(dir, text, refines) {
  const item = await addItem(dir, { ...base, text });
  await mutateModel(dir, (m) => {
    for (const r of refines) m.refines.push({ criterion: item.id, initiative: r });
  });
  return item.id;
}

/** An initiative with C1, C2 and epics E1 (C1 refines C1, C2 refines C2, C3 refines C1) and E2 (C1 refines C1). */
async function build(confirmed) {
  const root = await mkdtemp(join(tmpdir(), "epic-actions-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
  await addItem(init, { ...base, text: "Users are imported" });
  await addItem(init, { ...base, text: "Users sign in" });
  e1 = join(init, "epics", (await createEpic(init, "Import")).id);
  e2 = join(init, "epics", (await createEpic(init, "Sign in")).id);
  await epicCriterion(e1, "Rows map to accounts", ["C1"]);
  await epicCriterion(e1, "Logins are recorded", ["C2"]);
  await epicCriterion(e1, "Duplicates are merged", ["C1"]);
  await epicCriterion(e2, "Sessions start", ["C1"]);
  await recordRun(init);
  await runAction(init, "confirmInitiative", await seen(init));
  for (const c of confirmed) await runAction(init, "confirmCriterion", { id: c });
}

/** A ticket at E1 serving E1.C1, with a fresh epic check, so E1.C1 can be confirmed. */
async function ready() {
  await runAction(e1, "createTicket", { ...ticket, criteria: ["C1"] });
  await recordRun(e1);
}

beforeEach(() => build(["C1", "C2"]));

describe("epic actions", () => {
  it("an epic write sees the initiative confirmation", async () => {
    await build([]);
    // build() confirmed the initiative; a fresh one that is not yet confirmed shows the refusal
    const root = await mkdtemp(join(tmpdir(), "epic-actions-"));
    const i = (await initInitiative(root, "y", [], "Other")).dir;
    await addItem(i, { ...base, text: "A" });
    const dir = join(i, "epics", (await createEpic(i, "E")).id);
    await epicCriterion(dir, "B", ["C1"]);
    await expect(runAction(dir, "createTicket", { ...ticket, criteria: ["C1"] })).rejects.toThrow(/the initiative is not confirmed/);
    await recordRun(i);
    await runAction(i, "confirmInitiative", await seen(i));
    await expect(runAction(dir, "createTicket", { ...ticket, criteria: ["C1"] })).resolves.toBe("T1");
  });

  it("addCriterion in an epic needs what it refines", async () => {
    const item = (await runAction(e1, "addCriterion", { text: "Rows map", refines: ["C1"] }));
    expect((await loadModel(e1)).refines.filter((r) => r.criterion === item.id)).toEqual([{ criterion: item.id, initiative: "C1" }]);
    await expect(runAction(e1, "addCriterion", { text: "X", refines: [] })).rejects.toMatchObject({ status: 400 });
    await expect(runAction(e1, "addCriterion", { text: "X", refines: ["C9"] })).rejects.toThrow(/unknown initiative Criterion C9/);
    await expect(runAction(e1, "addCriterion", { text: "X" })).rejects.toMatchObject({ status: 400 });
    expect((await loadSnapshot(e1)).items.map((i) => i.text)).not.toContain("X");
  });

  it("setRefines replaces the rows and makes the confirmation stale", async () => {
    await ready();
    await runAction(e1, "confirmCriterion", { id: "C1" });
    expect((await loadSnapshot(e1)).view.stale).toEqual([]);
    await runAction(e1, "setRefines", { id: "C1", refines: ["C1", "C2"] });
    expect((await loadModel(e1)).refines.filter((r) => r.criterion === "C1").map((r) => r.initiative)).toEqual(["C1", "C2"]);
    expect((await loadSnapshot(e1)).view.stale).toContain("C1");
    await expect(runAction(e1, "setRefines", { id: "C1", refines: [] })).rejects.toMatchObject({ status: 400 });
    await expect(runAction(e1, "setRefines", { id: "C1", refines: ["C9"] })).rejects.toThrow(/unknown initiative Criterion C9/);
  });

  it("an epic Criterion is confirmed only on confirmed initiative Criteria", async () => {
    await build(["C1"]);
    await runAction(e1, "createTicket", { ...ticket, criteria: ["C2"] });
    await recordRun(e1);
    await expect(runAction(e1, "confirmCriterion", { id: "C2" })).rejects.toThrow("C2 is not confirmed yet");
  });

  it("an initiative text edit cascades down", async () => {
    await ready();
    await runAction(e1, "confirmCriterion", { id: "C1" });
    await runAction(e1, "confirmTicket", { id: "T1" });
    await runAction(e1, "linkTicket", { ticket: "T1", criterion: "C3" });
    await runAction(init, "editCriterion", { id: "C1", text: "Users and groups are imported" });
    const s = await loadSnapshot(e1);
    expect(s.view.stale).toContain("C1");
    expect(s.view.paused).toContain("T1");
    await recordRun(init);
    await recordRun(e1);
    await expect(runAction(e1, "confirmCriterion", { id: "C3" })).rejects.toThrow("C1 changed since it was confirmed");
    await runAction(init, "confirmCriterion", { id: "C1" });
    await recordRun(e1);
    await expect(runAction(e1, "confirmCriterion", { id: "C3" })).resolves.toBeUndefined();
  });

  it("a refine naming a removed initiative Criterion blocks the confirmation", async () => {
    await ready();
    await mutateModel(e1, (m) => {
      m.refines.push({ criterion: "C1", initiative: "C9" });
    });
    await recordRun(e1);
    await expect(runAction(e1, "confirmCriterion", { id: "C1" })).rejects.toThrow("C9 is not confirmed yet");
  });

  it("epics are independent", async () => {
    await mutateModel(e1, (m) => {
      m.checks.push({ id: "K1", kind: "conflict", text: "clash", refs: ["C3"], status: "open", closedReason: "" });
    });
    await runAction(e2, "createTicket", { ...ticket, criteria: ["C1"] });
    await recordRun(e2);
    await expect(runAction(e2, "confirmCriterion", { id: "C1" })).resolves.toBeUndefined();
  });

  it("importAcs at both levels", async () => {
    const row = { kind: "criterion", text: "Imported", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
    const out = (await runAction(e1, "importAcs", { rows: [row], refines: ["C1"] }));
    expect(out).toHaveLength(1);
    expect((await loadModel(e1)).refines.filter((r) => r.criterion === out[0].id)).toEqual([{ criterion: out[0].id, initiative: "C1" }]);
    await expect(runAction(e1, "importAcs", { rows: [row] })).rejects.toMatchObject({ status: 400 });
    await expect(runAction(e1, "importAcs", { rows: [row], refines: ["C9"] })).rejects.toThrow(/unknown initiative Criterion C9/);
    await expect(runAction(init, "importAcs", { rows: [row], refines: ["C1"] })).rejects.toMatchObject({ status: 400 });
  });

  it("removeCriterion in an epic drops its refine rows", async () => {
    await runAction(e1, "removeCriterion", { id: "C3" });
    const m = await loadModel(e1);
    expect(m.refines.some((r) => r.criterion === "C3")).toBe(false);
    expect(m.refines.length).toBe(2);
  });
});
