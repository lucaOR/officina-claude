import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { ActionError } from "../../src/actions/helpers.mjs";
import {
  clusteringAfter, clusteringBefore, linkCriteriaAfter, linkCriteriaBefore, linkerResult, recheckLinksAfter, recheckLinksBefore,
  recheckTicketAfter, recheckTicketBefore, RUN_ACTIONS, splitAfter, splitBefore,
} from "../../src/actions/runs.mjs";
import { addCriterion, assignArea, createTicket } from "../../src/actions/text.mjs";
import { linkTicket, mark, removeCriterion } from "../../src/actions/signoff.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { loadModel, mutateModel } from "../../src/store/model.mjs";
import { withScopeLock } from "../../src/store/scope.mjs";
import { addTicket } from "../../src/store/tickets.mjs";
import { epicFolder } from "../server/epic-folder.mjs";

const ok = (name, input) => ({ name, ok: true, input });
const refused = (name, input, error) => ({ name, ok: false, input, error });
const out = (...proposals) => ({ proposals });
const areas = (...a) => ok("proposeAreas", { areas: a });
const links = (...criteria) => ok("proposeLinks", { criteria });
const model = (d) => readFile(join(d, "model.toml"), "utf8");
const draft = { title: "Export CSV", type: "story", verify: "v" };

describe("clustering", () => {
  let d;
  beforeEach(async () => {
    d = await epicFolder(["Export works", "Import works"]);
  });

  it("before refuses an empty epic and a malformed body, and asks for the clusterer", async () => {
    await expect(clusteringBefore(await epicFolder([]), {})).rejects.toThrow("no Criteria to cluster");
    await expect(clusteringBefore(d, { x: 1 })).rejects.toBeInstanceOf(ActionError);
    await expect(clusteringBefore(d, null)).resolves.toEqual({ request: { role: "clusterer" } });
  });

  it("after applies an accepted proposal and an area keeps its id when its name is unchanged", async () => {
    await assignArea(d, { criterion: "C1", area: "Other" });
    await clusteringAfter(d, out(areas({ name: "Other", criteria: ["E1.C1"] }, { name: "Data", criteria: ["E1.C2"] })));
    expect((await loadModel(d)).areas).toEqual([{ id: "A1", name: "Other", criteria: ["C1"] }, { id: "A2", name: "Data", criteria: ["C2"] }]);
  });

  it("after takes the last accepted proposal, and a later refused one does not replace it", async () => {
    await clusteringAfter(d, out(
      areas({ name: "Old", criteria: ["E1.C1"] }), areas({ name: "Data", criteria: ["E1.C1", "E1.C2"] }),
      refused("proposeAreas", { areas: [] }, "nope"),
    ));
    expect((await loadModel(d)).areas.map((a) => a.name)).toEqual(["Data"]);
  });

  it("an error outcome rejects with its message and leaves model.toml byte-equal", async () => {
    const before = await model(d);
    await expect(clusteringAfter(d, { proposals: [], error: "boom" })).rejects.toThrow("boom");
    expect(await model(d)).toBe(before);
  });

  it("refused-only proposals reject with the validation message in display codes", async () => {
    await mutateModel(d, (m) => { m.codes = { C1: "C7", C2: "C8" }; });
    const before = await model(d);
    const err = await clusteringAfter(d, out(refused("proposeAreas", { areas: [{ name: "Data", criteria: ["E1.C7"] }] }, "raw C2 missing"))).catch((e) => e.message);
    expect(err).toMatch(/E1\.C8/);
    expect(err).not.toMatch(/C2/);
    expect(await model(d)).toBe(before);
  });

  it("refused-only proposals with a reply that cannot be read fall back to the tool's error, and no proposal says no areas", async () => {
    await expect(clusteringAfter(d, out(refused("proposeAreas", { areas: "x" }, "tool says no")))).rejects.toThrow("tool says no");
    await expect(clusteringAfter(d, out())).rejects.toThrow("the clusterer proposed no areas");
  });

  it("a wrong-shaped accepted proposal rejects and writes nothing", async () => {
    const before = await model(d);
    await expect(clusteringAfter(d, out(ok("proposeAreas", { areas: "x" })))).rejects.toThrow("the clusterer's reply has the wrong shape");
    await expect(clusteringAfter(d, out(ok("proposeAreas", { areas: [{ name: "a", criteria: "C1" }] })))).rejects.toThrow("the clusterer's reply has the wrong shape");
    expect(await model(d)).toBe(before);
  });

  // F8: the Criteria are read under the lock, so a Criterion removed between before and after is seen and the grouping
  // that still names it is refused instead of being written as an area that points at nothing.
  it("after refuses a grouping that names a Criterion removed between before and after, and leaves model.toml byte-equal", async () => {
    await clusteringBefore(d, {});
    await removeCriterion(d, { id: "C2" });
    const before = await model(d);
    await expect(clusteringAfter(d, out(areas({ name: "Data", criteria: ["E1.C1", "E1.C2"] })))).rejects.toThrow();
    expect(await model(d)).toBe(before);
  });

  it("after takes the lock: it queues behind a removal that was waiting before it", async () => {
    await clusteringBefore(d, {});
    let release;
    let held;
    const gate = new Promise((r) => { release = r; });
    const acquired = new Promise((r) => { held = r; });
    const holder = withScopeLock(d, async () => { held(); await gate; });
    await acquired;
    const removal = removeCriterion(d, { id: "C2" });
    const after = clusteringAfter(d, out(areas({ name: "Data", criteria: ["E1.C1", "E1.C2"] })));
    const settled = Promise.allSettled([removal, after]);
    await new Promise((r) => setTimeout(r, 100));
    release();
    await holder;
    const [r1, r2] = await settled;
    expect(r1.status).toBe("fulfilled");
    expect(r2.status).toBe("rejected");
    expect((await loadModel(d)).areas).toEqual([]);
  });

  it("an unknown key in the reply is dropped", async () => {
    await clusteringAfter(d, out(ok("proposeAreas", JSON.parse('{"areas":[{"name":"Data","criteria":["E1.C1","E1.C2"],"x":1,"__proto__":{"y":1}}],"z":2}'))));
    expect((await loadModel(d)).areas).toEqual([{ id: "A1", name: "Data", criteria: ["C1", "C2"] }]);
  });
});

