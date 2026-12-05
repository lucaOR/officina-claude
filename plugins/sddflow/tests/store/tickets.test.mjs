import { execFileSync } from "node:child_process";
import { cp, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import {
  addTicket, dropTicket, loadTickets, removeTicket, setUnknown,
} from "../../src/store/tickets.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const SYNTH = join(import.meta.dirname, "..", "fixtures", "synthetic");
const FIXTURE = process.env.SDDFLOW_FIXTURE;
const PY = process.env.SDDFLOW_PY;

async function synth() {
  const d = join(tempDir("tk-"), "initiative-synthetic");
  await cp(SYNTH, d, { recursive: true });
  return join(d, "epics", "E1");
}
const story = (over = {}) => ({
  title: "A story", type: "story", description: "d", verify: "check it", unknown: "", ...over,
});

describe("tickets", () => {
  it.skipIf(!FIXTURE)("loadTickets reads the 60 demo tickets", async () => {
    const t = await loadTickets(FIXTURE);
    expect(t).toHaveLength(60);
    expect(t[0]).toMatchObject({ id: "P1", type: "story", unknown: "imported, unverified" });
  });

  it("loadTickets reads the synthetic fixture and returns [] without a file", async () => {
    const t = await loadTickets(join(SYNTH, "epics", "E1"));
    expect(t.map((x) => x.id)).toEqual(["P1", "P2", "P3"]);
    expect(await loadTickets(tempDir("tk-"))).toEqual([]);
  });

  it("loadTickets rejects a malformed file and unknown keys", async () => {
    const d = await synth();
    await writeFile(join(d, "tickets", "tickets.toml"), "[[ticket]]\nid = 1\n");
    await expect(loadTickets(d)).rejects.toThrow(/tickets/);
    await writeFile(join(d, "tickets", "tickets.toml"), '[[ticket]]\nid = "A1"\ntitle = "t"\ntype = "story"\nstatus = "done"\n');
    await expect(loadTickets(d)).rejects.toThrow(/tickets/);
  });

  it("addTicket assigns the next id, appends, and keeps what was there", async () => {
    const d = await synth();
    const id = await addTicket(d, story());
    expect(id).toBe("T1");
    expect(await addTicket(d, story({ title: "second" }))).toBe("T2");
    const all = await loadTickets(d);
    expect(all.map((x) => x.id)).toEqual(["P1", "P2", "P3", "T1", "T2"]);
  });

  it("tickets are always T<n> and an epic type is refused", async () => {
    const d = tempDir("tk-");
    expect(await addTicket(d, story())).toBe("T1");
    expect(await addTicket(d, story())).toBe("T2");
    await expect(addTicket(d, story({ type: "epic" }))).rejects.toThrow(/type must be one of story, spike, bug/);
    expect(await readFile(join(d, "tickets", "tickets.toml"), "utf8")).not.toMatch(/parent/);
  });

  it("addTicket validates like the plugin", async () => {
    const d = await synth();
    await expect(addTicket(d, story({ type: "task" }))).rejects.toThrow(/type/);
    await expect(addTicket(d, story({ title: "" }))).rejects.toThrow(/title/);
    await expect(addTicket(d, story({ title: "a\nb" }))).rejects.toThrow(/title/);
    await expect(addTicket(d, story({ verify: "" }))).rejects.toThrow(/verify/);
    await expect(addTicket(d, story({ unknown: "a\nb" }))).rejects.toThrow(/unknown/);
    await expect(addTicket(d, story({ risk: "extreme" }))).rejects.toThrow(/risk/);
    await expect(addTicket(d, story({ after: ["ZZ1"] }))).rejects.toThrow(/after/);
    await expect(addTicket(d, story({ after: ["P1", "P1"] }))).rejects.toThrow(/after/);
    expect(await loadTickets(d)).toHaveLength(3);
  });

  it("concurrent addTicket calls get distinct ids", async () => {
    const d = await synth();
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => addTicket(d, story())));
    expect(new Set(ids).size).toBe(5);
    expect(await loadTickets(d)).toHaveLength(8);
  });

  it("dropTicket appends a Dropped line; setUnknown validates", async () => {
    const d = await synth();
    await dropTicket(d, "P3", "not needed");
    await dropTicket(d, "P3", "really");
    expect((await loadTickets(d))[2]?.description).toBe(
      "Search ignores accented letters\nDropped: not needed\nDropped: really",
    );
    await expect(dropTicket(d, "P3", "")).rejects.toThrow(/reason/);
    await expect(dropTicket(d, "P3", "a\nb")).rejects.toThrow(/reason/);
    await expect(dropTicket(d, "Q9", "x")).rejects.toThrow(/unknown id/);

    await setUnknown(d, "P1", "");
    expect((await loadTickets(d))[0]?.unknown).toBe("");
    await expect(setUnknown(d, "P1", "a\nb")).rejects.toThrow(/unknown/);
    await expect(setUnknown(d, "Q9", "x")).rejects.toThrow(/unknown id/);
  });

  it("removeTicket drops the row and strips its id from after and companions", async () => {
    const d = await synth();
    const a = await addTicket(d, story({ title: "A" }));
    const b = await addTicket(d, story({ title: "B", after: [a], companions: [a, "P1"] }));
    await removeTicket(d, a);
    const rows = await loadTickets(d);
    expect(rows.some((t) => t.id === a)).toBe(false);
    const row = rows.find((t) => t.id === b);
    expect(row?.after).toEqual([]);
    expect(row?.companions).toEqual(["P1"]);
    await expect(removeTicket(d, a)).rejects.toThrow(/unknown id/);
  });

  it("keeps plugin-only fields on rewrite", async () => {
    const d = await synth();
    await writeFile(
      join(d, "tickets", "tickets.toml"),
      '[[ticket]]\nid = "A1"\ntitle = "t"\ntype = "story"\ncovers = ["R1"]\nafter = []\nhitl = true\nrisk = "high"\nverify = "v"\ncompanions = ["x/y.md"]\n',
    );
    await setUnknown(d, "A1", "open q");
    const raw = await readFile(join(d, "tickets", "tickets.toml"), "utf8");
    expect(raw).toBe(
      '[[ticket]]\nid = "A1"\ntitle = "t"\ntype = "story"\ncovers = ["R1"]\nverify = "v"\nhitl = true\nrisk = "high"\nunknown = "open q"\ncompanions = ["x/y.md"]\n',
    );
  });

  it.skipIf(!PY)("tickets.toml written by addTicket is accepted by the plugin's python CLI 'tickets-show'", async () => {
    const root = tempDir("par-");
    const ref = await initInitiative(root, "par");
    await addTicket(ref.dir, story({ title: 'Story "q"\\', unknown: "why?", description: "line1\nline2 é ✓" }));
    const out = execFileSync("python3", [PY, "tickets-show"], { cwd: root, encoding: "utf8" });
    const rows = (JSON.parse(out)).tickets;
    expect(rows.map((r) => [r.id, r.type, r.unknown, r.status])).toEqual([["T1", "story", "why?", "draft"]]);
    expect(rows[0]?.title).toBe('Story "q"\\');
  });
});
