import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion, createTicket, editTicket } from "../../src/actions/text.mjs";
import { confirmInitiative, linkTicket, mark, setUnknown } from "../../src/actions/signoff.mjs";
import { ACTION_NAMES, SLOT_ACTIONS } from "../helpers/actions.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { loadTickets } from "../../src/store/tickets.mjs";
import { seen } from "./seen.mjs";

let d;
const edit = (over = {}) => ({ id: "T1", title: "Export CSV", type: "story", description: "d", verify: "v", ...over });
const confirm = () => mutateModel(d, (m) => { m.confirmations.push({ kind: "ticket", id: "T1", digest: "x", at: "2026-12-03" }); });
const hasConfirmation = async () => (await loadModel(d)).confirmations.some((c) => c.kind === "ticket" && c.id === "T1");

beforeEach(async () => {
  d = await mkdtemp(join(tmpdir(), "edit-ticket-"));
  await writeFile(join(d, ".memlog.md"), "");
  await addCriterion(d, { text: "one" });
  await addCriterion(d, { text: "two" });
  await confirmInitiative(d, await seen(d));
  await createTicket(d, { title: "Export CSV", type: "story", description: "d", verify: "v" });
  await setUnknown(d, { id: "T1", unknown: "u" });
  await linkTicket(d, { ticket: "T1", criterion: "C1" });
});

describe("editTicket", () => {
  it("rewrites title, type, description and Verify and keeps id, unknown and links", async () => {
    await expect(editTicket(d, edit({ title: "Export XLSX", type: "bug", description: "new", verify: "w" }))).resolves.toBe(true);
    expect((await loadTickets(d)).find((t) => t.id === "T1")).toMatchObject({
      id: "T1", title: "Export XLSX", type: "bug", description: "new", verify: "w", unknown: "u",
    });
    expect((await loadModel(d)).links).toContainEqual({ ticket: "T1", criterion: "C1" });
  });

  it("removes the ticket's confirmation when only Verify changed", async () => {
    await confirm();
    await expect(editTicket(d, edit({ verify: "w" }))).resolves.toBe(true);
    expect(await hasConfirmation()).toBe(false);
  });

  it("a save that changes nothing resolves false, writes nothing and keeps the confirmation", async () => {
    await confirm();
    const files = async () => [await readFile(join(d, "tickets/tickets.toml"), "utf8"), await readFile(join(d, "model.toml"), "utf8")];
    const before = await files();
    await expect(editTicket(d, edit({ title: "  Export CSV  ", verify: " v " }))).resolves.toBe(false);
    expect(await files()).toEqual(before);
    expect(await hasConfirmation()).toBe(true);
  });

  describe("refuses, writing nothing", () => {
    const refuses = async (input, expected) => {
      const before = await loadTickets(d);
      await expect(editTicket(d, input)).rejects.toMatchObject(expected);
      expect(await loadTickets(d)).toEqual(before);
    };
    const msg = (re) => ({ message: expect.stringMatching(re) });

    it("an imported point", async () => {
      await addItem(d, { kind: "point", text: "p", status: "open", date: "2026-11-30", source: "epic.md", commit: "abc1234" });
      await refuses(edit({ id: "P1", title: "p2" }), msg(/imported point/));
    });
    it("a done ticket", async () => {
      await mark(d, { id: "T1", status: "done" });
      await refuses(edit(), msg(/T1 is done/));
    });
    it("a dropped ticket", async () => {
      await mark(d, { id: "T1", status: "dropped" });
      await refuses(edit(), msg(/T1 is dropped/));
    });
    it("an unknown id", () => refuses(edit({ id: "T9" }), msg(/unknown ticket T9/)));
    it("a blank Verify", () => refuses(edit({ verify: "  " }), { status: 400 }));
    it("type epic", () => refuses(edit({ type: "epic" }), { status: 400 }));
    it("a multi-line title", () => refuses(edit({ title: "a\nb" }), { status: 400 }));
    it("an extra key", () => refuses(edit({ x: 1 }), { status: 400 }));
  });

  it("is registered and is not a slot action", async () => {
    await expect(editTicket(d, edit({ title: "Y" }))).resolves.toBe(true);
    expect(ACTION_NAMES).toContain("editTicket");
    expect(SLOT_ACTIONS.has("editTicket")).toBe(false);
  });
});