describe("linkerResult", () => {
  it("an error outcome is a refusal with its message", () => {
    expect(linkerResult({ proposals: [links("E1.C1")], error: "boom" })).toEqual({ ok: false, reason: "boom" });
  });
  it("takes the last accepted proposal; with none the last refusal or the default", () => {
    expect(linkerResult(out(links("a"), links("b"), refused("proposeLinks", {}, "x")))).toEqual({ ok: true, criteria: ["b"] });
    expect(linkerResult(out(refused("proposeLinks", {}, "x"), refused("proposeLinks", {}, "y")))).toEqual({ ok: false, reason: "y" });
    expect(linkerResult(out(ok("other", {})))).toEqual({ ok: false, reason: "the linker proposed no Criteria" });
  });
  it("a wrong-shaped accepted reply is a refusal, an unknown key is dropped", () => {
    expect(linkerResult(out(ok("proposeLinks", { criteria: "C1" })))).toEqual({ ok: false, reason: "the linker's reply has the wrong shape" });
    expect(linkerResult(out(ok("proposeLinks", { criteria: ["a"], extra: 1 })))).toEqual({ ok: true, criteria: ["a"] });
  });
});

describe("linkCriteria", () => {
  let d;
  beforeEach(async () => {
    d = await epicFolder(["one", "two"]);
    await createTicket(d, draft);
  });

  it("before refuses a non-draft, a linked ticket and an unconfirmed initiative with an ActionError", async () => {
    await expect(linkCriteriaBefore(d, { ticket: "T9" })).rejects.toBeInstanceOf(ActionError);
    await linkTicket(d, { ticket: "T1", criterion: "C1" });
    await expect(linkCriteriaBefore(d, { ticket: "T1" })).rejects.toThrow(/already has Criteria linked/);
    const dropped = await epicFolder(["one"]);
    await createTicket(dropped, draft);
    await mark(dropped, { id: "T1", status: "dropped" });
    await expect(linkCriteriaBefore(dropped, { ticket: "T1" })).rejects.toThrow("E1.T1 is not a draft");
    const u = await epicFolder(["one"], false);
    await addTicket(u, { ...draft, description: "", unknown: "" });
    await expect(linkCriteriaBefore(u, { ticket: "T1" })).rejects.toBeInstanceOf(ActionError);
    await expect(linkCriteriaBefore(u, { ticket: "T1" })).rejects.toThrow(/not confirmed/);
  });

  it("before skips with no Criteria and plans the linker run otherwise", async () => {
    const e = await epicFolder([]);
    await addTicket(e, { ...draft, description: "", unknown: "" });
    await expect(linkCriteriaBefore(e, { ticket: "T1" })).resolves.toEqual({ skip: [] });
    await expect(linkCriteriaBefore(d, { ticket: "T1" })).resolves.toEqual({ plan: { ticket: "T1", request: { role: "linker", focus: "T1" } } });
  });

  it("after writes ids and returns codes, the last accepted proposal wins, an empty one writes nothing", async () => {
    await mutateModel(d, (m) => { m.codes = { C1: "C4", C2: "C5" }; });
    await expect(linkCriteriaAfter(d, { ticket: "T1" }, out(links("E1.C4"), links("E1.C5")))).resolves.toEqual(["E1.C5"]);
    expect((await loadModel(d)).links).toEqual([{ ticket: "T1", criterion: "C2" }]);
    const e = await epicFolder(["one"]);
    await createTicket(e, draft);
    await expect(linkCriteriaAfter(e, { ticket: "T1" }, out(links()))).resolves.toEqual([]);
    expect((await loadModel(e)).links).toEqual([]);
  });

  it("after refuses a ticket that left draft during the run", async () => {
    await mark(d, { id: "T1", status: "dropped" });
    const before = await model(d);
    await expect(linkCriteriaAfter(d, { ticket: "T1" }, out(links("E1.C1")))).rejects.toThrow("E1.T1 is no longer a draft; no links were written");
    expect(await model(d)).toBe(before);
  });

  it("after rejects an error outcome and a wrong-shaped reply, leaving model.toml byte-equal", async () => {
    const before = await model(d);
    await expect(linkCriteriaAfter(d, { ticket: "T1" }, { proposals: [], error: "boom" })).rejects.toThrow("boom");
    await expect(linkCriteriaAfter(d, { ticket: "T1" }, out(ok("proposeLinks", { criteria: "C1" })))).rejects.toThrow("the linker's reply has the wrong shape");
    expect(await model(d)).toBe(before);
  });

  // F8: After reloads the snapshot under the lock, so changes made in the epic between Before and After are neither
  // written over nor missed. A stale snapshot would not know the new Criterion (unknown Criterion) and would drop its code.
  it("after sees an epic Criterion and an area added between before and after, and keeps both", async () => {
    const step = await linkCriteriaBefore(d, { ticket: "T1" });
    expect(step).toHaveProperty("plan");
    await addCriterion(d, { text: "three", refines: ["C1"] });
    await assignArea(d, { criterion: "C1", area: "Mine" });
    await expect(linkCriteriaAfter(d, { ticket: "T1" }, out(links("E1.C1", "E1.C3")))).resolves.toEqual(["E1.C1", "E1.C3"]);
    const m = await loadModel(d);
    expect(m.links).toEqual([{ ticket: "T1", criterion: "C1" }, { ticket: "T1", criterion: "C3" }]);
    expect(m.areas).toEqual([{ id: "A1", name: "Mine", criteria: ["C1"] }]);
    expect(m.codes).toMatchObject({ C3: "C3" });
  });
});

