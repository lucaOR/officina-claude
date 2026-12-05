import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { ROLE_TOOLS, CONTROL_TOOLS, toolClass } from "../../src/roles/names.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { readRun, updateRun } from "../../src/state/records.mjs";
import { appendMemlog } from "../../src/store/memlog.mjs";
import { readRequirements } from "../../src/store/requirements.mjs";
import { callerOf, makeProject, T0 } from "./fixture.mjs";

let p;
let call;
beforeEach(async () => {
  p = await makeProject();
  call = callerOf(p.ctx);
});

const open = async (args) => ((await call("start_run", args))).runs[0].run;

describe("role tools", () => {
  it("registers every role and control tool once, with the class names.ts gives it", () => {
    const names = buildRegistry(p.ctx).map((t) => t.name);
    for (const n of [...new Set([...Object.values(ROLE_TOOLS).flat(), ...CONTROL_TOOLS])]) {
      expect(names.filter((x) => x === n), n).toHaveLength(1);
      expect(buildRegistry(p.ctx).find((t) => t.name === n)?.class, n).toBe(toolClass(n));
    }
  });
  it("requires run in every role tool's schema", () => {
    for (const t of buildRegistry(p.ctx).filter((x) => x.class === "role")) expect(t.inputSchema.required, t.name).toContain("run");
  });
  it("records a proposal with its input", async () => {
    const run = await open({ role: "clusterer", epic: "E1" });
    const input = { areas: [{ name: "Login", criteria: ["E1.C1"] }] };
    expect(await call("proposeAreas", { run, ...input })).toMatchObject({ ok: true });
    const rec = await readRun(p.state, run);
    expect(rec?.proposals).toEqual([{ name: "proposeAreas", ok: true, input }]);
  });
  it("records add_ticket with input null, and a refusal with its error", async () => {
    const run = await open({ role: "tickets", epic: "E1" });
    expect(await call("add_ticket", { run, title: "t", type: "story" })).toMatchObject({ locked: true });
    const rec = await readRun(p.state, run);
    expect(rec?.proposals[0]).toMatchObject({ name: "add_ticket", ok: false, input: null });
    expect(rec?.proposals[0].error).toContain("not confirmed");
  });
  it("refuses a tool outside the role's list", async () => {
    const run = await open({ role: "clusterer", epic: "E1" });
    await expect(call("add_ticket", { run, title: "t", type: "story" })).rejects.toThrow("add_ticket is not a tool of the clusterer");
    expect((await readRun(p.state, run))?.proposals).toEqual([]);
  });
  it("refuses a call with no run, an unknown run, a done run and an expired run", async () => {
    await expect(call("proposeAreas", { areas: [] })).rejects.toThrow("run: expected a string");
    const missing = "99999999-2222-3333-4444-555555555555";
    await expect(call("proposeAreas", { run: missing, areas: [] })).rejects.toThrow(`run ${missing} is not open: not found`);
    const done = await open({ role: "clusterer", epic: "E1" });
    await call("end_run", { run: done, status: "failed" });
    await expect(call("proposeAreas", { run: done, areas: [{ name: "a", criteria: ["E1.C1"] }] })).rejects.toThrow(`run ${done} is not open: failed`);
    const idle = await open({ role: "clusterer", epic: "E1" });
    p.clock.now = T0 + 31 * 60_000;
    await expect(call("proposeAreas", { run: idle, areas: [{ name: "a", criteria: ["E1.C1"] }] })).rejects.toThrow(`run ${idle} is not open: expired`);
    expect((await readRun(p.state, idle))?.proposals).toEqual([]);
  });
  it("keeps the cap of 3 findings across parallel calls and saves the counter", async () => {
    const run = await open({ role: "clarifier" });
    const add = (n) => call("add_finding", { run, kind: "gap", text: `gap ${n}` });
    const first = await Promise.all([add(1), add(2)]);
    expect(first.map((r) => r.ok)).toEqual([true, true]);
    expect(await add(3)).toMatchObject({ ok: true });
    expect(await add(4)).toMatchObject({ ok: false, error: expect.stringContaining("at most 3 findings") });
    const rec = await readRun(p.state, run);
    expect(rec?.counters.findings).toBe(3);
    expect(rec?.proposals.map((x) => x.ok)).toEqual([true, true, true, false]);
  });
  it("keeps the cap of 3 checks", async () => {
    const run = await open({ role: "checker", epic: "E1" });
    const add = (n) => call("addCheck", { run, kind: "hole", text: `hole ${n}`, refs: ["E1.C1"] });
    expect((await Promise.all([add(1), add(2), add(3)])).every((r) => r.ok)).toBe(true);
    expect(await add(4)).toMatchObject({ ok: false });
    expect((await readRun(p.state, run))?.counters.checks).toBe(3);
  });
  it("reads a counter missing from the record as zero", async () => {
    const run = await open({ role: "clarifier" });
    await updateRun(p.state, run, (r) => { (r).counters = {}; });
    await call("add_finding", { run, kind: "gap", text: "a" });
    expect((await readRun(p.state, run))?.counters).toEqual({ findings: 1, checks: 0 });
  });
  it("refuses write_spec for ids the run was not approved for, and writes approved ones", async () => {
    await appendMemlog(p.epic, { type: "requirement", text: "Users can log in", source: "t", date: "2026-12-04", supersedes: null });
    const plain = await open({ role: "spec", epic: "E1" });
    expect(await call("write_spec", { run: plain, ids: ["R1"] })).toMatchObject({ ok: false, error: "not approved by the user: R1" });
    await call("end_run", { run: plain, status: "failed" });
    const approved = await open({ role: "spec", epic: "E1", approved_ids: ["R1"] });
    expect(await call("write_spec", { run: approved, ids: ["R1"] })).toMatchObject({ ok: true });
    expect((await readRequirements(p.epic)).map((r) => r.id)).toContain("R1");
  });
  it("marks the record locked when a tool answers locked", async () => {
    const run = await open({ role: "tickets", epic: "E1" });
    await call("add_ticket", { run, title: "t", type: "story" });
    expect((await readRun(p.state, run))?.locked).toBe(true);
  });
  it("touches the record so a busy run does not expire", async () => {
    const run = await open({ role: "clarifier" });
    p.clock.now = T0 + 20 * 60_000;
    await call("add_finding", { run, kind: "gap", text: "a" });
    p.clock.now = T0 + 40 * 60_000;
    expect(await call("add_finding", { run, kind: "gap", text: "b" })).toMatchObject({ ok: true });
  });
});
