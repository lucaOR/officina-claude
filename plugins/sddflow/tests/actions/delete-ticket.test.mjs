import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { deleteTicket } from "../../src/actions/delete.mjs";
import { PAGE_INPUT_CHECKS } from "../../src/actions/signoff.mjs";
import { PAGE_ACTIONS, runPageAction } from "../../src/page/actions.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { enqueue, listJobs } from "../../src/state/queue.mjs";
import { archiveStamp } from "../../src/store/archive.mjs";
import { addItem, loadItems } from "../../src/store/imports.mjs";
import { readLastLooked, touchLastLooked } from "../../src/store/lastlooked.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { mutateModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { ensurePlan } from "../../src/store/status.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { epicFolder } from "../server/epic-folder.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const AT = "2026-02-03T00:00:00.000Z";
const draft = (title) => ({ title, type: "story", description: "", verify: "check", unknown: "" });

/** Epic E1 of initiative `x` with T1 and T2 (after T1), and every kind of row that names T1. */
async function setup() {
  const epic = await epicFolder(["Users are imported"]);
  const init = dirname(dirname(epic));
  const state = realpathSync(tempDir("delete-ticket-state-"));
  mkdirSync(join(state, "runs"), { recursive: true });
  const t1 = await addTicket(epic, draft("First"));
  const t2 = await addTicket(epic, { ...draft("Second"), after: [t1] });
  const crit = (await loadSnapshot(epic)).items[0].id;
  await mutateModel(epic, (m) => {
    m.links.push({ ticket: t1, criterion: crit }, { ticket: t2, criterion: crit });
    m.confirmations.push({ kind: "ticket", id: t1, digest: "x", at: AT }, { kind: "ticket", id: t2, digest: "y", at: AT });
    m.checks.push(
      { id: "K1", kind: "hole", text: "h", refs: [t1], status: "open", closedReason: "" },
      { id: "K2", kind: "hole", text: "o", refs: [t2], status: "open", closedReason: "" },
    );
  });
  await writeFile(join(epic, "time.toml"), [
    `[[estimate]]\nticket = "T1"\nhours = 2\nby = "user"\nat = "${AT}"\nreason = "r"\naccepted = true\n`,
    `[[estimate]]\nticket = "T2"\nhours = 3\nby = "user"\nat = "${AT}"\nreason = "r"\naccepted = true\n`,
    `[[work]]\nticket = "T1"\ndate = "2026-02-03"\nhours = 1\nnote = "n"\n`,
    `[[span]]\nticket = "T1"\nstarted = "${AT}"\nended = "${AT}"\n`,
  ].join("\n"));
  await ensurePlan(epic, t1);
  await touchLastLooked(epic, await loadSnapshot(epic));
  return { epic, init, state, crit, ctx: { state, now: () => NOW } };
}