describe("recheckLinks", () => {
  let d;
  beforeEach(async () => {
    d = await epicFolder(["one", "two", "three"]);
    await createTicket(d, draft);
    await createTicket(d, { ...draft, title: "Second" });
  });

  it("before refuses an unconfirmed initiative, a malformed body", async () => {
    const u = await epicFolder(["one"], false);
    await expect(recheckLinksBefore(u, {})).rejects.toThrow(/not confirmed/);
    await expect(recheckLinksBefore(d, { x: 1 })).rejects.toBeInstanceOf(ActionError);
  });

  it("before skips when every Criterion is linked", async () => {
    for (const c of ["C1", "C2", "C3"]) await linkTicket(d, { ticket: "T1", criterion: c });
    await expect(recheckLinksBefore(d, {})).resolves.toEqual({ skip: { unlinked: 0, checked: 0, proposals: [], failed: [] } });
  });

  it("before plans one linker request per ticket", async () => {
    await expect(recheckLinksBefore(d, null)).resolves.toEqual({
      plan: {
        unlinked: ["C1", "C2", "C3"], tickets: ["T1", "T2"],
        requests: [{ role: "linker", focus: "T1" }, { role: "linker", focus: "T2" }],
      },
    });
  });

  it("after orders proposals by Criterion then ticket, dedupes, and lands an error in failed while the others count", async () => {
    const plan = { unlinked: ["C1", "C2", "C3"], tickets: ["T1", "T2"] };
    const r = await recheckLinksAfter(d, plan, {
      T1: out(links("E1.C3", "E1.C1", "E1.C3")),
      T2: out(links("E1.C1")),
    });
    expect(r.unlinked).toBe(3);
    expect(r.checked).toBe(2);
    expect(r.failed).toEqual([]);
    expect(r.proposals.map((p) => `${p.criterion}:${p.ticket}`)).toEqual(["C1:T1", "C1:T2", "C3:T1"]);
    expect(r.proposals[0]).toMatchObject({ code: "E1.C1", label: "E1.T1", title: "Export CSV" });
    const f = await recheckLinksAfter(d, plan, { T1: { proposals: [], error: "boom" }, T2: out(links("E1.C2")) });
    expect(f.failed).toEqual([{ ticket: "T1", label: "E1.T1", reason: "boom" }]);
    expect(f.proposals.map((p) => p.ticket)).toEqual(["T2"]);
    expect(f.checked).toBe(2);
  });

  it("a ticket with no accepted proposal, or a wrong-shaped one, lands in failed and writes nothing", async () => {
    const before = await model(d);
    const r = await recheckLinksAfter(d, { unlinked: ["C1"], tickets: ["T1", "T2"] }, { T1: out(ok("proposeLinks", { criteria: "C1" })), T2: out() });
    expect(r.failed.map((f) => f.reason)).toEqual(["the linker's reply has the wrong shape", "the linker proposed no Criteria"]);
    expect(r.proposals).toEqual([]);
    expect(await model(d)).toBe(before);
  });
});

