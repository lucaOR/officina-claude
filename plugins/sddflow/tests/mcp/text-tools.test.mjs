import { cp, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../../src/actions/text.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { LIMITS } from "../../src/store/brief.mjs";
import { editBrief } from "../../src/actions/text.mjs";
import { makeProject } from "./fixture.mjs";
import { tempDir } from "../helpers/tmp.mjs";

let p;
let tools;
const call = (name, args) => tools.get(name).call(args);

beforeEach(async () => {
  p = await makeProject();
  tools = new Map(buildRegistry(p.ctx).map((t) => [t.name, t]));
});

async function files(dir, rel = "") {
  const out = new Map();
  for (const e of await readdir(join(dir, rel), { withFileTypes: true })) {
    const path = join(rel, e.name);
    if (e.isDirectory()) for (const [k, v] of await files(dir, path)) out.set(k, v);
    else out.set(path, await readFile(join(dir, path), "utf8"));
  }
  return out;
}

describe("text tools", () => {
  it("registers one tool per text and writer-only action", () => {
    for (const n of [...Object.keys(TEXT_ACTIONS), ...Object.keys(WRITER_ONLY_ACTIONS)]) expect(tools.get(n)?.class, n).toBe("text");
  });
  it("addCriterion writes the same bytes as the action called directly on a copy", async () => {
    const copy = tempDir("copy-");
    await cp(p.init, copy, { recursive: true });
    await call("addCriterion", { initiative: "x", text: "Users can log out" });
    await TEXT_ACTIONS.addCriterion.run(copy, { text: "Users can log out" });
    const a = await files(p.init);
    const b = await files(copy);
    for (const f of ["imports.toml", "model.toml"]) if (b.has(f)) expect(a.get(f), f).toBe(b.get(f));
    expect(a.get("imports.toml")).toContain("Users can log out");
  });
  it("addCriterion at an epic takes refines, and at the initiative refuses it with the action's message", async () => {
    await expect(call("addCriterion", { initiative: "x", epic: "E1", text: "More", refines: ["C1"] })).resolves.toMatchObject({ text: "More" });
    await expect(call("addCriterion", { initiative: "x", text: "a", refines: ["C1"] })).rejects.toThrow("refines: unrecognized key");
  });
  it("advertises refines with its level note, and initiative as required", () => {
    const s = tools.get("addCriterion").inputSchema;
    expect(s.required).toEqual(["initiative", "text"]);
    expect(s.properties.refines.description).toMatch(/Required at an epic, refused at the initiative/);
    expect(s.additionalProperties).toBe(false);
  });
  it("createEpic works at the initiative and is refused at an epic", async () => {
    await expect(call("createEpic", { initiative: "x", title: "Second" })).resolves.toMatchObject({ id: "E2" });
    await expect(call("createEpic", { initiative: "x", epic: "E1", title: "Nested" })).rejects.toThrow("createEpic runs on the initiative, not on an epic");
  });
  it("refuses an unknown key in the body", async () => {
    await expect(call("createEpic", { initiative: "x", title: "T", surprise: 1 })).rejects.toThrow("unrecognized key");
  });
  it("refuses a run argument, and an initiative that is missing", async () => {
    await expect(call("createEpic", { run: "11111111-2222-3333-4444-555555555555", title: "T" })).rejects.toThrow("initiative: expected a slug");
    await expect(call("createEpic", { title: "T" })).rejects.toThrow("initiative: expected a slug");
  });
  it("editBrief over the limit keeps phase 1's refusal", async () => {
    const body = { description: "x".repeat(LIMITS.description + 1), references: [] };
    const direct = await editBrief(p.init, body).catch((e) => e);
    expect(direct).toMatchObject({ status: 400 });
    await expect(call("editBrief", { initiative: "x", ...body })).rejects.toMatchObject({ status: 400, message: (direct).message });
  });
  it("has no tool for a sign-off", () => {
    expect(tools.has("confirmCriterion")).toBe(false);
  });
});

describe("createInitiative", () => {
  it("makes an initiative that list_initiatives lists and get_snapshot opens", async () => {
    await expect(call("createInitiative", { slug: "billing", title: "Billing revamp" })).resolves.toEqual({ slug: "billing", title: "Billing revamp" });
    expect(await call("list_initiatives", {})).toContainEqual({ slug: "billing", title: "Billing revamp", level: "initiative" });
    await expect(call("get_snapshot", { initiative: "billing" })).resolves.toBeDefined();
  });
  it("uses the slug as the title when none is given", async () => {
    await expect(call("createInitiative", { slug: "ops" })).resolves.toEqual({ slug: "ops", title: "ops" });
  });
  it("refuses a slug that already exists", async () => {
    await expect(call("createInitiative", { slug: "x", title: "Again" })).rejects.toThrow("initiative x already exists");
  });
  it("refuses a slug that is not lowercase letters, digits and hyphens", async () => {
    await expect(call("createInitiative", { slug: "Bad Slug" })).rejects.toThrow(/slug/);
    expect(await call("list_initiatives", {})).toEqual([{ slug: "x", title: "Big one", level: "initiative" }]);
  });
  it("takes no initiative or epic, because it acts on the project", async () => {
    await expect(call("createInitiative", { slug: "y", initiative: "x" })).rejects.toThrow("initiative: unrecognized key");
    const s = tools.get("createInitiative").inputSchema;
    expect(s.required).toEqual(["slug"]);
    expect(Object.keys(s.properties).sort()).toEqual(["slug", "title"]);
  });
});
