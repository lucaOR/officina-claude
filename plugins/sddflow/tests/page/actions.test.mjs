import { cp, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { PAGE_ACTIONS, runPageAction } from "../../src/page/actions.mjs";
import { RUN_ACTIONS } from "../../src/actions/runs.mjs";
import { TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../../src/actions/text.mjs";
import { ActionError } from "../../src/actions/error.mjs";
import { epicFolder } from "../server/epic-folder.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const PAGE_NAMES = [
  "acceptEstimate", "acceptSplit", "closeCheck", "closeFinding", "confirmCriterion", "confirmInitiative", "confirmTicket", "defer", "deleteEpic", "deleteInitiative", "deleteTicket", "endTask",
  "linkTicket", "logWork", "mark", "markPersonaUsed", "markSeen", "removeCriterion", "rule", "setUnknown", "startTask", "unlinkTicket", "writeSpec",
];

/** Every file under a folder with its bytes, so a refused action can be shown to have written nothing. */
async function bytes(dir) {
  const out = {};
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out[join(e.parentPath, e.name)] = await readFile(join(e.parentPath, e.name), "utf8");
  }
  return out;
}

describe("PAGE_ACTIONS", () => {
  it("is exactly the twenty-three sign-off, view and delete actions", () => {
    expect(Object.keys(PAGE_ACTIONS).sort()).toEqual(PAGE_NAMES);
  });

  it("is frozen and has no prototype", () => {
    expect(Object.isFrozen(PAGE_ACTIONS)).toBe(true);
    expect(Object.getPrototypeOf(PAGE_ACTIONS)).toBeNull();
    expect(() => {
      (PAGE_ACTIONS).editCriterion = TEXT_ACTIONS.editCriterion;
    }).toThrow();
  });

  it("no entry carries an input check, so runPageAction has none to parse", () => {
    for (const [name, entry] of Object.entries(PAGE_ACTIONS)) expect(entry.input, name).toBeUndefined();
  });
});

describe("runPageAction", () => {
  it.each([...Object.keys(TEXT_ACTIONS), ...Object.keys(RUN_ACTIONS), ...Object.keys(WRITER_ONLY_ACTIONS), "__proto__", "constructor", "toString", "nope"])(
    "refuses %s with 404 and writes nothing",
    async (name) => {
      const epic = await epicFolder(["Export works"]);
      const copy = tempDir("page-actions-");
      await cp(resolve(epic, "..", ".."), copy, { recursive: true });
      const before = await bytes(copy);
      for (const dir of [copy, join(copy, "epics", "E1")]) {
        const failure = await runPageAction(dir, name, {}).catch((e) => e);
        expect(failure).toBeInstanceOf(ActionError);
        expect(failure).toMatchObject({ status: 404, message: `unknown action ${name}` });
      }
      expect(await bytes(copy)).toEqual(before);
      expect(Object.keys(before).length).toBeGreaterThan(3);
    },
  );

  it("refuses an action at the wrong level before it runs", async () => {
    const epic = await epicFolder(["Export works"]);
    await expect(runPageAction(epic, "confirmInitiative", {})).rejects.toMatchObject({ status: 400, message: "confirmInitiative runs on the initiative, not on an epic" });
  });

  it("runs a view action and returns what the entry returns", async () => {
    const epic = await epicFolder(["Export works"]);
    await expect(runPageAction(epic, "markSeen", {})).resolves.toBeUndefined();
  });

  it("an entry refuses a body that is not an object with a 400", async () => {
    const epic = await epicFolder(["Export works"]);
    await expect(runPageAction(epic, "mark", "x")).rejects.toMatchObject({ status: 400 });
  });
});
