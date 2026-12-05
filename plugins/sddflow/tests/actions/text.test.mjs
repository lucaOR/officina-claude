import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { schemaOf } from "../../src/actions/check.mjs";
import { ActionError } from "../../src/actions/helpers.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";
import {
  addBriefNote, addCriterion, editBrief, importAcs, renameInitiative, TEXT_ACTIONS, WRITER_ONLY_ACTIONS,
} from "../../src/actions/text.mjs";
import { BriefError, LIMITS, readBrief, writeBrief } from "../../src/store/brief.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative, readTitle, TITLE_MAX } from "../../src/store/initiative.mjs";

let init;
let epic;

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "text-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
  epic = join(init, "epics", (await createEpic(init, "Import")).id);
});

const TEXT_NAMES = ["addCriterion", "assignArea", "createEpic", "createTicket", "editCriterion", "editTicket", "importAcs", "renameArea", "renameEpic", "setEstimate", "setRefines"];
const LEVELS = {
  addCriterion: "both", editCriterion: "both", importAcs: "both", createEpic: "initiative", renameEpic: "initiative",
  createTicket: "epic", editTicket: "epic", assignArea: "epic", renameArea: "epic", setEstimate: "epic", setRefines: "epic",
};
const ROW = { kind: "criterion", text: "t", status: "open", date: "2026-01-02", source: "s", commit: "abcdef1" };

describe("text actions", () => {
  it("addCriterion on an epic without refines is 400, and on the initiative with refines is 400", async () => {
    await expect(addCriterion(epic, { text: "a" })).rejects.toMatchObject({ status: 400, message: "refines: expected a list" });
    await expect(addCriterion(init, { text: "a", refines: ["C1"] })).rejects.toMatchObject({ status: 400, message: "refines: unrecognized key" });
    await expect(addCriterion(init, { text: "a" })).resolves.toMatchObject({ id: "C1", text: "a" });
  });
  it("importAcs refuses a commit that is not hex", async () => {
    await expect(importAcs(init, { rows: [{ ...ROW, commit: "xyz" }] })).rejects.toMatchObject({ status: 400 });
  });
  it("TEXT_ACTIONS holds exactly the 11 names with today's levels, none shared with the other tables", () => {
    expect(Object.keys(TEXT_ACTIONS).sort()).toEqual(TEXT_NAMES);
    for (const [n, e] of Object.entries(TEXT_ACTIONS)) expect(e.level, n).toBe(LEVELS[n]);
    const others = [...Object.keys(SIGNOFF_ACTIONS), ...Object.keys(VIEW_ACTIONS)];
    for (const n of TEXT_NAMES) expect(others).not.toContain(n);
  });
  it("every text and writer-only action has an object input schema, and createTicket lists what it requires", () => {
    for (const [n, e] of Object.entries({ ...TEXT_ACTIONS, ...WRITER_ONLY_ACTIONS })) expect(e.input && schemaOf(e.input)?.type, n).toBe("object");
    expect(Object.keys(WRITER_ONLY_ACTIONS).sort()).toEqual(["addBriefNote", "editBrief", "renameInitiative"]);
    for (const e of Object.values(WRITER_ONLY_ACTIONS)) expect(e.level).toBe("initiative");
    const s = schemaOf(TEXT_ACTIONS.createTicket.input);
    expect([...s.required].sort()).toEqual(["title", "type", "verify"]);
    expect(Object.keys(s.properties)).toEqual(expect.arrayContaining(["description", "criteria"]));
  });
  it("addCriterion advertises an optional refines but still refuses it at the initiative", () => {
    const s = schemaOf(TEXT_ACTIONS.addCriterion.input);
    expect(s.required).toEqual(["text"]);
    expect(Object.keys(s.properties)).toEqual(["text", "refines"]);
  });
  // Every text action takes an object body. The checks refuse all four values, so no entry is an exception.
  it.each(Object.keys(TEXT_ACTIONS))("%s refuses null, [], a string and a number with a 400 ActionError", async (name) => {
    const dir = TEXT_ACTIONS[name].level === "epic" ? epic : init;
    for (const body of [null, [], "x", 3]) {
      const err = await TEXT_ACTIONS[name].run(dir, body).then(() => undefined, (e) => e);
      expect(err, `${name} ${JSON.stringify(body)}`).toBeInstanceOf(ActionError);
      expect((err).status).toBe(400);
    }
  });
});

describe("renameInitiative", () => {
  it("refuses a control character and 121 characters", async () => {
    await expect(renameInitiative(init, { title: "a\u0000b" })).rejects.toMatchObject({ status: 400, message: "title: title must be a single line without control characters" });
    await expect(renameInitiative(init, { title: "a".repeat(TITLE_MAX + 1) })).rejects.toMatchObject({ status: 400 });
  });
  it("falls back to the slug for blank text, as setTitle does", async () => {
    await expect(renameInitiative(init, { title: "  " })).resolves.toEqual({ title: "x" });
    expect(await readTitle(init)).toBe("x");
  });
  it("renames and refuses extra keys, null and an epic folder", async () => {
    await expect(renameInitiative(init, { title: "New" })).resolves.toEqual({ title: "New" });
    await expect(renameInitiative(init, { title: "n", x: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(renameInitiative(init, null)).rejects.toMatchObject({ status: 400 });
    await expect(renameInitiative(epic, { title: "n" })).rejects.toMatchObject({ status: 400, message: "renameInitiative runs on the initiative, not on an epic" });
  });
});

describe("editBrief and addBriefNote", () => {
  it("editBrief writes description and references and keeps notes", async () => {
    await addBriefNote(init, { text: "n1" });
    const b = await editBrief(init, { description: "d", references: [{ label: "L", target: "https://example.com" }] });
    expect(b.description).toBe("d");
    expect(b.notes).toHaveLength(1);
    expect(await readBrief(init)).toEqual(b);
  });
  it("editBrief refuses an extra key, null, a bad reference key and an epic folder", async () => {
    await expect(editBrief(init, { description: "d", references: [], x: 1 })).rejects.toMatchObject({ status: 400 });
    await expect(editBrief(init, null)).rejects.toMatchObject({ status: 400 });
    await expect(editBrief(init, { description: "d", references: [{ label: "L", target: "t", x: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(editBrief(epic, { description: "d", references: [] })).rejects.toMatchObject({ status: 400, message: "editBrief runs on the initiative, not on an epic" });
  });
  it("addBriefNote on an epic folder is refused with the level message", async () => {
    await expect(addBriefNote(epic, { text: "n" })).rejects.toMatchObject({ status: 400, message: "addBriefNote runs on the initiative, not on an epic" });
  });
  it("an over-limit write is a 400 with BriefError's message", async () => {
    const big = "x".repeat(LIMITS.description + 1);
    const want = await writeBrief(init, { description: big }).then(() => "", (e) => { expect(e).toBeInstanceOf(BriefError); return (e).message; });
    expect(want).not.toBe("");
    await expect(editBrief(init, { description: big, references: [] })).rejects.toMatchObject({ status: 400, message: want });
    await expect(addBriefNote(init, { text: "x".repeat(LIMITS.note + 1) })).rejects.toMatchObject({ status: 400, message: `a note must be text of at most ${LIMITS.note / 1000} KB` });
    await expect(addBriefNote(init, { text: "   " })).rejects.toBeInstanceOf(ActionError);
  });
});
