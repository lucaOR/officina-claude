import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion, editCriterion } from "../../src/actions/text.mjs";
import { confirmInitiative, linkTicket, removeCriterion } from "../../src/actions/signoff.mjs";
import { ACTION_NAMES, runAction } from "../helpers/actions.mjs";
import { digestFor, textMap } from "../../src/core/model.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { addItem, editItemText, loadItems } from "../../src/store/imports.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { recordRun, refineWithEpic } from "./check-run.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { mutateModel } from "../../src/store/model.mjs";
import { readFile } from "node:fs/promises";
import { confirmCriterion } from "../../src/actions/signoff.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { addFinding } from "../../src/store/findings.mjs";
import { writeBrief } from "../../src/store/brief.mjs";
import { briefDigest } from "../../src/core/readiness.mjs";
import { seen } from "./seen.mjs";

async function make() {
  const d = await mkdtemp(join(tmpdir(), "crit-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}

describe("addCriterion and editCriterion", () => {
  it("are registered user actions and never agent tools", () => {
    expect(ACTION_NAMES).toEqual(expect.arrayContaining(["addCriterion", "editCriterion"]));
    const names = Object.values(buildTools({ initDir: "/x" })).flat().map((t) => (t).name);
    expect(names.join(" ")).not.toMatch(/addCriterion|editCriterion/i);
  });

  it("add writes through the items store: ids from the store, seen by loadSnapshot", async () => {
    const d = await make();
    const a = await addCriterion(d, { text: "Export works" });
    const b = await runAction(d, "addCriterion", { text: "Import is fast" });
    expect(a.id).toBe("C1");
    expect((b).id).toBe("C2");
    const snap = await loadSnapshot(d);
    expect(snap.items.map((i) => [i.id, i.text, i.kind, i.source])).toEqual([["C1", "Export works", "criterion", "manual"], ["C2", "Import is fast", "criterion", "manual"]]);
    expect(await readFile(join(d, "imports.toml"), "utf8")).toContain('text = "Export works"');
  });

  it("edit changes the text; the edit is refused for an unknown or point id and bad input", async () => {
    const d = await make();
    await addCriterion(d, { text: "old" });
    await editCriterion(d, { id: "C1", text: "new" });
    expect((await loadItems(d))[0]?.text).toBe("new");
    await expect(editCriterion(d, { id: "C7", text: "x" })).rejects.toThrow(/unknown Criterion C7/);
    await expect(editCriterion(d, { id: "C1", text: "  " })).rejects.toThrow();
    await expect(addCriterion(d, { text: "a\nb" })).rejects.toThrow(/single line/);
    await expect(addCriterion(d, { text: "x", extra: 1 })).rejects.toThrow();
  });

  it("both still work after the initiative is confirmed", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    await confirmInitiative(d, await seen(d));
    await addCriterion(d, { text: "two" });
    await editCriterion(d, { id: "C1", text: "changed" });
    expect((await loadItems(d)).map((i) => i.text)).toEqual(["changed", "two"]);
  });

  it("acceptance: a new initiative from scratch gets two Criteria through the actions and loadSnapshot sees them", async () => {
    const root = await mkdtemp(join(tmpdir(), "scratch-"));
    const ref = await initInitiative(root, "fresh", [], "Fresh start");
    expect((await loadSnapshot(ref.dir)).items).toEqual([]);
    await runAction(ref.dir, "addCriterion", { text: "First" });
    await runAction(ref.dir, "addCriterion", { text: "Second" });
    const s = await loadSnapshot(ref.dir);
    expect(s.items.map((i) => i.text)).toEqual(["First", "Second"]);
    expect(s.view.codeOf).toMatchObject({ C1: "C1", C2: "C2" });
  });

  it("edit refuses an imported point and leaves its text and ticket alone", async () => {
    const d = await make();
    await addItem(d, { kind: "point", text: "A point", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" });
    await expect(editCriterion(d, { id: "P1", text: "changed" })).rejects.toThrow(/imported point/);
    expect((await loadItems(d))[0]?.text).toBe("A point");
  });

  it("the refusal names the point by its code, not its stored id", async () => {
    const d = await make();
    const row = { status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };
    await addItem(d, { kind: "point", text: "A point", ...row });
    await addItem(d, { kind: "point", text: "Another", ...row });
    await mutateModel(d, (m) => { m.codes = { P1: "C7", P2: "C8" }; });
    await expect(editCriterion(d, { id: "P2", text: "changed" })).rejects.toThrow(/^C8 is an imported point/);
  });

  it("a hand-added item is logged as added by hand, not as imported from a commit", async () => {
    const d = await make();
    await addCriterion(d, { text: "mine" });
    const texts = (await readMemlog(d)).map((e) => e.text);
    expect(texts).toEqual([expect.stringMatching(/^added C1 \(criterion\) by hand/)]);
    expect(texts.join()).not.toMatch(/0000000|from commit/);
  });

  it("editing a confirmed Criterion marks it stale", async () => {
    const d = await make();
    await addCriterion(d, { text: "before" });
    const t = await addTicket(d, { title: "t", type: "story", description: "", verify: "check", unknown: "" });
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id: "C1" });
    expect((await loadSnapshot(d)).view.stale).not.toContain("C1");
    await editCriterion(d, { id: "C1", text: "after" });
    expect((await loadSnapshot(d)).view.stale).toContain("C1");
  });
});

describe("removeCriterion", () => {
  it("is a registered user action and never an agent tool", () => {
    expect(ACTION_NAMES).toContain("removeCriterion");
    const names = Object.values(buildTools({ initDir: "/x" })).flat().map((t) => (t).name);
    expect(names.join(" ")).not.toMatch(/removeCriterion/i);
  });

  it("cleans every reference and keeps the code", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    await addCriterion(d, { text: "two" });
    const t = await addTicket(d, { title: "t", type: "story", description: "", verify: "check", unknown: "" });
    const before = await loadSnapshot(d);
    const text = textMap(before.items, before.tickets);
    const open = { status: "open", closedReason: "" };
    await mutateModel(d, (m) => {
      m.codes = { C1: "C1", C2: "C2" };
      m.links.push({ ticket: t, criterion: "C1" });
      m.areas.push({ id: "A1", name: "Area", criteria: ["C1"] });
      m.reqs.push({ id: "Q1", criterion: "C1", relation: "implements", text: "req" });
      m.confirmations.push({ kind: "criterion", id: "C1", digest: "x", at: "2026-02-03T00:00:00.000Z" });
      m.confirmations.push({ kind: "ticket", id: t, digest: digestFor("ticket", t, text, m), at: "2026-02-03T00:00:00.000Z" });
      m.checks.push(
        { id: "K1", kind: "hole", text: "h", refs: ["C1"], ...open },
        { id: "K2", kind: "conflict", text: "c", refs: ["C1", "C2"], ...open },
        { id: "K3", kind: "not-enough", text: "n", refs: ["C2"], ...open },
        { id: "K4", kind: "hole", text: "o", refs: ["C1"], status: "closed", closedReason: "old" },
      );
    });
    expect((await loadSnapshot(d)).view.stale).not.toContain(t);
    await removeCriterion(d, { id: "C1" });
    const s = await loadSnapshot(d);
    expect(s.items.map((i) => i.id)).toEqual(["C2"]);
    expect(s.model.links).toEqual([]);
    expect(s.model.areas[0]?.criteria).toEqual([]);
    expect(s.model.reqs).toEqual([]);
    expect(s.model.confirmations.some((c) => c.kind === "criterion" && c.id === "C1")).toBe(false);
    expect(s.model.checks.map((c) => [c.id, c.status, c.closedReason])).toEqual([
      ["K1", "closed", "C1 removed"], ["K2", "closed", "C1 removed"], ["K3", "open", ""], ["K4", "closed", "old"],
    ]);
    expect(s.model.checks.some((c) => c.id.startsWith("V"))).toBe(false); // no "names unknown" conflicts
    expect(s.model.codes.C1).toBe("C1");
    expect(s.view.stale).toContain(t); // the ticket now serves fewer Criteria
  });

  it("the next Criterion after removing the highest gets a fresh id and code", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    await addCriterion(d, { text: "two" });
    await removeCriterion(d, { id: "C2" });
    const c = await addCriterion(d, { text: "three" });
    expect(c.id).toBe("C3");
    expect((await loadSnapshot(d)).model.codes.C3).toBe("C3");
  });

  it("refuses an unknown id, a second removal and a point, and changes nothing", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    await removeCriterion(d, { id: "C1" });
    const model = await readFile(join(d, "model.toml"), "utf8");
    await expect(removeCriterion(d, { id: "C1" })).rejects.toThrow(/unknown Criterion C1/);
    await expect(removeCriterion(d, { id: "C9" })).rejects.toThrow(/unknown Criterion C9/);
    expect(await readFile(join(d, "model.toml"), "utf8")).toBe(model);
    await addItem(d, { kind: "point", text: "A point", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" });
    await expect(removeCriterion(d, { id: "P1" })).rejects.toThrow(/is an imported point, not a Criterion you added; it cannot be removed here/);
    expect((await loadItems(d)).map((i) => i.id)).toEqual(["P1"]);
  });

  it("logs the removal and leaves the checker not run", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    await addCriterion(d, { text: "two" });
    await recordRun(d);
    await removeCriterion(d, { id: "C2" });
    expect((await readMemlog(d)).at(-1)?.text).toMatch(/^removed C2 \(criterion\) by hand, dated \d{4}-\d{2}-\d{2}$/);
    expect((await loadSnapshot(d)).view.gates.checkerRun).toBe(false);
  });
});

