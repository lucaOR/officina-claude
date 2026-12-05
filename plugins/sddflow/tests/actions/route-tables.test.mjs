import { beforeAll, describe, expect, it } from "../helpers/expect.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";
import { TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../../src/actions/text.mjs";
import { ActionError as ErrorFromModule } from "../../src/actions/error.mjs";
import { RUN_ACTIONS } from "../../src/actions/runs.mjs";
import { ACTION_NAMES, LEVEL, runAction, SLOT_ACTIONS } from "../helpers/actions.mjs";
import { ActionError } from "../../src/actions/helpers.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Characterization of the action tables (the page serves two of them, the writer the others).
const TODAY_LEVEL = {
  mark: "epic",
  setUnknown: "epic",
  markSeen: "both",
  writeSpec: "epic",
  rule: "both",
  defer: "both",
  acceptEstimate: "epic",
  setEstimate: "epic",
  logWork: "epic",
  startTask: "epic",
  endTask: "epic",
  confirmCriterion: "both",
  confirmTicket: "epic",
  confirmInitiative: "initiative",
  linkTicket: "epic",
  unlinkTicket: "epic",
  createTicket: "epic",
  editTicket: "epic",
  assignArea: "epic",
  renameArea: "epic",
  closeCheck: "both",
  closeFinding: "initiative",
  markPersonaUsed: "both",
  addCriterion: "both",
  editCriterion: "both",
  createEpic: "initiative",
  renameEpic: "initiative",
  removeCriterion: "both",
  importAcs: "both",
  setRefines: "epic",
  acceptSplit: "initiative",
  runClustering: "epic",
  linkCriteria: "epic",
  recheckLinks: "epic",
  recheckTicket: "epic",
  proposeSplit: "initiative",
};

const TODAY_NAMES = [
  "acceptEstimate",
  "acceptSplit",
  "addCriterion",
  "assignArea",
  "closeCheck",
  "closeFinding",
  "confirmCriterion",
  "confirmInitiative",
  "confirmTicket",
  "createEpic",
  "createTicket",
  "defer",
  "editCriterion",
  "editTicket",
  "endTask",
  "importAcs",
  "linkCriteria",
  "linkTicket",
  "logWork",
  "mark",
  "markPersonaUsed",
  "markSeen",
  "proposeSplit",
  "recheckLinks",
  "recheckTicket",
  "removeCriterion",
  "renameArea",
  "renameEpic",
  "rule",
  "runClustering",
  "setEstimate",
  "setRefines",
  "setUnknown",
  "startTask",
  "unlinkTicket",
  "writeSpec",
];

describe("route tables", () => {
  it("LEVEL is today's map", () => {
    expect(LEVEL).toEqual(TODAY_LEVEL);
  });
  it("ACTION_NAMES is today's 36 names", () => {
    expect(TODAY_NAMES).toHaveLength(36);
    expect([...ACTION_NAMES].sort()).toEqual(TODAY_NAMES);
  });
  it("every sign-off and view-state entry has today's level", () => {
    const entries = Object.entries({ ...SIGNOFF_ACTIONS, ...VIEW_ACTIONS });
    expect(entries).toHaveLength(20);
    for (const [name, entry] of entries) expect(entry.level, name).toBe(TODAY_LEVEL[name]);
  });
  it("every text entry has today's level", () => {
    const entries = Object.entries(TEXT_ACTIONS);
    expect(entries).toHaveLength(11);
    for (const [name, entry] of entries) expect(entry.level, name).toBe(TODAY_LEVEL[name]);
  });
  it("the sign-off, view-state and text tables are disjoint", () => {
    const names = [...Object.keys(SIGNOFF_ACTIONS), ...Object.keys(VIEW_ACTIONS), ...Object.keys(TEXT_ACTIONS)];
    expect(names).toHaveLength(31);
    expect(new Set(names).size).toBe(31);
  });
  it("the four tables are pairwise disjoint and their union is ACTION_NAMES", () => {
    const tables = [SIGNOFF_ACTIONS, VIEW_ACTIONS, TEXT_ACTIONS, RUN_ACTIONS].map((x) => Object.keys(x));
    const names = tables.flat();
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual([...ACTION_NAMES].sort());
  });
  it("ActionError is one class whether it is imported from helpers or from error", () => {
    expect(ActionError).toBe(ErrorFromModule);
  });
  it("the writer-only actions are not facade routes", () => {
    for (const name of Object.keys(WRITER_ONLY_ACTIONS)) expect(ACTION_NAMES, name).not.toContain(name);
  });
  it("SLOT_ACTIONS is today's five entries with the same hold text", () => {
    expect([...SLOT_ACTIONS].sort()).toEqual([
      ["linkCriteria", "a link check"], ["proposeSplit", "a split"], ["recheckLinks", "a link check"], ["recheckTicket", "a link check"], ["runClustering", "clustering"],
    ]);
  });
  it("a sign-off is reachable from no other table", () => {
    for (const table of [VIEW_ACTIONS, TEXT_ACTIONS, RUN_ACTIONS]) {
      expect(Object.keys(table).filter((n) => /confirm|accept/.test(n))).toEqual([]);
    }
  });
});

describe("runAction", () => {
  let init;
  let epic;
  beforeAll(async () => {
    const root = await mkdtemp(join(tmpdir(), "route-"));
    init = (await initInitiative(root, "x", [], "Big one")).dir;
    epic = join(init, "epics", (await createEpic(init, "Epic")).id);
  });

  it("names that are not actions are unknown, including inherited ones", async () => {
    for (const name of ["constructor", "__proto__", "toString", "nope"]) {
      await expect(runAction(init, name, {})).rejects.toThrow(`unknown action ${name}`);
      await expect(runAction(epic, name, {})).rejects.toThrow(`unknown action ${name}`);
    }
  });

  // F4: a body that is not an object is a 400 ActionError at every action, never a TypeError.
  // `input ?? {}` turns a null body into {} in three actions, so null is accepted there and means "no body": markSeen
  // (src/actions/signoff.mjs:97), runClustering (clusteringBefore) and recheckLinks (recheckLinksBefore) in src/actions/runs.mjs.
  // Here the folders are empty, so markSeen succeeds, runClustering stops at "no Criteria" and recheckLinks at "not confirmed".
  const NULL_ACCEPTED = { markSeen: "accepted", runClustering: /^no Criteria to cluster$/, recheckLinks: /not confirmed/ };
  it.each([...ACTION_NAMES])("%s refuses null, [], a string and a number with a 400 ActionError", async (name) => {
    const dir = LEVEL[name] === "initiative" ? init : epic;
    for (const body of [null, [], "x", 3]) {
      const outcome = await runAction(dir, name, body).then(() => "accepted", (e) => e);
      if (body === null && Object.hasOwn(NULL_ACCEPTED, name)) {
        const want = NULL_ACCEPTED[name];
        if (want === "accepted") expect(outcome, `${name} null`).toBe("accepted");
        else expect((outcome).message, `${name} null`).toMatch(want);
        continue;
      }
      expect(outcome, `${name} ${JSON.stringify(body)}`).toBeInstanceOf(ActionError);
      expect((outcome).status).toBe(400);
    }
  });
});
