import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { describeSnapshot } from "../../src/roles/context.mjs";
import { buildTools, codeTable, } from "../../src/roles/tools.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { loadTickets, setUnknown } from "../../src/store/tickets.mjs";
import { ensurePlan } from "../../src/store/status.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { loadTime } from "../../src/store/time.mjs";


const row = { text: "x", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };

/** Point P1 shows as C1 and stored criterion C1 shows as C2: the collision the user's codes create. */
async function colliding() {
  const d = await mkdtemp(join(tmpdir(), "codes-"));
  await writeFile(join(d, ".memlog.md"), "");
  await addItem(d, { ...row, kind: "point", text: "the point" });
  await addItem(d, { ...row, kind: "criterion", text: "the criterion" });
  return d;
}
const run = async (d, role, name, input) => {
  const t = buildTools({ initDir: d })[role].find((x) => x.name === name);
  return await t.run(input);
};

describe("agents work in the codes the user sees", () => {
  it("describeSnapshot lists a Criterion by its code, never its stored id", async () => {
    const d = await colliding();
    const text = describeSnapshot(await loadSnapshot(d));
    expect(text).toMatch(/- C1 \[point[^\n]*the point/);
    expect(text).toMatch(/- C2 \[criterion[^\n]*the criterion/);
    expect(text.split("Tickets:")[0]).not.toMatch(/- P1 /);
    expect(text).toMatch(/Codes:/);
  });

  it("list_items and readModel return codes", async () => {
    const d = await colliding();
    await mutateModel(d, (m) => {
      m.links.push({ ticket: "T1", criterion: "P1" });
      m.checks.push({ id: "K1", kind: "hole", text: "t", refs: ["P1", "T1"], status: "open", closedReason: "" });
    });
    const items = (await run(d, "clarifier", "list_items", {})).items;
    expect(items.map((i) => i.id)).toEqual(["C1", "C2"]);
    const m = await run(d, "checker", "readModel", {});
    expect(m.links).toEqual([{ ticket: "T1", criterion: "C1" }]);
    expect(m.checks[0].refs).toEqual(["C1", "T1"]);
  });

  it("addCheck translates codes to ids, so a check on C1 hits the point and not the stored C1", async () => {
    const d = await colliding();
    expect(await run(d, "checker", "addCheck", { kind: "conflict", text: "x", refs: ["C1"] })).toMatchObject({ ok: true });
    expect((await loadModel(d)).checks[0]?.refs).toEqual(["P1"]);
    expect((await run(d, "checker", "addCheck", { kind: "hole", text: "x", refs: ["C9"] })).error).toMatch(/unknown ref\(s\): C9/);
  });

  it("proposeRequirement takes a code", async () => {
    const d = await colliding();
    expect(await run(d, "spec", "proposeRequirement", { criterion: "C1", relation: "implements", text: "r" })).toMatchObject({ ok: true });
    expect((await loadModel(d)).reqs[0]?.criterion).toBe("P1");
  });

  it("proposeAreas takes codes", async () => {
    const d = await colliding();
    expect(await run(d, "clusterer", "proposeAreas", { areas: [{ name: "all", criteria: ["C1", "C2"] }] })).toMatchObject({ ok: true, areas: 1 });
  });

  it("proposeAreas translates codes to ids: naming only C1 leaves the stored C1 (code C2) unassigned, shown by its code", async () => {
    const d = await colliding();
    const r = await run(d, "clusterer", "proposeAreas", { areas: [{ name: "a", criteria: ["C1"] }] });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/missing from every area: C2$/);
  });

  it("the two proposal tools refuse an unknown code", async () => {
    const d = await colliding();
    expect((await run(d, "spec", "proposeRequirement", { criterion: "C9", relation: "implements", text: "r" })).error).toMatch(/unknown Criterion C9/);
    expect((await run(d, "clusterer", "proposeAreas", { areas: [{ name: "a", criteria: ["C1", "C2", "C9"] }] })).error).toMatch(/unknown Criterion C9/);
    const m = await loadModel(d);
    expect(m.reqs).toEqual([]);
  });
});

describe("one code table for the prompt, the UI labels and the tools", () => {
  it("an item whose code is not stored yet gets the same label everywhere", async () => {
    const d = await colliding();
    expect((await loadModel(d)).codes).toEqual({}); // nothing stored: addItem does not write model.toml
    const s = await loadSnapshot(d);
    const t = await codeTable(d);
    expect(describeSnapshot(s)).toContain("- C1 [point");
    expect(s.view.codeOf.P1).toBe("C1");
    expect(t.show("P1")).toBe("C1");
    expect(t.toId("C1")).toBe("P1");
    expect(t.toId("C2")).toBe("C1");
    expect(((await run(d, "clarifier", "list_items", {})).items).map((i) => i.id)).toEqual(["C1", "C2"]);
  });
});

/** Point P1 already has its ticket P1 (the store makes one), which the board labels C1, the point's code. */
async function withTicket() {
  const d = await colliding();
  await setUnknown(d, "P1", ""); // an import leaves "imported, unverified", and record_unknown never overwrites
  await mutateModel(d, (m) => { m.confirmations.push({ kind: "initiative", id: "initiative", digest: "", at: "2026-11-30T10:00:00Z" }); });
  await ensurePlan(d, "P1");
  return d;
}

describe("tools take the ticket label the board shows", () => {
  it("describeSnapshot lists the ticket by that label, as the board does", async () => {
    const d = await withTicket();
    const text = describeSnapshot(await loadSnapshot(d));
    expect(text).toMatch(/Tickets:\n- C1 \[story/);
    expect(text).not.toMatch(/- P1 \[story/);
  });
  it("record_unknown", async () => {
    const d = await withTicket();
    expect(await run(d, "tickets", "record_unknown", { id: "C1", unknown: "which api?" })).toMatchObject({ ok: true });
    expect((await loadTickets(d)).find((x) => x.id === "P1")?.unknown).toBe("which api?");
  });
  it("propose_estimate", async () => {
    const d = await withTicket();
    expect(await run(d, "tickets", "propose_estimate", { ticket: "C1", hours: 3 })).toMatchObject({ ok: true });
    expect((await loadTime(d)).estimates.map((e) => e.ticket)).toEqual(["P1"]);
  });
  it("record_decision with a ticketId", async () => {
    const d = await withTicket();
    expect(await run(d, "replan", "record_decision", { text: "Use X", date: "2026-11-30", ticketId: "C1" })).toMatchObject({ ok: true });
    expect((await readMemlog(d)).map((e) => e.text)).toContain("Decision: P1: Use X");
    expect(await readFile(join(d, "tickets", "P1.plan.md"), "utf8")).toContain("Decision: 2026-11-30: Use X");
  });
  it("add_ticket after and companions", async () => {
    const d = await withTicket();
    const r = await run(d, "tickets", "add_ticket", { title: "child", type: "story", verify: "v", after: ["C1"], companions: ["C1"] });
    expect(r.ok).toBe(true);
    const child = (await loadTickets(d)).find((x) => x.id === r.id);
    expect([child?.after, child?.companions]).toEqual([["P1"], ["P1"]]);
  });
  it("a raw ticket id still works when it is no ticket's label", async () => {
    const d = await withTicket();
    expect(await run(d, "tickets", "record_unknown", { id: "P1", unknown: "raw" })).toMatchObject({ ok: true });
  });
});
