import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { roleContext } from "../../src/roles/context.mjs";
import { ROLE_LEVEL } from "../../src/roles/roles.mjs";
import { buildTools, codeTable } from "../../src/roles/tools.mjs";
import { briefDigest, EMPTY_BRIEF } from "../../src/core/readiness.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";

const base = { kind: "criterion", text: "", status: "open", date: "2026-12-04", source: "n.yaml", commit: "abc1234" };
let init;
let e1;
let e2;

const tool = (dir, role, name) => buildTools({ initDir: dir })[role].find((t) => t.name === name);
const confirmInitiative = async () => {
  await mutateModel(init, (m) => { m.confirmations.push({ kind: "initiative", id: "initiative", digest: briefDigest(EMPTY_BRIEF), at: "2026-12-04" }); });
};

beforeEach(async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-levels-"));
  init = (await initInitiative(root, "x", [], "Big one")).dir;
  await addItem(init, { ...base, text: "Users are imported" });
  await addItem(init, { ...base, text: "Users sign in" });
  e1 = join(init, "epics", (await createEpic(init, "Import")).id);
  e2 = join(init, "epics", (await createEpic(init, "Sign in")).id);
  await addItem(e1, { ...base, text: "Rows map to accounts" });
  await addItem(e2, { ...base, text: "Sessions start" });
  await mutateModel(e1, (m) => { m.refines.push({ criterion: "C1", initiative: "C1" }); });
  await mutateModel(e2, (m) => { m.refines.push({ criterion: "C1", initiative: "C2" }); });
});

describe("a role runs at its level", () => {
  it("ROLE_LEVEL names the level of every role", () => {
    expect(ROLE_LEVEL).toEqual({ clarifier: "initiative", splitter: "initiative", checker: "both", spec: "epic", clusterer: "epic", linker: "epic", tickets: "epic", verify: "epic", replan: "epic" });
  });
});

describe("the role context at each level", () => {
  it("the epic checker reads the refined initiative Criteria", async () => {
    const p = roleContext("checker", await loadSnapshot(e1));
    expect(p).toContain("<refined-data>");
    expect(p).toContain("- C1 Users are imported (unconfirmed)");
    expect(p).not.toContain("Users sign in");
    expect(p).toContain("E1.C1");
    expect(p).not.toContain("<below-data>");
  });

  it("the initiative checker reads the epic Criteria below", async () => {
    const p = roleContext("checker", await loadSnapshot(init));
    expect(p).toContain("<below-data>");
    expect(p).toContain("E1 Import:");
    expect(p).toContain("- E1.C1 Rows map to accounts (refines C1)");
    expect(p).toContain("E2 Sign in:");
    expect(p).toContain("- E2.C1 Sessions start (refines C2)");
    expect(p).not.toContain("<refined-data>");
  });

  it("the initiative checker prompt names the three kinds and the restatement rule", async () => {
    const prompt = await readFile(join(import.meta.dirname, "../../agents/checker-initiative.md"), "utf8");
    for (const w of ["conflict", "hole", "not-enough", "restatement", "never confirm"]) expect(prompt).toMatch(new RegExp(w, "i"));
  });

  it("the splitter reads the focus Criterion's refiners and every epic header", async () => {
    const p = roleContext("splitter", await loadSnapshot(init), "C2");
    expect(p).toContain("E1 Import:");
    expect(p).toContain("E2 Sign in:");
    expect(p).toContain("- E2.C1 Sessions start (refines C2)");
    expect(p).not.toContain("Rows map to accounts");
    expect(p).toContain("<criteria-data>");
  });

  it("an epic role reads qualified codes, the refined Criteria and the refines", async () => {
    const p = roleContext("tickets", await loadSnapshot(e1));
    expect(p).toContain("- E1.C1 [draft] Rows map to accounts (refines C1)");
    expect(p).toContain("<refined-data>");
    expect(p).not.toContain("Users sign in");
  });
});

describe("agent tools by level", () => {
  it("an epic tool refuses a bare code", async () => {
    const add = tool(e1, "checker", "addCheck");
    expect(await add.run({ kind: "hole", text: "t", refs: ["C1"] })).toEqual({ ok: false, error: "name an epic Criterion as E1.C1" });
    expect((await loadModel(e1)).checks).toEqual([]);
    expect(await add.run({ kind: "hole", text: "t", refs: ["E1.C1"] })).toMatchObject({ ok: true });
    expect((await loadModel(e1)).checks[0].refs).toEqual(["C1"]);
  });

  it("an epic tool refuses a code of another epic and a bare ticket code", async () => {
    const add = tool(e1, "checker", "addCheck");
    expect(await add.run({ kind: "hole", text: "t", refs: ["E2.C1"] })).toEqual({ ok: false, error: "E2.C1 is not a Criterion of E1" });
    const t = await codeTable(e1);
    expect(() => t.toTicket("T4")).toThrow("name an epic ticket as E1.T4");
    expect(() => t.toId("K2")).toThrow("name an epic check as E1.K2");
    expect(() => t.toId("R1")).toThrow("name an epic requirement as E1.R1");
  });

  it("codeTable maps qualified ticket, check and requirement codes to stored ids", async () => {
    await mutateModel(e1, (m) => {
      m.checks.push({ id: "K2", kind: "hole", text: "t", refs: [], status: "open", closedReason: "" });
      m.reqs.push({ id: "Q1", criterion: "C1", relation: "implements", text: "r" });
    });
    const t = await codeTable(e1);
    expect(t.toId("E1.K2")).toBe("K2");
    expect(t.toId("E1.R1")).toBe("Q1");
    expect(t.show("Q1")).toBe("E1.R1");
  });

  it("readModel and resolveCheck use the codes the epic screens show", async () => {
    await mutateModel(e1, (m) => { m.checks.push({ id: "K2", kind: "hole", text: "t", refs: ["C1"], status: "open", closedReason: "" }); });
    const read = (await tool(e1, "checker", "readModel").run({}));
    expect(read.checks).toMatchObject([{ id: "E1.K2", refs: ["E1.C1"] }]);
    expect(await tool(e1, "checker", "resolveCheck").run({ id: "K2", reason: "r" })).toEqual({ ok: false, error: "name an epic check as E1.K2" });
    expect(await tool(e1, "checker", "resolveCheck").run({ id: "E1.K2", reason: "answered in E1.C1" })).toEqual({ ok: true });
    expect((await loadModel(e1)).checks[0].status).toBe("closed");
  });

  it("an initiative check may name epic Criteria", async () => {
    const add = tool(init, "checker", "addCheck");
    expect(await add.run({ kind: "conflict", text: "t", refs: ["C1", "E1.C1"] })).toMatchObject({ ok: true });
    expect((await loadModel(init)).checks[0].refs).toEqual(["C1", "E1.C1"]);
    expect(await add.run({ kind: "hole", text: "t", refs: ["E1.C9"] })).toMatchObject({ ok: false });
  });

  it("an epic tool is locked until the initiative is confirmed", async () => {
    const add = tool(e1, "tickets", "add_ticket");
    const input = { title: "T", type: "story", verify: "v", criteria: ["E1.C1"] };
    expect(await add.run(input)).toMatchObject({ ok: false, locked: true });
    await confirmInitiative();
    expect(await add.run(input)).toMatchObject({ ok: true });
  });
});