describe("confirmations read fresh data under the lock", () => {
  async function ready() {
    const d = await make();
    await addCriterion(d, { text: "one" });
    const t = await addTicket(d, { title: "t", type: "story", description: "", verify: "check", unknown: "" });
    await linkTicket(d, { ticket: t, criterion: "C1" });
    return d;
  }

  it("confirmInitiative sees a finding filed after the call began but before it took the lock, and refuses", async () => {
    const d = await ready();
    const seenBefore = await seen(d);
    const { withInitiativeLock } = await import("../../src/store/fsx.mjs");
    let go;
    const gate = new Promise((r) => { go = r; });
    // The holder takes the lock first; confirmInitiative is called from outside it, so it queues behind it.
    const holder = withInitiativeLock(d, async () => {
      await gate;
      await addFinding(d, { kind: "gap", text: "late" });
    });
    await new Promise((r) => setTimeout(r, 50)); // let the holder take the lock
    const pending = confirmInitiative(d, seenBefore);
    pending.catch(() => undefined);
    go();
    await holder;
    await expect(pending).rejects.toThrow(/changed while you were looking/);
    expect((await loadSnapshot(d)).model.confirmations).toEqual([]);
  });

  it("confirmCriterion is refused while the checker marker is stale, and accepted when it is fresh", async () => {
    const d = await ready();
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await editItemText(d, "C1", "after a hand edit"); // the marker no longer covers the Criteria
    await expect(confirmCriterion(d, { id: "C1" })).rejects.toThrow(/checker has not run/);
    expect((await loadSnapshot(d)).model.confirmations.some((c) => c.kind === "criterion")).toBe(false);
    await recordRun(d);
    await confirmCriterion(d, { id: "C1" });
    expect((await loadSnapshot(d)).model.confirmations.some((c) => c.kind === "criterion" && c.id === "C1")).toBe(true);
  });
});