describe("recheckTicket", () => {
  let d;
  beforeEach(async () => {
    d = await epicFolder(["one", "two", "three"]);
    await createTicket(d, draft);
    await linkTicket(d, { ticket: "T1", criterion: "C1" });
    await linkTicket(d, { ticket: "T1", criterion: "C2" });
  });

  it("before refuses unknown ticket and unconfirmed, skips with no Criteria, plans otherwise", async () => {
    await expect(recheckTicketBefore(d, { ticket: "T9" })).rejects.toBeInstanceOf(ActionError);
    const u = await epicFolder(["one"], false);
    await addTicket(u, { ...draft, description: "", unknown: "" });
    await expect(recheckTicketBefore(u, { ticket: "T1" })).rejects.toThrow(/not confirmed/);
    const e = await epicFolder([]);
    await addTicket(e, { ...draft, description: "", unknown: "" });
    await expect(recheckTicketBefore(e, { ticket: "T1" })).resolves.toEqual({ skip: { ticket: "T1", label: "E1.T1", add: [], remove: [] } });
    await expect(recheckTicketBefore(d, { ticket: "T1" })).resolves.toEqual({ plan: { ticket: "T1", request: { role: "linker", focus: "T1" } } });
  });

  it("after lists add and remove, with display code and stored id apart", async () => {
    await expect(recheckTicketAfter(d, { ticket: "T1" }, out(links("E1.C3", "E1.C1")))).resolves.toEqual({
      ticket: "T1", label: "E1.T1", add: [{ criterion: "C3", code: "E1.C3" }], remove: [{ criterion: "C2", code: "E1.C2" }],
    });
    await mutateModel(d, (m) => { m.codes = { C1: "C4", C2: "C5", C3: "C6" }; });
    const r = await recheckTicketAfter(d, { ticket: "T1" }, out(links("E1.C6")));
    expect(r.add).toEqual([{ criterion: "C3", code: "E1.C6" }]);
    expect(r.remove).toEqual([{ criterion: "C1", code: "E1.C4" }, { criterion: "C2", code: "E1.C5" }]);
  });

  it("after reads the links as they are now, not as they were before", async () => {
    await linkTicket(d, { ticket: "T1", criterion: "C3" });
    const r = await recheckTicketAfter(d, { ticket: "T1" }, out(links("E1.C3")));
    expect(r.add).toEqual([]);
    expect(r.remove.map((x) => x.criterion)).toEqual(["C1", "C2"]);
  });

  it("after rejects an error, no proposal and a wrong-shaped reply, and leaves model.toml byte-equal", async () => {
    const before = await model(d);
    await expect(recheckTicketAfter(d, { ticket: "T1" }, { proposals: [], error: "boom" })).rejects.toThrow("boom");
    await expect(recheckTicketAfter(d, { ticket: "T1" }, out())).rejects.toThrow("the linker proposed no Criteria");
    await expect(recheckTicketAfter(d, { ticket: "T1" }, out(ok("proposeLinks", { criteria: [1] })))).rejects.toThrow("the linker's reply has the wrong shape");
    expect(await model(d)).toBe(before);
  });
});