describe("deleteTicket", () => {
  it("is a registered page action and never an agent tool", () => {
    const tools = Object.values(buildTools({ initDir: "/x" })).flat().map((t) => t.name);
    expect(Object.hasOwn(PAGE_ACTIONS, "deleteTicket")).toBe(true);
    expect(Object.hasOwn(PAGE_INPUT_CHECKS, "deleteTicket")).toBe(true);
    expect(tools.length > 0).toBe(true);
    for (const t of tools) expect(/delete[_-]?(initiative|epic|ticket)/i.test(t)).toBe(false);
  });

  it("removes the ticket and every reference, and keeps a copy", async () => {
    const { epic, state, ctx } = await setup();
    expect(Object.keys(await readLastLooked(epic))).toContain("ticket:T1");
    const planText = await readFile(join(epic, "tickets", "T1.plan.md"), "utf8");
    expect(planText.length > 0).toBe(true);
    await deleteTicket(epic, { ticket: "T1" }, ctx);
    const s = await loadSnapshot(epic);
    expect(s.tickets.map((t) => t.id)).toEqual(["T2"]);
    expect(s.tickets[0].after).toEqual([]);
    expect(s.model.links.filter((l) => l.ticket === "T1")).toEqual([]);
    expect(s.model.links.filter((l) => l.ticket === "T2")).toHaveLength(1);
    expect(s.model.confirmations.filter((c) => c.kind === "ticket" && c.id === "T1")).toEqual([]);
    expect(s.model.confirmations.filter((c) => c.kind === "ticket" && c.id === "T2")).toHaveLength(1);
    expect(s.model.checks.find((c) => c.id === "K1")).toMatchObject({ status: "closed", closedReason: "E1.T1 deleted" });
    expect(s.model.checks.find((c) => c.id === "K2")).toMatchObject({ status: "open" });
    expect([...s.time.estimates, ...s.time.work, ...s.time.spans].filter((r) => r.ticket === "T1")).toEqual([]);
    expect(s.time.estimates.filter((r) => r.ticket === "T2")).toHaveLength(1);
    expect(existsSync(join(epic, "tickets", "T1.plan.md"))).toBe(false);
    const looked = Object.keys(await readLastLooked(epic));
    expect(looked).not.toContain("ticket:T1");
    expect(looked).toContain("ticket:T2");
    const copy = JSON.parse(readFileSync(join(state, "archive", "tickets", `x-E1-T1-${archiveStamp(NOW)}`, "ticket.json"), "utf8"));
    expect(copy.ticket.id).toBe("T1");
    expect(copy.plan).toBe(planText);
    expect(copy.time.estimates.map((r) => r.ticket)).toEqual(["T1"]);
    expect(copy.time.work).toHaveLength(1);
    expect(copy.time.spans).toHaveLength(1);
    expect(copy.links.map((l) => l.ticket)).toEqual(["T1"]);
    expect(copy.confirmations.map((c) => c.id)).toEqual(["T1"]);
    expect(copy.after).toEqual(["T2"]);
    expect(copy.checks.map((c) => c.id)).toEqual(["K1"]);
    expect(typeof copy.lastLooked).toBe("string");
  });

  it("retires the id with a note written as the page, so addTicket never reissues it", async () => {
    const { epic, ctx } = await setup();
    await deleteTicket(epic, { ticket: "T2" }, ctx);
    const note = (await readMemlog(epic)).at(-1);
    expect(note.type).toBe("note");
    expect(note.source).toBe("page");
    expect(note.text).toBe("deleted ticket T2 (Second) by the owner");
    expect(await addTicket(epic, draft("Third"))).toBe("T3");
  });

  it("removes linkCriteria and recheckTicket jobs for the ticket only", async () => {
    const { epic, state, ctx } = await setup();
    await enqueue(state, { action: "linkCriteria", initiative: "x", epic: "E1", input: { ticket: "T1" } });
    await enqueue(state, { action: "recheckTicket", initiative: "x", epic: "E1", input: { ticket: "T1" } });
    await enqueue(state, { action: "linkCriteria", initiative: "x", epic: "E1", input: { ticket: "T2" } });
    expect(await deleteTicket(epic, { ticket: "T1" }, ctx)).toEqual({ stopped: 0, removed: 2 });
    expect((await listJobs(state)).map((j) => `${j.action}:${j.input.ticket}`)).toEqual(["linkCriteria:T2"]);
  });

  it("refuses an imported point and writes nothing", async () => {
    const { epic, state, ctx } = await setup();
    await addItem(epic, { kind: "point", text: "A point", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" });
    const point = (await loadItems(epic)).find((i) => i.kind === "point").id;
    expect((await loadSnapshot(epic)).tickets.map((t) => t.id)).toContain(point);
    const memlog = (await readMemlog(epic)).length;
    const tickets = await readFile(join(epic, "tickets", "tickets.toml"), "utf8");
    await expect(deleteTicket(epic, { ticket: point }, ctx)).rejects.toThrow(/imported point/);
    expect(existsSync(join(state, "archive"))).toBe(false);
    expect((await readMemlog(epic)).length).toBe(memlog);
    expect(await readFile(join(epic, "tickets", "tickets.toml"), "utf8")).toBe(tickets);
  });

  it("two deleteTicket calls at once leave one archive entry, one note and one clear error", async () => {
    const { epic, state, ctx } = await setup();
    const results = await Promise.allSettled([deleteTicket(epic, { ticket: "T1" }, ctx), deleteTicket(epic, { ticket: "T1" }, ctx)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected").reason.message).toMatch(/unknown ticket T1/);
    expect(readdirSync(join(state, "archive", "tickets"))).toHaveLength(1);
    expect((await readMemlog(epic)).filter((e) => e.text.startsWith("deleted ticket T1"))).toHaveLength(1);
  });

  it("a delete that fails on a bad model.toml can be retried once the file is fixed", async () => {
    const { epic, state, ctx } = await setup();
    const modelPath = join(epic, "model.toml");
    const good = await readFile(modelPath, "utf8");
    await writeFile(modelPath, `${good}\n[[link]]\nticket = "T1"\n`);
    await expect(deleteTicket(epic, { ticket: "T1" }, ctx)).rejects.toThrow(/not valid/);
    expect((await loadSnapshot(epic)).tickets.map((t) => t.id)).toContain("T1");
    await writeFile(modelPath, good);
    await deleteTicket(epic, { ticket: "T1" }, { ...ctx, now: () => NOW + 1 });
    const s = await loadSnapshot(epic);
    expect(s.tickets.map((t) => t.id)).toEqual(["T2"]);
    expect(s.model.links.filter((l) => l.ticket === "T1")).toEqual([]);
    expect(s.model.confirmations.filter((c) => c.kind === "ticket" && c.id === "T1")).toEqual([]);
    expect([...s.time.estimates, ...s.time.work, ...s.time.spans].filter((r) => r.ticket === "T1")).toEqual([]);
    expect(existsSync(join(epic, "tickets", "T1.plan.md"))).toBe(false);
    expect(Object.keys(await readLastLooked(epic))).not.toContain("ticket:T1");
    expect((await readMemlog(epic)).filter((e) => e.text.startsWith("deleted ticket T1"))).toHaveLength(1);
    expect(readdirSync(join(state, "archive", "tickets"))).toHaveLength(1);
  });

  it("maps a lock that fails because the epic went away to a clear error", async () => {
    const { epic, ctx } = await setup();
    // Delete the epic folder while deleteTicket is stopping work, after its first read and before its lock.
    const gone = { ...ctx, now: () => { rmSync(epic, { recursive: true, force: true }); return NOW; } };
    await expect(deleteTicket(epic, { ticket: "T1" }, gone)).rejects.toThrow(/unknown (epic|ticket)/);
  });

  it("refuses an unknown ticket", async () => {
    const { epic, ctx } = await setup();
    await expect(deleteTicket(epic, { ticket: "T9" }, ctx)).rejects.toThrow(/unknown ticket T9/);
  });

  it("runs on an epic, not on the initiative", async () => {
    const { init, ctx } = await setup();
    await expect(runPageAction(init, "deleteTicket", { ticket: "T1" }, ctx)).rejects.toThrow(/runs on an epic/);
  });
});
