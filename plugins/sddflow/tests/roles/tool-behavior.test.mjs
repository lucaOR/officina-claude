import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { buildTools, } from "../../src/roles/tools.mjs";
import { loadFindings } from "../../src/store/findings.mjs";
import { writeBrief } from "../../src/store/brief.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { readRequirements } from "../../src/store/requirements.mjs";
import { appendMemlog } from "../../src/store/memlog.mjs";
import { loadTickets } from "../../src/store/tickets.mjs";
import { loadTime } from "../../src/store/time.mjs";
import { ACTION_NAMES } from "../helpers/actions.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";

const NOW = "2026-11-30T10:00:00Z";
const base = { kind: "criterion", text: "Export works", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };
const TICKET = { title: "T", type: "story", description: "d", verify: "v", unknown: "" };

async function make() {
  const d = await mkdtemp(join(tmpdir(), "agent-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}
async function ready() {
  const d = await make();
  await addItem(d, base);
  await mutateModel(d, (m) => { m.confirmations.push({ kind: "initiative", id: "initiative", digest: "", at: NOW }); });
  return { d };
}
const find = (tools, role, name) => {
  const t = tools[role].find((x) => x.name === name);
  if (!t) throw new Error(`no tool ${name}`);
  return t;
};

describe("tool registry", () => {
  it("no tool of any role is named mark_done, mark_dropped, confirm_intent, accept_estimate or log_work", async () => {
    const tools = buildTools({ initDir: await make() });
    const names = Object.values(tools).flat().map((t) => t.name);
    for (const banned of ["mark_done", "mark_dropped", "confirm_intent", "accept_estimate", "log_work"]) {
      expect(names).not.toContain(banned);
    }
  });

  it("each role has the expected tool names", async () => {
    const tools = buildTools({ initDir: await make() });
    const names = (r) => tools[r].map((t) => t.name).sort();
    expect(names("clarifier")).toEqual(["add_finding", "close_finding", "list_items", "propose_estimate"]);
    expect(names("spec")).toEqual(["proposeRequirement", "propose_estimate", "propose_spec", "write_spec"]);
    expect(names("tickets")).toEqual(["add_ticket", "propose_estimate", "record_unknown"]);
    expect(names("verify")).toEqual(["list_unverified", "propose_estimate", "record_verdict"]);
    expect(names("replan")).toEqual(["append_memlog", "propose_estimate", "record_decision"]);
    expect(names("checker")).toEqual(["addCheck", "readModel", "resolveCheck"]);
  });

  it("add_ticket and record_verdict return a locked error while the intent is not ready", async () => {
    const d = await make();
    await addItem(d, base);
    const tools = buildTools({ initDir: d });
    const a = (await find(tools, "tickets", "add_ticket").run(TICKET));
    expect(a.ok).toBe(false);
    expect(a.locked).toBe(true);
    const v = (await find(tools, "verify", "record_verdict").run({ id: "C1", verdict: "confirmed", evidence: "a.ts:1" }));
    expect(v.ok).toBe(false);
    expect(v.locked).toBe(true);
    expect(await loadTickets(d)).toHaveLength(0);
  });

  it("add_ticket works while ready", async () => {
    const { d } = await ready();
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run(TICKET));
    expect(r.ok).toBe(true);
    expect(await loadTickets(d)).toHaveLength(1);
  });

  it("record_decision works while locked", async () => {
    const d = await make();
    const r = (await find(buildTools({ initDir: d }), "replan", "record_decision").run({ text: "Use X", date: "2026-11-30" }));
    expect(r.ok).toBe(true);
    const m = (await find(buildTools({ initDir: d }), "replan", "append_memlog").run({ type: "note", text: "n", source: "s", date: "2026-11-30" }));
    expect(m.ok).toBe(true);
  });

  it("write_spec refuses an id the user did not approve", async () => {
    const d = await make();
    await appendMemlog(d, { type: "requirement", date: "2026-11-30", source: "s", supersedes: null, text: "Must export" });
    const none = buildTools({ initDir: d });
    const r1 = (await find(none, "spec", "write_spec").run({ ids: ["R1"] }));
    expect(r1.ok).toBe(false);
    expect(r1.error).toMatch(/R1/);
    const other = buildTools({ initDir: d, approvedSpecIds: ["R9"] });
    expect(((await find(other, "spec", "write_spec").run({ ids: ["R1"] }))).ok).toBe(false);
    const ok = buildTools({ initDir: d, approvedSpecIds: ["R1"] });
    expect(((await find(ok, "spec", "write_spec").run({ ids: ["R1"] }))).ok).toBe(true);
    expect((await readRequirements(d)).map((r) => r.id)).toEqual(["R1"]);
  });

  it("record_unknown records on a ticket with none, refuses empty, refuses overwrite, and is locked when not ready", async () => {
    const { d } = await ready();
    const add = find(buildTools({ initDir: d }), "tickets", "add_ticket");
    await add.run(TICKET);
    await add.run({ ...TICKET, unknown: "Source conflict: x" });
    const t = find(buildTools({ initDir: d }), "tickets", "record_unknown");
    expect(((await t.run({ id: "T1", unknown: "  which api?  " }))).ok).toBe(true);
    expect((await loadTickets(d))[0]?.unknown).toBe("which api?");
    expect(((await t.run({ id: "T1", unknown: "other" }))).ok).toBe(false);
    expect(((await t.run({ id: "T2", unknown: "cleared" }))).ok).toBe(false);
    expect((await loadTickets(d))[1]?.unknown).toBe("Source conflict: x");
    expect(((await t.run({ id: "T1", unknown: "   " }))).ok).toBe(false);
    expect(((await t.run({ id: "T1", unknown: "a\nb" }))).ok).toBe(false);
    await mutateModel(d, (m) => { m.confirmations = []; });
    const locked = (await find(buildTools({ initDir: d }), "tickets", "record_unknown").run({ id: "T1", unknown: "z" }));
    expect(locked.locked).toBe(true);
  });

  it("append_memlog has no decision type and refuses reserved prefixes", async () => {
    const d = await make();
    const t = find(buildTools({ initDir: d }), "replan", "append_memlog");
    expect(((await t.run({ type: "decision", text: "Decision: C5: x", source: "s" }))).ok).toBe(false);
    for (const text of ["Decision: C5: x", "Deferred: C5", "Verified: C1", "Source conflict: x", "Unknown: y", "imported, unverified"]) {
      expect(((await t.run({ type: "note", text, source: "s" }))).ok, text).toBe(false);
    }
    expect(((await t.run({ type: "note", text: "fine note", source: "s" }))).ok).toBe(true);
  });

  it("record_decision refuses text shaped like a ruling", async () => {
    const d = await make();
    const t = find(buildTools({ initDir: d }), "replan", "record_decision");
    expect(((await t.run({ text: "C5: keep it" }))).ok).toBe(false);
    expect(((await t.run({ text: "P12: keep it", ticketId: "P12" }))).ok).toBe(false);
    expect(((await t.run({ text: "Use X" }))).ok).toBe(true);
  });

  it("propose_estimate stores accepted=false by agent", async () => {
    const d = await make();
    const r = (await find(buildTools({ initDir: d }), "clarifier", "propose_estimate").run({ ticket: "T1", hours: 3, reason: "r" }));
    expect(r.ok).toBe(true);
    const e = (await loadTime(d)).estimates;
    expect(e).toHaveLength(1);
    expect(e[0]).toMatchObject({ accepted: false, by: "agent", hours: 3 });
  });

  it("add_finding takes description, R<n> and N<n> refs that exist in the brief, and stores them as given", async () => {
    const d = await make();
    await writeBrief(d, { description: "d", references: [{ label: "spec", target: "docs/a.md" }] });
    await writeBrief(d, { note: "one" });
    await writeBrief(d, { note: "two" });
    const t = find(buildTools({ initDir: d }), "clarifier", "add_finding");
    const ok = (await t.run({ kind: "undefined-term", text: "t", refs: ["description", "R1", "N2"] }));
    expect(ok.ok).toBe(true);
    expect((await loadFindings(d))[0]?.refs).toEqual(["description", "R1", "N2"]);
    for (const ref of ["R2", "C1", "N3"]) {
      const r = (await t.run({ kind: "gap", text: "t", refs: [ref] }));
      expect(r.ok).toBe(false);
      expect(r.error).toContain(ref);
      expect(r.error).toContain("use description, R<n> for a reference or N<n> for a note");
    }
    expect(await loadFindings(d)).toHaveLength(1);
    expect(((await t.run({ kind: "contradiction", text: "t" }))).ok).toBe(true);
  });

  it("add_finding files at most 3 findings in one run, and the next run can file again", async () => {
    const d = await make();
    const t = find(buildTools({ initDir: d }), "clarifier", "add_finding");
    for (let i = 0; i < 3; i++) expect(((await t.run({ kind: "gap", text: `g${i}` }))).ok).toBe(true);
    const fourth = (await t.run({ kind: "gap", text: "g3" }));
    expect(fourth.ok).toBe(false);
    expect(fourth.error).toMatch(/at most 3 findings/);
    expect(await loadFindings(d)).toHaveLength(3);
    const next = find(buildTools({ initDir: d }), "clarifier", "add_finding");
    expect(((await next.run({ kind: "gap", text: "g4" }))).ok).toBe(true);
  });

  it("add_ticket rejects an unknown covers id", async () => {
    const { d } = await ready();
    const t = find(buildTools({ initDir: d }), "tickets", "add_ticket");
    const r = (await t.run({ ...TICKET, covers: ["R99"] }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/R99/);
    expect(await loadTickets(d)).toHaveLength(0);
  });

  it("add_ticket with criteria by code creates the ticket and its links", async () => {
    const { d } = await ready();
    await addItem(d, { ...base, text: "Second" });
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run({ ...TICKET, criteria: ["C1", "C2", "C1"] }));
    expect(r.ok).toBe(true);
    expect((await loadTickets(d)).map((t) => t.id)).toEqual([r.id]);
    expect((await loadModel(d)).links).toEqual([{ ticket: r.id, criterion: "C1" }, { ticket: r.id, criterion: "C2" }]);
  });

  it("add_ticket refuses an unknown criteria code and writes no ticket and no link", async () => {
    const { d } = await ready();
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run({ ...TICKET, criteria: ["C1", "C16", "C18"] }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/C16, C18/);
    expect(r.error).not.toMatch(/C1,/);
    expect(await loadTickets(d)).toHaveLength(0);
    expect((await loadModel(d)).links).toEqual([]);
  });

  it("add_ticket leaves no link behind when the ticket itself is refused", async () => {
    const { d } = await ready();
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run({ ...TICKET, after: ["T99"], criteria: ["C1"] }));
    expect(r.ok).toBe(false);
    expect(await loadTickets(d)).toHaveLength(0);
    expect((await loadModel(d)).links).toEqual([]);
  });

  it("add_ticket refuses criteria while the initiative is not confirmed", async () => {
    const d = await make();
    await addItem(d, base);
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run({ ...TICKET, criteria: ["C1"] }));
    expect(r.locked).toBe(true);
    expect(await loadTickets(d)).toHaveLength(0);
    expect((await loadModel(d)).links).toEqual([]);
  });

  it("add_ticket rejects an invalid shape without throwing", async () => {
    const { d } = await ready();
    const r = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run({ title: 5 }));
    expect(r.ok).toBe(false);
  });

  it("an initiative confirmation removed on disk mid-run locks add_ticket", async () => {
    const { d } = await ready();
    const t = find(buildTools({ initDir: d }), "tickets", "add_ticket");
    await mutateModel(d, (m) => { m.confirmations = []; });
    const r = (await t.run(TICKET));
    expect(r.ok).toBe(false);
    expect(r.locked).toBe(true);
  });

  it("record_unknown is not locked by the legacy intent once the initiative is confirmed", async () => {
    const { d } = await ready();
    await find(buildTools({ initDir: d }), "tickets", "add_ticket").run(TICKET);
    const r = (await find(buildTools({ initDir: d }), "tickets", "record_unknown").run({ id: "T1", unknown: "which api?" }));
    expect(r.ok).toBe(true);
  });

  it("record_verdict works once the initiative is confirmed, and refuses a ticket-less item whose Criterion is paused", async () => {
    const { d } = await ready();
    const v = find(buildTools({ initDir: d }), "verify", "record_verdict");
    expect(((await v.run({ id: "C1", verdict: "confirmed", evidence: "a.ts:1" }))).ok).toBe(true);
    // a stale Criterion confirmation pauses its ticket
    await addItem(d, { ...base, text: "Second" });
    const tid = (await find(buildTools({ initDir: d }), "tickets", "add_ticket").run(TICKET)).id;
    await mutateModel(d, (m) => {
      m.links.push({ ticket: tid, criterion: "C2" });
      m.confirmations.push({ kind: "criterion", id: "C2", digest: "stale", at: NOW });
    });
    const p = (await v.run({ id: tid, verdict: "confirmed", evidence: "a.ts:2" }));
    expect(p.ok).toBe(false);
    expect(p.error).toMatch(/paused/);
  });
});

