import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { appendMemlog } from "../../src/store/memlog.mjs";
import { deletedTicketText, loadTickets } from "../../src/store/tickets.mjs";
import { addTicketWithLinks } from "../../src/store/ticketWithLinks.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const NOW = "2026-11-30T10:00:00Z";
const base = { kind: "criterion", text: "Export works", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };
const ticket = { title: "t", type: "story", description: "", verify: "check", unknown: "" };

async function make(confirm) {
  const d = tempDir("twl-");
  await writeFile(join(d, ".memlog.md"), "");
  await addItem(d, base);
  await addItem(d, { ...base, text: "Import works" });
  if (confirm) await mutateModel(d, (m) => { m.confirmations.push({ kind: "initiative", id: "initiative", digest: "", at: NOW }); });
  return d;
}

describe("addTicketWithLinks", () => {
  it("writes the ticket under the id it reserved and links each Criterion once", async () => {
    const d = await make(true);
    const id = await addTicketWithLinks(d, ticket, ["C1", "C2", "C1"]);
    expect(id).toBe("T1");
    expect((await loadTickets(d)).map((t) => t.id)).toEqual(["T1"]);
    expect((await loadModel(d)).links).toEqual([{ ticket: "T1", criterion: "C1" }, { ticket: "T1", criterion: "C2" }]);
  });

  it("with no Criteria adds the ticket and writes no link", async () => {
    const d = await make(true);
    expect(await addTicketWithLinks(d, ticket, [])).toBe("T1");
    expect((await loadModel(d)).links).toEqual([]);
  });

  it("refuses while the initiative is not confirmed and writes nothing", async () => {
    for (const ids of [["C1"], []]) {
      const d = await make(false);
      await expect(addTicketWithLinks(d, ticket, ids)).rejects.toThrow(/not confirmed/);
      expect(await loadTickets(d)).toHaveLength(0);
      expect((await loadModel(d)).links).toEqual([]);
    }
  });

  it("refuses an unknown Criterion and writes nothing", async () => {
    const d = await make(true);
    await expect(addTicketWithLinks(d, ticket, ["C1", "C9"])).rejects.toThrow("unknown Criterion C9");
    expect(await loadTickets(d)).toHaveLength(0);
    expect((await loadModel(d)).links).toEqual([]);
  });

  it("puts links and checks back when the ticket is refused", async () => {
    const d = await make(true);
    await expect(addTicketWithLinks(d, { ...ticket, type: "epic" }, ["C1"])).rejects.toThrow(/type must be one of/);
    const m = await loadModel(d);
    expect(m.links).toEqual([]);
    expect(m.checks).toEqual([]);
    expect(await loadTickets(d)).toHaveLength(0);
  });

  it("names an unknown Criterion by its code when the model has one", async () => {
    const d = await make(true);
    await mutateModel(d, (m) => { m.codes.C28 = "C4"; });
    await expect(addTicketWithLinks(d, ticket, ["C28"])).rejects.toThrow("unknown Criterion C4");
  });

  it("skips the id of a deleted top ticket instead of failing on an id mismatch", async () => {
    const d = await make(true);
    await appendMemlog(d, { type: "note", source: "page", date: "2026-12-05", supersedes: null, text: deletedTicketText("T1", "gone") });
    const id = await addTicketWithLinks(d, ticket, ["C1"]);
    expect(id).toBe("T2");
    expect((await loadModel(d)).links).toEqual([{ ticket: "T2", criterion: "C1" }]);
  });
});
