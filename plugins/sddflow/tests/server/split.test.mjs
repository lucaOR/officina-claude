import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { addCriterion, importAcs } from "../../src/actions/text.mjs";
import { acceptSplit } from "../../src/actions/signoff.mjs";
import { runAction } from "../helpers/actions.mjs";
import { createEpic, listEpics } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { loadItems } from "../../src/store/imports.mjs";
import { loadModel } from "../../src/store/model.mjs";

let init;
let e1;

/** An initiative with C1 and C2, and epic E1 "Import" holding one Criterion that refines C1. */
async function build() {
  const root = await mkdtemp(join(tmpdir(), "split-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
  await addCriterion(init, { text: "Users are imported" });
  await addCriterion(init, { text: "Users sign in" });
  e1 = join(init, "epics", (await createEpic(init, "Import")).id);
  await addCriterion(e1, { text: "Rows map to accounts", refines: ["C1"] });
}

const read = (f) => readFile(f, "utf8").catch(() => null);
const state = async () => [await read(join(init, "imports.toml")), await read(join(init, "model.toml")), await readdir(join(init, "epics"))];
const p = (text, epic, newEpic = null) => ({ text, epic, newEpic });

beforeEach(build);

describe("proposeEpicCriteria", () => {
  it("checks and writes nothing", async () => {
    const tool = buildTools({ initDir: init }).splitter.find((t) => t.name === "proposeEpicCriteria");
    const before = await state();
    expect(await tool.run({ criteria: [p("a", "E1", "New")] })).toEqual({ ok: false, error: "give epic or newEpic, not both" });
    expect(await tool.run({ criteria: [p("a", null)] })).toEqual({ ok: false, error: "give epic or newEpic" });
    expect(await tool.run({ criteria: [p("a", "E9")] })).toEqual({ ok: false, error: "unknown epic E9" });
    expect(await tool.run({ criteria: [p("a", "E1"), p("b", null, "Auth")] })).toEqual({ ok: true, proposals: 2 });
    expect(await state()).toEqual(before);
  });
});

describe("proposeSplit", () => {
  it("refuses an epic and an unknown Criterion before any agent would start", async () => {
    await expect(runAction(e1, "proposeSplit", { criterion: "C1" })).rejects.toThrow("proposeSplit runs on the initiative, not on an epic");
    await expect(runAction(init, "proposeSplit", { criterion: "C9" })).rejects.toMatchObject({ status: 400 });
  });
});

describe("acceptSplit", () => {
  it("into an existing epic", async () => {
    const r = await acceptSplit(init, { criterion: "C1", text: "Rows map", epic: "E1" });
    expect(r).toEqual({ epic: "E1", id: expect.any(String), code: "E1.C2" });
    const m = await loadModel(e1);
    expect(m.refines).toContainEqual({ criterion: r.id, initiative: "C1" });
  });

  it("with a new epic creates it", async () => {
    const r = await acceptSplit(init, { criterion: "C2", text: "SSO works", newEpic: "Auth" });
    expect(r).toMatchObject({ epic: "E2", code: "E2.C1" });
    expect(await listEpics(init)).toContainEqual({ id: "E2", title: "Auth" });
    expect((await loadItems(join(init, "epics", "E2"))).map((i) => i.text)).toEqual(["SSO works"]);
  });

  it("needs exactly one target", async () => {
    await expect(acceptSplit(init, { criterion: "C1", text: "x", epic: "E1", newEpic: "Auth" })).rejects.toMatchObject({ status: 400 });
    await expect(acceptSplit(init, { criterion: "C1", text: "x" })).rejects.toMatchObject({ status: 400 });
  });

  it("validates before it creates an epic", async () => {
    await expect(acceptSplit(init, { criterion: "C9", text: "x", newEpic: "Auth" })).rejects.toMatchObject({ status: 400 });
    await expect(acceptSplit(init, { criterion: "C1", text: "  ", newEpic: "Auth" })).rejects.toMatchObject({ status: 400 });
    await expect(acceptSplit(init, { criterion: "C1", text: "x", epic: "E9" })).rejects.toMatchObject({ status: 400 });
    expect((await listEpics(init)).map((e) => e.id)).toEqual(["E1"]);
  });

  it("runs on the initiative only", async () => {
    await expect(runAction(e1, "acceptSplit", { criterion: "C1", text: "x", epic: "E1" })).rejects.toThrow("acceptSplit runs on the initiative, not on an epic");
  });
});

describe("an epic Criterion is never left without refines", () => {
  const breakModel = () => writeFile(join(e1, "model.toml"), "this is = not [valid\n");

  it("addCriterion rolls the item back when the refine write fails", async () => {
    const before = (await loadItems(e1)).length;
    await breakModel();
    await expect(addCriterion(e1, { text: "Another", refines: ["C1"] })).rejects.toThrow();
    expect(await loadItems(e1)).toHaveLength(before);
  });

  it("importAcs rolls the row back when the refine write fails", async () => {
    const before = (await loadItems(e1)).length;
    await breakModel();
    const row = { kind: "criterion", text: "Imp", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
    await expect(importAcs(e1, { rows: [row], refines: ["C1"] })).rejects.toThrow();
    expect(await loadItems(e1)).toHaveLength(before);
  });

  it("acceptSplit rolls the item back when the refine write fails", async () => {
    const before = (await loadItems(e1)).length;
    await breakModel();
    await expect(acceptSplit(init, { criterion: "C1", text: "Rows map", epic: "E1" })).rejects.toThrow();
    expect(await loadItems(e1)).toHaveLength(before);
  });
});

describe("createEpic and renameEpic errors", () => {
  it("a blank title and an unknown epic are 400, other failures propagate", async () => {
    await expect(runAction(init, "createEpic", { title: "ok" })).resolves.toMatchObject({ id: "E2" });
    await expect(runAction(init, "renameEpic", { epic: "E9", title: "x" })).rejects.toMatchObject({ status: 400, message: "unknown epic E9" });
    // a title the store refuses
    await expect(runAction(init, "createEpic", { title: "a".repeat(400) })).rejects.toMatchObject({ status: 400 });
    // an unwritable epics/ is not the caller's mistake
    await writeFile(join(init, "epics", "E3"), "a file where the folder goes");
    const failure = await runAction(init, "createEpic", { title: "next" }).catch((e) => e);
    expect(failure).toBeInstanceOf(Error);
    expect((failure).status).not.toBe(400);
  });
});
