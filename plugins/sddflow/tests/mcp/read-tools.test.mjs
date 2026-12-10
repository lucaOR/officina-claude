import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { describeSnapshot } from "../../src/roles/context.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { RUN_ID_FOR_TESTS, writeFreshRun } from "./runs.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { makeProject } from "./fixture.mjs";

let p;
let tools;
const call = (name, args) => tools.get(name).call(args);

beforeEach(async () => {
  p = await makeProject();
  tools = new Map(buildRegistry(p.ctx).map((t) => [t.name, t]));
});

describe("read tools", () => {
  it("list_initiatives gives the slug, the title and the level", async () => {
    expect(await call("list_initiatives", {})).toEqual([{ slug: "x", title: "Big one", level: "initiative" }]);
  });
  it("get_snapshot on the epic starts with the digest describeSnapshot gives", async () => {
    const text = (await call("get_snapshot", { initiative: "x", epic: "E1" }));
    expect(text.startsWith(describeSnapshot(await loadSnapshot(p.epic)))).toBe(true);
  });
  it("get_brief gives the Brief the main session needs before editBrief, and refuses a stray key", async () => {
    await call("editBrief", { initiative: "x", description: "Ship the onboarding orchestrator whole.", references: [] });
    const text = await call("get_brief", { initiative: "x" });
    expect(text).toContain("Ship the onboarding orchestrator whole.");
    expect(text).toContain("<brief-data>");
    await expect(call("get_brief", { initiative: "x", epic: "E1" })).rejects.toThrow("unrecognized key");
  });
  it("get_item finds a Criterion by the code the screens show, and names an unknown code", async () => {
    expect(await call("get_item", { initiative: "x", epic: "E1", code: "E1.C1" })).toMatchObject({ id: "E1.C1", text: "A login form exists" });
    expect(await call("get_item", { initiative: "x", code: "C1" })).toMatchObject({ id: "C1", text: "Users can log in" });
    await expect(call("get_item", { initiative: "x", code: "C99" })).rejects.toThrow("C99");
  });
  it("refuses an initiative that is a path or unknown, an unknown epic, and a stray key", async () => {
    await expect(call("get_snapshot", { initiative: "../x" })).rejects.toThrow("unknown initiative: ../x");
    await expect(call("get_snapshot", { initiative: "nope" })).rejects.toThrow("unknown initiative");
    await expect(call("get_snapshot", { initiative: "x", epic: "E9" })).rejects.toThrow("unknown epic: E9");
    await expect(call("get_snapshot", { initiative: "x", epic: "../E1" })).rejects.toThrow("unknown epic");
    await expect(call("get_snapshot", { initiative: "x", extra: 1 })).rejects.toThrow("unrecognized key");
  });
  it("get_context refuses a run that is not open and answers on a fresh one", async () => {
    await expect(call("get_context", { run: RUN_ID_FOR_TESTS })).rejects.toThrow(`run ${RUN_ID_FOR_TESTS} is not open: not found`);
    await writeFreshRun(p, { role: "clarifier" });
    const text = (await call("get_context", { run: RUN_ID_FOR_TESTS }));
    expect(text).toContain("Initiative:");
    p.clock.now += 31 * 60_000;
    await expect(call("get_context", { run: RUN_ID_FOR_TESTS })).rejects.toThrow(`run ${RUN_ID_FOR_TESTS} is not open: expired`);
  });
  it("get_context refuses a closed run with its status", async () => {
    await writeFreshRun(p, { role: "clarifier", status: "done" });
    await expect(call("get_context", { run: RUN_ID_FOR_TESTS })).rejects.toThrow("is not open: done");
  });
  it("list_items gives the same items by initiative and by an open run, and refuses both", async () => {
    await writeFreshRun(p, { role: "persona:x", dir: p.init, level: "initiative" });
    const byInit = await call("list_items", { initiative: "x" });
    const byRun = await call("list_items", { run: RUN_ID_FOR_TESTS });
    expect(byRun).toEqual(byInit);
    expect((byInit).items.map((i) => i.id)).toEqual(["C1"]);
    await expect(call("list_items", { run: RUN_ID_FOR_TESTS, initiative: "x" })).rejects.toThrow("not both");
    await expect(call("list_items", {})).rejects.toThrow("initiative");
  });
  it("readModel runs on an epic by initiative and epic", async () => {
    expect(await call("readModel", { initiative: "x", epic: "E1" })).toMatchObject({ ok: true, links: expect.any(Array) });
  });
  it("list_items and readModel advertise run, initiative and epic", () => {
    for (const n of ["list_items", "readModel"]) {
      expect(Object.keys((tools.get(n).inputSchema.properties))).toEqual(expect.arrayContaining(["run", "initiative", "epic"]));
    }
  });
});