describe("the initiative confirms on what the user saw", () => {
  it("confirms with no Criterion, no review and an open finding, and stores the Brief hash", async () => {
    const d = await make();
    await writeBrief(d, { description: "What we build" });
    await addFinding(d, { kind: "gap", text: "open" });
    await confirmInitiative(d, await seen(d));
    const snap = await loadSnapshot(d);
    const c = snap.model.confirmations.find((x) => x.kind === "initiative");
    expect(c?.digest).toBe(briefDigest(snap.brief));
  });

  it("refuses when a finding appears or the description changes after the user looked", async () => {
    const d = await make();
    const before = await seen(d);
    await addFinding(d, { kind: "gap", text: "new" });
    await expect(confirmInitiative(d, before)).rejects.toThrow(/the initiative changed while you were looking: check it again/);
    const again = await seen(d);
    await writeBrief(d, { description: "changed" });
    await expect(confirmInitiative(d, again)).rejects.toThrow(/changed while you were looking/);
    expect((await loadSnapshot(d)).model.confirmations).toEqual([]);
  });

  it("a payload without digest and openFindings is a 400", async () => {
    const d = await make();
    await expect(confirmInitiative(d, {})).rejects.toMatchObject({ status: 400 });
  });

  it("a Criterion confirmed before a Brief change is refused until the initiative is confirmed again, and is flagged meanwhile", async () => {
    const d = await make();
    await addCriterion(d, { text: "one" });
    const t = await addTicket(d, { title: "t", type: "story", description: "", verify: "check", unknown: "" });
    await linkTicket(d, { ticket: t, criterion: "C1" });
    await refineWithEpic(d, ["C1"]);
    await recordRun(d);
    await confirmInitiative(d, await seen(d));
    await confirmCriterion(d, { id: "C1" });
    expect((await loadSnapshot(d)).view.flagged).toEqual([]);
    await writeBrief(d, { description: "a new direction" });
    expect((await loadSnapshot(d)).view.flagged).toContain("C1");
    await expect(confirmCriterion(d, { id: "C1" })).rejects.toThrow(/changed since it was confirmed/);
    await confirmInitiative(d, await seen(d));
    expect((await loadSnapshot(d)).view.flagged).toContain("C1");
    await confirmCriterion(d, { id: "C1" });
    const snap = await loadSnapshot(d);
    expect(snap.view.flagged).toEqual([]);
    expect(snap.model.confirmations.find((c) => c.kind === "criterion")?.brief).toBe(briefDigest(snap.brief));
  });
});
