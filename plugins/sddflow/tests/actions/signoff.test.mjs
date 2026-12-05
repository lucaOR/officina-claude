import { readFileSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { ActionError, checkLevel } from "../../src/actions/helpers.mjs";
import { acceptSplit, logWork, mark, markSeen, SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";

let init;

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "signoff-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
});

const SIGNOFF_NAMES = [
  "acceptEstimate", "acceptSplit", "closeCheck", "closeFinding", "confirmCriterion", "confirmInitiative", "confirmTicket", "defer",
  "endTask", "linkTicket", "logWork", "mark", "removeCriterion", "rule", "setUnknown", "startTask", "unlinkTicket", "writeSpec",
];
const VIEW_NAMES = ["markPersonaUsed", "markSeen"];
// The text and slot actions as they are today (Tasks 6 and 7 move them), so a sign-off name can never be one of them.
const TEXT_NAMES = ["addCriterion", "assignArea", "createEpic", "createTicket", "editCriterion", "editTicket", "importAcs", "renameArea", "renameEpic", "setEstimate", "setRefines"];
const SLOT_NAMES = ["linkCriteria", "proposeSplit", "recheckLinks", "recheckTicket", "runClustering"];

describe("sign-off actions", () => {
  it("logWork refuses hours given as a string", async () => {
    await expect(logWork(init, { ticket: "T1", date: "2026-01-02", hours: "2" })).rejects.toMatchObject({ status: 400 });
  });
  it("mark refuses a null body", async () => {
    await expect(mark(init, null)).rejects.toMatchObject({ status: 400 });
  });
  it("markSeen accepts undefined and {} but refuses {x:1}", async () => {
    await expect(markSeen(init, undefined)).resolves.toBeUndefined();
    await expect(markSeen(init, {})).resolves.toBeUndefined();
    await expect(markSeen(init, { x: 1 })).rejects.toMatchObject({ status: 400 });
  });
  it("SIGNOFF_ACTIONS and VIEW_ACTIONS hold exactly the names above", () => {
    expect(Object.keys(SIGNOFF_ACTIONS).sort()).toEqual(SIGNOFF_NAMES);
    expect(Object.keys(VIEW_ACTIONS).sort()).toEqual(VIEW_NAMES);
  });
  it("none of them is a text or slot action", () => {
    const mine = [...Object.keys(SIGNOFF_ACTIONS), ...Object.keys(VIEW_ACTIONS)];
    for (const n of [...TEXT_NAMES, ...SLOT_NAMES]) expect(mine).not.toContain(n);
  });
  it("signoff.ts imports neither the text module nor the runs module", () => {
    const src = readFileSync(join(import.meta.dirname, "../../src/actions/signoff.mjs"), "utf8");
    expect(src).not.toContain("./text");
    expect(src).not.toMatch(/from\s+["']\.[^"']*\/runs(\.ts)?["']/);
  });
  it("text.ts and runs.ts never import the signoff module", () => {
    for (const f of ["text", "runs"]) {
      expect(readFileSync(join(import.meta.dirname, `../../src/actions/${f}.mjs`), "utf8"), f).not.toMatch(/from\s+["'][^"']*signoff/);
    }
  });
  it("checkLevel refuses acceptSplit on an epic with today's message", async () => {
    const epic = join(init, "epics", (await createEpic(init, "Import")).id);
    expect(() => checkLevel(epic, "acceptSplit", SIGNOFF_ACTIONS.acceptSplit.level)).toThrow(new ActionError("acceptSplit runs on the initiative, not on an epic"));
    expect(() => checkLevel(init, "acceptSplit", SIGNOFF_ACTIONS.acceptSplit.level)).not.toThrow();
  });
  it("acceptSplit refuses giving both epic and newEpic, and neither", async () => {
    await expect(acceptSplit(init, { criterion: "C1", text: "t", epic: "E1", newEpic: "n" })).rejects.toMatchObject({ status: 400, message: "input: give exactly one of epic and newEpic" });
    await expect(acceptSplit(init, { criterion: "C1", text: "t" })).rejects.toMatchObject({ status: 400, message: "input: give exactly one of epic and newEpic" });
  });
});

describe("a body that is not an object", () => {
  // Where today's code accepts a value, that stays: markSeen reads `input ?? {}` (actions.ts markSeen), so null is an empty body.
  const accepted = new Set(["markSeen:null"]);
  const bodies = [["null", null], ["[]", []], ['"x"', "x"], ["3", 3]];
  const entries = Object.entries({ ...SIGNOFF_ACTIONS, ...VIEW_ACTIONS });
  it.each(entries.flatMap(([name, entry]) => bodies.map(([label, body]) => [name, label, body, entry])))(
    "%s refuses %s with a 400, never a TypeError",
    async (name, label, body, entry) => {
      if (accepted.has(`${name}:${label}`)) return;
      const err = await entry.run(init, body).then(() => undefined, (e) => e);
      expect(err).toBeInstanceOf(ActionError);
      expect(err).toMatchObject({ status: 400 });
    },
  );
});