describe("split", () => {
  let init;
  const p = (text, epic, newEpic = null) => ({ text, epic, newEpic });
  const split = (...proposals) => out(...proposals.map((input) => ok("proposeEpicCriteria", { criteria: input })));
  beforeEach(async () => {
    const root = await mkdtemp(join(tmpdir(), "runs-split-"));
    init = (await initInitiative(root, "x", [], "Big one")).dir;
    await addCriterion(init, { text: "Users are imported" });
    await createEpic(init, "Import");
  });

  it("before refuses an epic and an unknown Criterion, and focuses on the display code", async () => {
    await expect(splitBefore(join(init, "epics", "E1"), { criterion: "C1" })).rejects.toBeInstanceOf(ActionError);
    await expect(splitBefore(init, { criterion: "C9" })).rejects.toThrow(/unknown Criterion C9/);
    await expect(splitBefore(init, { criterion: "C1" })).resolves.toEqual({ request: { role: "splitter", focus: "C1" } });
  });

  it("after returns the last accepted proposals and leaves a later refused one", async () => {
    const good = [p("b", "E1")];
    await expect(splitAfter(init, out(...split([p("a", "E1")], good).proposals, refused("proposeEpicCriteria", {}, "x")))).resolves.toEqual(good);
  });

  it("after rejects an error, no proposal, the last refusal and a wrong-shaped reply", async () => {
    await expect(splitAfter(init, { proposals: [], error: "boom" })).rejects.toThrow("boom");
    await expect(splitAfter(init, out())).rejects.toThrow("the splitter proposed no epic Criteria");
    await expect(splitAfter(init, out(refused("proposeEpicCriteria", {}, "why")))).rejects.toThrow("why");
    await expect(splitAfter(init, split("x"))).rejects.toThrow("the splitter's reply has the wrong shape");
    await expect(splitAfter(init, split([{ text: 1, epic: null, newEpic: null }]))).rejects.toThrow("the splitter's reply has the wrong shape");
  });

  // splitAfter has no write path, so a byte check around it could never fail. This one sits on a refused clusteringAfter,
  // which does write when it accepts, on a model.toml the test made itself.
  it("a refused After leaves a model.toml the test created byte-equal", async () => {
    const d = await epicFolder(["Export works"]);
    await assignArea(d, { criterion: "C1", area: "Data" });
    const before = await model(d);
    expect(before).toContain("Data");
    await expect(clusteringAfter(d, out(areas({ name: "Other", criteria: ["E1.C9"] })))).rejects.toThrow();
    expect(await model(d)).toBe(before);
  });
});

describe("RUN_ACTIONS", () => {
  it("holds today's five entries", () => {
    expect(RUN_ACTIONS).toEqual({
      runClustering: { level: "epic", holds: "clustering" },
      proposeSplit: { level: "initiative", holds: "a split" },
      linkCriteria: { level: "epic", holds: "a link check" },
      recheckLinks: { level: "epic", holds: "a link check" },
      recheckTicket: { level: "epic", holds: "a link check" },
    });
  });
});