describe("model proposal tools", () => {
  const draft = async () => {
    const d = await make();
    await addItem(d, base);
    return { d, tools: buildTools({ initDir: d }) };
  };

  it("addCheck writes an open finding with the next id K1, then K2", async () => {
    const { d, tools } = await draft();
    const t = find(tools, "checker", "addCheck");
    expect((await t.run({ kind: "hole", text: "no empty case", refs: ["C1"] }))).toMatchObject({ ok: true, id: "K1" });
    expect((await t.run({ kind: "conflict", text: "clash", refs: ["C1"] }))).toMatchObject({ ok: true, id: "K2" });
    const m = await loadModel(d);
    expect(m.checks.map((c) => [c.id, c.kind, c.status])).toEqual([["K1", "hole", "open"], ["K2", "conflict", "open"]]);
  });

  it("resolveCheck closes an open check with a checker-marked reason, and refuses an unknown or already closed one", async () => {
    const { d, tools } = await draft();
    await find(tools, "checker", "addCheck").run({ kind: "hole", text: "no empty case", refs: ["C1"] });
    const close = find(tools, "checker", "resolveCheck");
    expect((await close.run({ id: "K1", reason: "C1 now covers the empty case" }))).toMatchObject({ ok: true });
    expect((await loadModel(d)).checks).toMatchObject([{ id: "K1", status: "closed", closedReason: "checker: C1 now covers the empty case" }]);
    const again = (await close.run({ id: "K1", reason: "x" }));
    expect(again.ok).toBe(false);
    expect(again.error).toMatch(/already closed/);
    const unknown = (await close.run({ id: "K9", reason: "x" }));
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toMatch(/no such check K9/);
  });

  it("addCheck files at most 3 checks in one run, and the next run can file again", async () => {
    const { d, tools } = await draft();
    const t = find(tools, "checker", "addCheck");
    for (let i = 0; i < 3; i++) expect(((await t.run({ kind: "hole", text: `h${i}`, refs: ["C1"] }))).ok).toBe(true);
    const fourth = (await t.run({ kind: "hole", text: "h3", refs: ["C1"] }));
    expect(fourth.ok).toBe(false);
    expect(fourth.error).toMatch(/at most 3 checks/);
    expect((await loadModel(d)).checks).toHaveLength(3);
    const next = find(buildTools({ initDir: d }), "checker", "addCheck");
    expect(((await next.run({ kind: "hole", text: "h4", refs: ["C1"] }))).ok).toBe(true);
  });

  it("addCheck refuses an unknown ref and a bad kind", async () => {
    const { d, tools } = await draft();
    const t = find(tools, "checker", "addCheck");
    expect(((await t.run({ kind: "hole", text: "x", refs: ["C99"] }))).ok).toBe(false);
    expect(((await t.run({ kind: "nope", text: "x", refs: [] }))).ok).toBe(false);
    expect((await loadModel(d)).checks).toEqual([]);
  });

  it("addCheck surfaces an invalid model.toml instead of overwriting it", async () => {
    const { d, tools } = await draft();
    await writeFile(join(d, "model.toml"), "this is = = not toml");
    const r = (await find(tools, "checker", "addCheck").run({ kind: "hole", text: "x", refs: [] }));
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/model/);
  });

  it("proposeRequirement writes a relation and refuses an unknown criterion", async () => {
    const { d, tools } = await draft();
    const t = find(tools, "spec", "proposeRequirement");
    expect(((await t.run({ criterion: "C1", relation: "implements", text: "export as csv" }))).ok).toBe(true);
    expect(((await t.run({ criterion: "C9", relation: "contradicts", text: "x" }))).ok).toBe(false);
    expect((await loadModel(d)).reqs.map((r) => [r.criterion, r.relation])).toEqual([["C1", "implements"]]);
  });

  it("no Task 5 action name is a tool name and the checker writes only through addCheck and resolveCheck", async () => {
    const { tools } = await draft();
    const names = Object.values(tools).flat().map((x) => x.name);
    for (const a of [...ACTION_NAMES, "markPersonaUsed"]) expect(names).not.toContain(a);
    expect(tools.checker.map((x) => x.name).sort()).toEqual(["addCheck", "readModel", "resolveCheck"]);
    expect(tools.splitter.map((x) => x.name).sort()).toEqual(["proposeEpicCriteria", "readModel"]);
  });
});
