import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion, createTicket } from "../../src/actions/text.mjs";
import { confirmInitiative } from "../../src/actions/signoff.mjs";
import { ACTION_NAMES } from "../helpers/actions.mjs";
import { loadModel } from "../../src/store/model.mjs";
import { loadTickets } from "../../src/store/tickets.mjs";
import { seen } from "./seen.mjs";

async function make(confirm = true) {
  const d = await mkdtemp(join(tmpdir(), "tick-"));
  await writeFile(join(d, ".memlog.md"), "");
  await addCriterion(d, { text: "one" });
  await addCriterion(d, { text: "two" });
  if (confirm) await confirmInitiative(d, await seen(d));
  return d;
}

const body = { title: "Export CSV", type: "story", description: "line 1\nline 2", verify: "v", criteria: ["C1", "C2"] };

describe("createTicket", () => {
  it("returns the new id, stores the ticket as a draft and links its Criteria", async () => {
    const d = await make();
    const id = await createTicket(d, body);
    expect(id).toBe("T1");
    const rows = await loadTickets(d);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: "T1", title: "Export CSV", type: "story", description: "line 1\nline 2", verify: "v", unknown: "" });
    expect((await loadModel(d)).links).toEqual([{ ticket: "T1", criterion: "C1" }, { ticket: "T1", criterion: "C2" }]);
    expect((await loadModel(d)).confirmations.filter((c) => c.kind === "ticket")).toEqual([]);
  });

  it("is in ACTION_NAMES and is registered as a user action", async () => {
    const d = await make();
    expect(ACTION_NAMES).toContain("createTicket");
    await expect(createTicket(d, body)).resolves.toBe("T1");
  });

  it.each([
    ["an epic", { type: "epic" }],
    ["a verify of spaces", { verify: "   " }],
    ["a title of spaces", { title: "   " }],
    ["a two-line title", { title: "a\nb" }],
    ["an unknown key", { unknown: "x" }],
  ])("refuses %s with a 400 and writes nothing", async (_n, patch) => {
    const d = await make();
    await expect(createTicket(d, { ...body, ...patch })).rejects.toMatchObject({ status: 400 });
    expect(await loadTickets(d)).toEqual([]);
  });

  it("refuses on an unconfirmed initiative", async () => {
    const d = await make(false);
    await expect(createTicket(d, body)).rejects.toThrow(/not confirmed/);
    expect(await loadTickets(d)).toEqual([]);
  });

  it("refuses an unknown Criterion by name", async () => {
    const d = await make();
    await expect(createTicket(d, { ...body, criteria: ["C9"] })).rejects.toThrow("unknown Criterion C9");
    expect(await loadTickets(d)).toEqual([]);
  });
});
