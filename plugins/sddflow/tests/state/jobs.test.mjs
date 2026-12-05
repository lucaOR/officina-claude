import { dirname } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion } from "../../src/actions/text.mjs";
import { validateJob } from "../../src/state/jobs.mjs";
import { epicFolder } from "../server/epic-folder.mjs";

describe("validateJob", () => {
  let epic;
  let project;
  beforeEach(async () => {
    epic = await epicFolder(["Export works"]);
    project = dirname(dirname(dirname(dirname(dirname(epic)))));
  });
  const base = { initiative: "x", epic: "E1" };

  it("accepts runClustering on an epic that has a Criterion", async () => {
    await expect(validateJob(project, { action: "runClustering", ...base })).resolves.toBeUndefined();
    await addCriterion(epic, { text: "Another", refines: ["C1"] });
    await expect(validateJob(project, { action: "runClustering", ...base })).resolves.toBeUndefined();
  });

  it("refuses runClustering on an epic with no Criteria", async () => {
    const empty = await epicFolder([]);
    await expect(validateJob(dirname(dirname(dirname(dirname(dirname(empty))))), { action: "runClustering", ...base })).rejects.toThrow("no Criteria to cluster");
  });

  it("refuses runClustering without an epic with today's level message", async () => {
    await expect(validateJob(project, { action: "runClustering", initiative: "x" })).rejects.toThrow("runClustering runs on an epic, not on the initiative");
  });

  it("refuses an initiative-level action given an epic", async () => {
    await expect(validateJob(project, { action: "proposeSplit", ...base })).rejects.toThrow("proposeSplit runs on the initiative, not on an epic");
  });

  it("refuses an unknown action, slug and epic", async () => {
    await expect(validateJob(project, { action: "confirmInitiative", ...base })).rejects.toThrow("unknown action confirmInitiative");
    await expect(validateJob(project, { action: "runClustering", initiative: "nope", epic: "E1" })).rejects.toThrow("unknown initiative nope");
    await expect(validateJob(project, { action: "runClustering", initiative: "x", epic: "E9" })).rejects.toThrow("unknown epic E9");
  });

  it("checks the level of runChecks and verify, which have no Before", async () => {
    await expect(validateJob(project, { action: "runChecks", ...base })).resolves.toBeUndefined();
    await expect(validateJob(project, { action: "verify", initiative: "x" })).rejects.toThrow("verify runs on an epic, not on the initiative");
  });

  it("runs the Before of a ticket action", async () => {
    await expect(validateJob(project, { action: "recheckTicket", ...base, input: { ticket: "T9" } })).rejects.toThrow("unknown ticket T9");
  });
});
