import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { importAcs, setEstimate } from "../../src/actions/text.mjs";
import { markSeen, writeSpecAction, rule, deferAction, setUnknown, acceptEstimate, endTask, logWork, mark, startTask } from "../../src/actions/signoff.mjs";
import { runAction } from "../helpers/actions.mjs";
import { appendMemlog, readMemlog } from "../../src/store/memlog.mjs";
import { personaUsage } from "../../src/core/persona-usage.mjs";
import { readRequirements } from "../../src/store/requirements.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { recordRun, refineWithEpic } from "./check-run.mjs";
import { projectDashboard } from "../../src/core/dashboard.mjs";
import { addItem, loadItems } from "../../src/store/imports.mjs";
import { recordVerdict } from "../../src/store/verify.mjs";
import { getStatus } from "../../src/store/status.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { loadTime, proposeEstimate } from "../../src/store/time.mjs";
import { mutateModel, loadModel } from "../../src/store/model.mjs";
import { digestFor, textMap } from "../../src/core/model.mjs";
import { seen } from "./seen.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { assignArea, renameArea } from "../../src/actions/text.mjs";
import { closeCheck, confirmCriterion, confirmInitiative, confirmTicket, linkTicket, closeFinding, markPersonaUsed, unlinkTicket } from "../../src/actions/signoff.mjs";
import { ACTION_NAMES } from "../helpers/actions.mjs";

