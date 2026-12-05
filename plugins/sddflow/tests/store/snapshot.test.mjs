import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addItem } from "../../src/store/imports.mjs";
import { initInitiative, setTitle } from "../../src/store/initiative.mjs";
import { loadSnapshot, touchLastLooked } from "../../src/store/snapshot.mjs";
import { writeBrief } from "../../src/store/brief.mjs";
import { briefDigest } from "../../src/core/readiness.mjs";
import { mutateModel } from "../../src/store/model.mjs";
import { projectDashboard } from "../../src/core/dashboard.mjs";

const FIXTURE = process.env.SDDFLOW_FIXTURE;
const base = { kind: "criterion", text: "Export works", status: "open", date: "2026-02-03", source: "n.yaml", commit: "abc1234" };

async function make() {
  const d = await mkdtemp(join(tmpdir(), "snap-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
}
const listing = async (d) => (await import("node:fs/promises")).readdir(d);

describe("snapshot title", () => {
  it("carries the heading as title, and the slug when there is none", async () => {
    const root = await mkdtemp(join(tmpdir(), "snap-title-"));
    const named = await initInitiative(root, "named", [], "Our name");
    const plain = await initInitiative(root, "plain");
    expect((await loadSnapshot(named.dir)).title).toBe("Our name");
    expect((await loadSnapshot(plain.dir)).title).toBe("plain");
    await setTitle(plain.dir, "Renamed");
    expect((await loadSnapshot(plain.dir)).title).toBe("Renamed");
  });
});

describe("snapshot briefEditedAt", () => {
  it("is brief.toml's mtime as an ISO string, and undefined without the file", async () => {
    const d = await make();
    expect((await loadSnapshot(d)).briefEditedAt).toBeUndefined();
    await writeBrief(d, { description: "x" });
    const at = (await loadSnapshot(d)).briefEditedAt;
    expect(at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    expect(Math.abs(Date.now() - Date.parse(at))).toBeLessThan(60_000);
  });
});

describe("snapshot store", () => {
  it("loadSnapshot writes nothing and lastLooked is null without a file", async () => {
    const d = await make();
    await addItem(d, base);
    const before = (await listing(d)).sort();
    const s = await loadSnapshot(d);
    expect(s.lastLooked).toBeNull();
    expect(s.items).toHaveLength(1);
    expect((await listing(d)).sort()).toEqual(before);
  });

  it("an empty model: every Criterion is draft, codes C1.. in memory only, nothing written", async () => {
    const d = await make();
    const a = await addItem(d, base);
    const b = await addItem(d, { ...base, text: "Import works" });
    const before = (await listing(d)).sort();
    const s = await loadSnapshot(d);
    expect(s.model.links).toEqual([]);
    expect(s.view.states).toEqual({ [a.id]: "draft", [b.id]: "draft" });
    expect(s.view.codeOf).toEqual({ [a.id]: "C1", [b.id]: "C2" });
    expect(s.view.gates).toEqual({ criteriaGreen: false, checkerRun: false });
    expect((await listing(d)).sort()).toEqual(before);
  });

  it("states come from the model once the initiative is confirmed", async () => {
    const d = await make();
    const a = await addItem(d, base);
    await writeFile(join(d, "model.toml"), `[[confirmation]]\nkind = "initiative"\nid = "initiative"\ndigest = ""\nat = "2026-11-30"\n`);
    const s = await loadSnapshot(d);
    expect(s.view.states[a.id]).toBe("no-epic"); // an initiative Criterion no epic refines
  });

  it("an unreadable model.toml is a finding and the rest still loads", async () => {
    const d = await make();
    await addItem(d, base);
    await writeFile(join(d, "model.toml"), "this is = = not toml [[");
    const s = await loadSnapshot(d);
    expect(s.items).toHaveLength(1);
    expect(s.model.checks.some((c) => c.id === "K1" && c.status === "open")).toBe(true);
    expect(s.view.readiness.ready).toBe(false);
  });

  it("a link to an unknown Criterion shows as a finding, not a throw", async () => {
    const d = await make();
    await addItem(d, base);
    await writeFile(join(d, "model.toml"), `[[link]]\nticket = "T9"\ncriterion = "NOPE"\n`);
    const s = await loadSnapshot(d);
    expect(s.model.checks.some((c) => c.id.startsWith("V") && c.refs.includes("NOPE"))).toBe(true);
  });

  describe("a hand-edited model.toml", () => {
    const link = (t, c) => `[[link]]\nticket = "${t}"\ncriterion = "${c}"\n`;
    async function setup(toml) {
      const d = await make();
      const a = await addItem(d, base);
      const b = await addItem(d, { ...base, text: "Import works" });
      const { addTicket } = await import("../../src/store/tickets.mjs");
      const t = await addTicket(d, { title: "Do it", type: "story", description: "", verify: "run it", unknown: "" });
      await writeFile(join(d, "model.toml"), toml({ a: a.id, b: b.id, t }));
      const s = await loadSnapshot(d);
      return { s, a: a.id, b: b.id, t };
    }
    const rest = (r) => {
      expect(r.s.items).toHaveLength(2);
      expect(r.s.view.codeOf).toMatchObject({ [r.a]: "C1", [r.b]: "C2" });
      expect(r.s.view.states).toEqual({ [r.a]: "draft", [r.b]: "draft" });
      expect(r.s.model.links).toContainEqual({ ticket: r.t, criterion: r.a });
      expect(r.s.view.readiness.ready).toBe(false);
    };
    it("a link with an unknown ticket but a valid Criterion is a finding; good links stay", async () => {
      const r = await setup(({ a, t }) => link(t, a) + link("T999", a));
      rest(r);
      expect(r.s.model.checks.filter((c) => c.id.startsWith("V")).map((c) => c.refs)).toEqual([["T999"]]);
    });
    it("an unknown id in a refine row and a confirmation is reported per row", async () => {
      const r = await setup(({ a, t }) => [
        link(t, a),
        `[[refine]]\ncriterion = "GHOST1"\ninitiative = "${a}"\n`,
        `[[confirmation]]\nkind = "criterion"\nid = "GHOST3"\ndigest = "d"\nat = "2026-11-30"\n`,
      ].join("\n"));
      rest(r);
      const refs = r.s.model.checks.filter((c) => c.id.startsWith("V")).flatMap((c) => c.refs).sort();
      expect(refs).toEqual(["GHOST1", "GHOST3"]);
    });
    it("a malformed row (B1) among good rows keeps the good rows", async () => {
      const r = await setup(({ a, b, t }) => link(t, a) + `[[link]]\nticket = 5\n\n` + link(t, b));
      expect(r.s.model.checks.some((c) => c.id === "B1" && c.status === "open")).toBe(true);
      expect(r.s.model.links).toEqual(expect.arrayContaining([{ ticket: r.t, criterion: r.a }, { ticket: r.t, criterion: r.b }]));
      expect(r.s.view.codeOf).toMatchObject({ [r.a]: "C1", [r.b]: "C2" });
    });
  });

  it("an open legacy finding is counted in the readiness and closes before the initiative can be confirmed", async () => {
    const d = await make();
    await addItem(d, base);
    const { recordBriefReview } = await import("../../src/store/model.mjs");
    await recordBriefReview(d, (await loadSnapshot(d)).view.readiness.digest);
    expect(projectDashboard(await loadSnapshot(d), "2026-11-30T10:00:00Z").next?.label).toBe("Confirm the initiative");
    const { addFinding } = await import("../../src/store/findings.mjs");
    await addFinding(d, { kind: "gap", text: "missing" });
    const s = await loadSnapshot(d);
    expect(s.view.readiness.openFindings).toBe(1);
    expect(projectDashboard(s, "2026-11-30T10:00:00Z").next?.label).toBe("Close 1 finding");
  });


  it("the snapshot carries the spec proposals and writes nothing for them", async () => {
    const d = await make();
    const { appendMemlog } = await import("../../src/store/memlog.mjs");
    await appendMemlog(d, { type: "requirement", date: "2026-11-30", source: "s", supersedes: null, text: "Must export" });
    const before = (await listing(d)).sort();
    const s = await loadSnapshot(d);
    expect(s.proposals.new.map((r) => [r.id, r.text])).toEqual([["R1", "Must export"]]);
    expect((await listing(d)).sort()).toEqual(before);
  });

  it("touchLastLooked writes 12-hex digests and an idempotent .gitignore entry", async () => {
    const d = await make();
    const it = await addItem(d, base);
    await writeFile(join(d, ".gitignore"), "other");
    const s = await loadSnapshot(d);
    await touchLastLooked(d, s);
    await touchLastLooked(d, s);
    const data = JSON.parse(await readFile(join(d, ".lastlooked.json"), "utf8"));
    expect(Object.keys(data)).toEqual([`item:${it.id}`]);
    expect(data[`item:${it.id}`]).toMatch(/^[0-9a-f]{12}$/);
    expect(await readFile(join(d, ".gitignore"), "utf8")).toBe("other\n.lastlooked.json\n");
    const s2 = await loadSnapshot(d);
    expect(s2.lastLooked).toEqual(data);
    expect(projectDashboard(s2, "2026-11-30T10:00:00Z").attention).toEqual([]);
  });

  it.skip("snapshot of demo: total 83, confirmed 4, contradicted 4, unverified 75, every Criterion draft (skipped: old-format fixture; yaml import is off until phase 2)", async () => {
    const d = await mkdtemp(join(tmpdir(), "ms-"));
    await cp(FIXTURE, d, { recursive: true });
    const s = await loadSnapshot(d);
    const dash = projectDashboard(s, "2026-11-30T10:00:00Z");
    expect(dash.progress).toMatchObject({ total: 83, confirmed: 4, contradicted: 4, unverified: 75 });
    expect(dash.initiative.ready).toBe(false);
    expect(Object.keys(s.view.states)).toHaveLength(s.items.length);
    expect(new Set(Object.values(s.view.states))).toEqual(new Set(["draft"]));
    expect(dash.next?.label).toBe("Run the review");
    expect(dash.attention.filter((a) => a.kind === "contradicted")).toHaveLength(4);
  });

  it("a point item is a Criterion: it gets a code, a state in the view and a place in the gates", async () => {
    const d = await mkdtemp(join(tmpdir(), "pt-"));
    await writeFile(join(d, ".memlog.md"), "");
    await addItem(d, base);
    await addItem(d, { ...base, kind: "point", text: "A point" });
    const s = await loadSnapshot(d);
    const point = s.items.find((x) => x.kind === "point");
    expect(point).toBeDefined();
    expect(s.view.codeOf[point?.id ?? ""]).toBe("C2");
    expect(Object.keys(s.view.states).sort()).toEqual(["C1", point?.id].sort());
    expect(s.view.states[point?.id ?? ""]).toBe("draft");
    expect(s.view.gates.criteriaGreen).toBe(false);
  });
});

describe("snapshot readiness", () => {
  it("an invalid brief.toml after confirmation reads as empty: loads, state changed", async () => {
    const d = await make();
    const brief = await writeBrief(d, { description: "What it is for" });
    await mutateModel(d, (m) => { m.confirmations.push({ kind: "initiative", id: "initiative", digest: briefDigest(brief), at: "2026-12-01" }); });
    expect((await loadSnapshot(d)).view.readiness.state).toBe("ready");
    await writeFile(join(d, "brief.toml"), "not toml [[[");
    expect((await loadSnapshot(d)).view.readiness.state).toBe("changed");
  });
});