const row = { kind: "criterion", text: "Export works", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };
const NOW = "2026-11-30T10:00:00Z";
async function make() {
  const d = await mkdtemp(join(tmpdir(), "act-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}
const ticket = { title: "t", type: "story", description: "", verify: "check", unknown: "" };

describe("user actions", () => {
  it("importAcs works while locked (draft intent) and validates rows", async () => {
    const d = await make();
    const items = await importAcs(d, { rows: [row, { ...row, text: "Second" }] });
    expect(items.map((i) => i.id)).toEqual(["C1", "C2"]);
    await expect(importAcs(d, { rows: [{ ...row, commit: "zz" }] })).rejects.toThrow();
  });

  it("importAcs at the initiative refuses a point row and writes nothing", async () => {
    const d = await make();
    await expect(importAcs(d, { rows: [row, { ...row, kind: "point", text: "A point" }] })).rejects.toMatchObject({ status: 400, message: expect.stringContaining("initiative imports Criteria only") });
    expect(await loadItems(d)).toEqual([]);
    expect((await loadSnapshot(d)).tickets).toEqual([]);
  });

  it("mark done on an imported ticket with no plan file creates the plan and succeeds", async () => {
    const d = await make();
    await addItem(d, { ...row, kind: "point" }); // creates ticket P1 without a plan
    await expect(readFile(join(d, "tickets", "P1.plan.md"), "utf8")).rejects.toThrow();
    await mark(d, { id: "P1", status: "done" });
    expect(await getStatus(d, "P1")).toBe("done");
    expect(await readFile(join(d, "tickets", "P1.plan.md"), "utf8")).toBe("<!-- written only by sddflow -->\nstatus: done\n");
  });

  it("mark supports dropped and in-progress for the user, rejects bad input", async () => {
    const d = await make();
    const id = await addTicket(d, ticket);
    await mark(d, { id, status: "in-progress" });
    expect(await getStatus(d, id)).toBe("in-progress");
    await mark(d, { id, status: "dropped" });
    expect(await getStatus(d, id)).toBe("dropped");
    await expect(mark(d, { id, status: "nonsense" })).rejects.toThrow();
    await expect(mark(d, { id: "T9", status: "done" })).rejects.toThrow(/unknown/);
  });

  it("estimates, work and spans go through the store", async () => {
    const d = await make();
    const id = await addTicket(d, ticket);
    await setEstimate(d, { ticket: id, hours: 4, reason: "first" });
    await proposeEstimate(d, { ticket: id, hours: 6, by: "agent", reason: "agent" });
    await acceptEstimate(d, { ticket: id });
    await logWork(d, { ticket: id, date: "2026-11-30", hours: 1.5, note: "n" });
    await startTask(d, { ticket: id });
    await endTask(d, { ticket: id });
    const t = await loadTime(d);
    expect(t.estimates.map((e) => [e.hours, e.accepted])).toEqual([[4, true], [6, true]]);
    expect(t.work).toHaveLength(1);
    expect(t.spans[0]?.ended).not.toBe("");
    await expect(logWork(d, { ticket: id, date: "30-11-2026", hours: 1, note: "" })).rejects.toThrow();
    await expect(setEstimate(d, { ticket: id, hours: -1, reason: "" })).rejects.toThrow();
  });

  it("runAction dispatches by name and refuses unknown names", async () => {
    const d = await make();
    await runAction(d, "importAcs", { rows: [row] });
    await expect(runAction(d, "confirm", {})).rejects.toMatchObject({ status: 400 });
    await expect(runAction(d, "markChecked", {})).rejects.toMatchObject({ status: 400 });
    await expect(runAction(d, "deleteEverything", {})).rejects.toMatchObject({ status: 400 });
    await expect(runAction(d, "mark", { id: 1 })).rejects.toMatchObject({ status: 400 });
  });

  it("setUnknown (user-only) clears an imported ticket's open unknown so mark in-progress then works", async () => {
    const d = await make();
    await addItem(d, { ...row, kind: "point" });
    const { loadTickets } = await import("../../src/store/tickets.mjs");
    expect((await loadTickets(d)).find((t) => t.id === "P1")?.unknown).toBe("imported, unverified");
    await expect(mark(d, { id: "P1", status: "in-progress" })).rejects.toThrow();
    await setUnknown(d, { id: "P1", unknown: "" });
    await mark(d, { id: "P1", status: "in-progress" });
    expect(await getStatus(d, "P1")).toBe("in-progress");
  });

  it("setUnknown works while the intent is locked and rejects bad input", async () => {
    const d = await make();
    await addItem(d, { ...row, kind: "point" });
    await setUnknown(d, { id: "P1", unknown: "needs a check" });
    const { loadTickets } = await import("../../src/store/tickets.mjs");
    expect((await loadTickets(d)).find((t) => t.id === "P1")?.unknown).toBe("needs a check");
    await expect(setUnknown(d, { id: "P1", unknown: "a\nb" })).rejects.toThrow(/single line/);
    await expect(setUnknown(d, { id: "P1", unknown: "x".repeat(501) })).rejects.toThrow();
    await expect(setUnknown(d, { id: "P1", unknown: "", extra: 1 })).rejects.toThrow();
  });

  it("rule and defer record a user ruling on a contradicted criterion and validate input", async () => {
    const d = await make();
    await importAcs(d, { rows: [row] }); // C1
    await expect(rule(d, { id: "C1", ruling: "keep it" })).rejects.toThrow(/not open/);
    await recordVerdict(d, "C1", "contradicted", "a.ts:3");
    await expect(rule(d, { id: "C1", ruling: "   " })).rejects.toThrow();
    await expect(rule(d, { id: "C1", ruling: "a\nb" })).rejects.toThrow();
    await runAction(d, "rule", { id: "C1", ruling: "keep it" });
    expect((await loadItems(d))[0]?.ruling).toBe("keep it");
    await runAction(d, "defer", { id: "C1" });
    expect((await loadItems(d))[0]?.ruling).toBe("");
    await expect(deferAction(d, { id: "C1", extra: 1 })).rejects.toThrow();
  });

  it("writeSpec action writes the chosen proposals, returns their ids, and rejects what was not proposed", async () => {
    const d = await make();
    await appendMemlog(d, { type: "requirement", date: "2026-11-30", source: "s", supersedes: null, text: "Must export" });
    await expect(writeSpecAction(d, { ids: ["R9"] })).rejects.toThrow(/proposal/);
    await expect(writeSpecAction(d, { ids: [] })).rejects.toThrow();
    await expect(writeSpecAction(d, { ids: ["x"] })).rejects.toThrow();
    expect(await writeSpecAction(d, { ids: ["R1"] })).toEqual(["R1"]);
    expect((await readRequirements(d)).map((r) => r.id)).toEqual(["R1"]);
  });

  it("markSeen records what the user has seen so the changed rows clear", async () => {
    const d = await make();
    await importAcs(d, { rows: [row] });
    await runAction(d, "markSeen", {});
    const same = projectDashboard(await loadSnapshot(d), NOW);
    expect(same.attention).toEqual([]);
    await recordVerdict(d, "C1", "unknowable", "");
    const changed = projectDashboard(await loadSnapshot(d), NOW).attention.filter((a) => a.kind === "changed");
    expect(changed.length).toBeGreaterThan(0);
    await markSeen(d, {});
    expect(projectDashboard(await loadSnapshot(d), NOW).attention.filter((a) => a.kind === "changed")).toEqual([]);
    await expect(markSeen(d, { x: 1 })).rejects.toThrow();
  });
});

describe("model actions", () => {
  const setup = async () => {
    const d = await make();
    await importAcs(d, { rows: [row] }); // C1
    return d;
  };
  const openHoleOn = (d, ref) => mutateModel(d, (m) => void m.checks.push({ id: "K1", kind: "hole", text: "gap", refs: [ref], status: "open", closedReason: "" }));
  const openHole = (d, refs) => mutateModel(d, (m) => void m.checks.push({ id: "K1", kind: "hole", text: "gap", refs, status: "open", closedReason: "" }));

  it("confirmCriterion rejects on an open hole and writes nothing; after closeCheck and a link it stores the current digest", async () => {
    const d = await setup();
    await openHole(d, ["C1"]);
    const before = await readFile(join(d, "model.toml"), "utf8");
    await expect(confirmCriterion(d, { id: "C1" })).rejects.toThrow(/open hole/);
    expect(await readFile(join(d, "model.toml"), "utf8")).toBe(before);
    await closeCheck(d, { id: "K1", reason: "covered" });
    const t = await addTicket(d, ticket);
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id: "C1" });
    const m = await loadModel(d);
    const s = await loadSnapshot(d);
    expect(m.codes).toEqual({ C1: "C1" });
    expect(m.confirmations.map((c) => c.kind)).toEqual(["initiative", "criterion"]);
    expect(m.confirmations[1]?.digest).toBe(digestFor("criterion", "C1", textMap(s.items, s.tickets), m));
  });

  it("a point item can be confirmed like a criterion once the gates allow", async () => {
    const d = await make();
    const pt = await addItem(d, { ...row, kind: "point", text: "A point" });
    const id = pt?.id ?? "";
    await openHoleOn(d, id);
    await expect(confirmCriterion(d, { id })).rejects.toThrow(/open hole/);
    await closeCheck(d, { id: "K1", reason: "covered" });
    const t = await addTicket(d, ticket);
    await linkTicket(d, { ticket: t, criterion: id });
    await refineWithEpic(d, [id]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id });
    const m = await loadModel(d);
    expect(m.codes[id]).toBe("C1");
    expect(m.confirmations.map((c) => [c.kind, c.id])).toEqual([["initiative", "initiative"], ["criterion", id]]);
  });

  it("confirmTicket rejects while its Criterion is unconfirmed, then succeeds", async () => {
    const d = await setup();
    const t = await addTicket(d, ticket);
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await expect(confirmTicket(d, { id: t })).rejects.toThrow(/not confirmed/);
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id: "C1" });
    await confirmTicket(d, { id: t });
    expect((await loadModel(d)).confirmations.map((c) => c.kind)).toEqual(["initiative", "criterion", "ticket"]);
  });

  it("refuses unknown tickets and Criteria with a 400 and writes nothing", async () => {
    const d = await setup();
    await expect(linkTicket(d, { ticket: "T9", criterion: "C1" })).rejects.toMatchObject({ status: 400 });
    await expect(assignArea(d, { criterion: "C9", area: "x" })).rejects.toMatchObject({ status: 400 });
    await expect(readFile(join(d, "model.toml"), "utf8")).rejects.toThrow();
  });

  it("unlinkTicket removes a link and refuses one that is not there", async () => {
    const d = await setup();
    const t = await addTicket(d, ticket);
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await linkTicket(d, { ticket: t, criterion: "C1" });
    const m = await loadModel(d);
    expect(m.links).toEqual([{ ticket: t, criterion: "C1" }]);
    expect(m.checks).toEqual([]);
    await unlinkTicket(d, { ticket: t, criterion: "C1" });
    await expect(unlinkTicket(d, { ticket: t, criterion: "C1" })).rejects.toThrow(/not linked/);
  });

  it("assignArea twice leaves the Criterion in exactly one area; renameArea renames it", async () => {
    const d = await setup();
    await assignArea(d, { criterion: "C1", area: "Billing" });
    await assignArea(d, { criterion: "C1", area: "Export" });
    await assignArea(d, { criterion: "C1", area: "Export" });
    const m = await loadModel(d);
    expect(m.areas.filter((a) => a.criteria.includes("C1"))).toHaveLength(1);
    expect(m.areas.find((a) => a.criteria.includes("C1"))?.name).toBe("Export");
    await renameArea(d, { id: "A1", name: "Money" });
    await expect(renameArea(d, { id: "A1", name: "Export" })).rejects.toThrow(/exists/);
    expect((await loadModel(d)).areas[0]?.name).toBe("Money");
  });

  it("a linked Criterion confirms once the initiative is confirmed, and then its ticket", async () => {
    const d = await setup();
    const t = await addTicket(d, ticket);
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id: "C1" });
    await confirmTicket(d, { id: t });
    expect((await loadModel(d)).confirmations.map((c) => c.kind)).toEqual(["initiative", "criterion", "ticket"]);
  });

  it("closeFinding closes a legacy F finding with the user's reason and refuses other ids", async () => {
    const d = await setup();
    const { addFinding, loadFindings } = await import("../../src/store/findings.mjs");
    await addFinding(d, { kind: "gap", text: "missing" });
    await expect(closeFinding(d, { id: "K1", reason: "x" })).rejects.toMatchObject({ status: 400 });
    await expect(closeFinding(d, { id: "F1", reason: "" })).rejects.toMatchObject({ status: 400 });
    await closeFinding(d, { id: "F1", reason: "not relevant" });
    expect(await loadFindings(d)).toMatchObject([{ id: "F1", status: "closed", closedReason: "not relevant" }]);
    await expect(runAction(d, "closeFinding", { id: "F9", reason: "x" })).rejects.toThrow();
  });

  it("a checker run no longer counts once a Criterion is added or imported after it", async () => {
    const d = await setup();
    await recordRun(d);
    await importAcs(d, { rows: [{ ...row, text: "Second" }] });
    expect((await loadSnapshot(d)).view.gates.checkerRun).toBe(false);
  });

  it("confirmInitiative confirms on what the user saw, whatever the Criteria", async () => {
    const d = await make();
    await confirmInitiative(d, await seen(d));
    expect((await loadModel(d)).confirmations.map((c) => c.kind)).toEqual(["initiative"]);
    await expect(confirmInitiative(d, { x: 1 })).rejects.toThrow();
  });

  it("surfaces an invalid model.toml instead of overwriting it", async () => {
    const d = await setup();
    await writeFile(join(d, "model.toml"), "not [ toml");
    await expect(assignArea(d, { criterion: "C1", area: "x" })).rejects.toThrow(/model.toml/);
    expect(await readFile(join(d, "model.toml"), "utf8")).toBe("not [ toml");
  });

  it("none of the new action names is an agent tool", async () => {
    const mine = ["markPersonaUsed", "confirmCriterion", "confirmTicket", "confirmInitiative", "linkTicket", "unlinkTicket", "assignArea", "renameArea", "closeCheck", "runClustering", "linkCriteria"];
    for (const n of mine) expect(ACTION_NAMES).toContain(n);
    const d = await make();
    const names = Object.values(buildTools({ initDir: d })).flat().map((t) => t.name.toLowerCase());
    for (const n of mine) expect(names).not.toContain(n.toLowerCase());
  });

  describe("markPersonaUsed", () => {
    const opened = async (d) => {
      await appendMemlog(d, { type: "event", text: "persona-opened business-analyst", source: "run:r1", date: "2026-11-30", supersedes: null });
    };
    it("appends persona-used once, takes it back with a superseding entry, and is idempotent", async () => {
      const d = await make();
      await opened(d);
      await runAction(d, "markPersonaUsed", { runId: "r1", used: true });
      await markPersonaUsed(d, { runId: "r1", used: true });
      expect(personaUsage(await readMemlog(d))).toEqual([{ id: "business-analyst", opened: 1, used: 1 }]);
      await markPersonaUsed(d, { runId: "r1", used: false });
      await markPersonaUsed(d, { runId: "r1", used: false });
      expect(personaUsage(await readMemlog(d))).toEqual([{ id: "business-analyst", opened: 1, used: 0 }]);
      expect((await readMemlog(d)).map((x) => x.text)).toEqual(["persona-opened business-analyst", "persona-used business-analyst", "persona-unused business-analyst"]);
    });
    it("refuses a run that is not a persona chat and a malformed body", async () => {
      const d = await make();
      await expect(markPersonaUsed(d, { runId: "nope", used: true })).rejects.toThrow("not a persona chat");
      await expect(markPersonaUsed(d, { runId: "r1" })).rejects.toThrow(/used/);
      await expect(markPersonaUsed(d, { runId: "r1", used: true, x: 1 })).rejects.toThrow();
    });
  });
});
