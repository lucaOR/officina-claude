import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criteriaDigest } from "../../../../src/core/model.mjs";
import { initiativeConfirmation, check, criterion, epicSnapshot, snapshot, ticket } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderCriterion } from "../../../../src/page/web/views/criterion.mjs";
import { builtRequests, expectAcceptedByActions } from "./controls.mjs";
import { HOSTILE, jobOf, targetsOf, viewData, xssSnapshot } from "../fixtures.mjs";

const route = { slug: "demo", view: "criterion", code: "C1" };
const epicRoute = { slug: "demo", view: "criterion", epic: "E1", code: "C1" };

const items = [criterion("AC-1", "fast"), criterion("AC-2", "safe")];
const init = (over = {}) => snapshot({ items, refinedBy: { "AC-1": ["E1.C1"] }, model: { codes: { "AC-1": "C1", "AC-2": "C2" }, confirmations: [initiativeConfirmation], checkRun: { digest: criteriaDigest(items), at: "2026-12-01" } }, ...over });
const epic = (over = {}) => epicSnapshot({
  tickets: [ticket("T1"), ticket("T2")],
  model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation] },
  ...over,
});
const proposals = [{ text: "Rows are read", epic: "E1", newEpic: null }, { text: "A new area", epic: null, newEpic: "Reports" }];

describe("renderCriterion at the initiative", () => {
  it("opens with where the Criterion stands, then shows its code, text and refiners", () => {
    const out = renderCriterion(viewData({ route, snapshot: init() })).html;
    expect(out.startsWith('<p class="gate-line">C1 · satisfied')).toBe(true);
    expect(out).toContain("fast");
    expect(out).toContain("Refined by");
    expect(out).toContain('href="#/demo/epics/E1/criteria/C1"');
  });

  it("Confirm and Remove are sign-offs with the stored id; Remove asks first", () => {
    const out = renderCriterion(viewData({ route, snapshot: init() })).html;
    expect(out).toContain('data-signoff="confirmCriterion"');
    expect(out).toContain('data-signoff="removeCriterion"');
    expect(out).toContain('data-confirm="Remove C1?');
  });

  it("Confirm is absent while an open check blocks it, with the reason beside it", () => {
    const out = renderCriterion(viewData({ route, snapshot: init({ model: { codes: { "AC-1": "C1" }, confirmations: [initiativeConfirmation], checks: [check("K1", "hole", ["AC-1"])] } }) })).html;
    expect(out).not.toContain("confirmCriterion");
    expect(out).toContain("open hole");
  });

  it("proposeSplit is queued for this Criterion, and its state shows", () => {
    const none = renderCriterion(viewData({ route, snapshot: init() })).html;
    expect(none).toContain('data-queue="proposeSplit"');
    expect(none).toContain("&quot;criterion&quot;:&quot;AC-1&quot;");
    const queued = renderCriterion(viewData({ route, snapshot: init(), jobs: [jobOf({ id: "s1", action: "proposeSplit", input: { criterion: "AC-1" } })] })).html;
    expect(queued).toContain(">queued<");
    const other = renderCriterion(viewData({ route, snapshot: init(), jobs: [jobOf({ id: "s1", action: "proposeSplit", input: { criterion: "AC-2" } })] })).html;
    expect(other).not.toContain(">queued<");
  });

  it("renders the proposals of the newest done proposeSplit job with Accept, and hides them once dismissed", () => {
    const jobs = [
      jobOf({ id: "old", action: "proposeSplit", status: "done", input: { criterion: "AC-1" }, result: [{ text: "stale", epic: "E1", newEpic: null }] }),
      jobOf({ id: "new", action: "proposeSplit", status: "done", input: { criterion: "AC-1" }, result: proposals }),
    ];
    const out = renderCriterion(viewData({ route, snapshot: init(), jobs })).html;
    expect(out.match(/data-signoff="acceptSplit"/g)).toHaveLength(2);
    expect(out).not.toContain("stale");
    expect(out).toContain("new epic Reports");
    expect(out).toContain("&quot;newEpic&quot;:&quot;Reports&quot;");
    expect(out).toContain("&quot;epic&quot;:&quot;E1&quot;");
    expect(out).toContain('data-dismiss="new"');
    const hidden = renderCriterion(viewData({ route, snapshot: init(), jobs, dismissed: new Set(["new"]) })).html;
    expect(hidden).not.toContain("acceptSplit");
    expect(hidden).not.toContain("Rows are read");
  });

  it("an accepted proposal leaves the list, a new-epic one too (no second Accept to duplicate the epic)", () => {
    const jobs = [jobOf({ id: "new", action: "proposeSplit", status: "done", input: { criterion: "AC-1" }, result: proposals })];
    const made = (refines, title = "Reports") => ({ id: "E2", title, criteria: [{ id: "X1", code: "E2.C1", text: "A new area", refines, state: "draft", confirmed: false, stale: false }], tickets: [] });
    const after = renderCriterion(viewData({ route, snapshot: init({ epics: [made(["AC-1"])] }), jobs })).html;
    expect(after.match(/data-signoff="acceptSplit"/g)).toHaveLength(1);
    expect(after).not.toContain("A new area");
    expect(after).toContain("Rows are read");
    // An epic of another title, or one refining another Criterion, does not hide it.
    expect(renderCriterion(viewData({ route, snapshot: init({ epics: [made(["AC-1"], "Other")] }), jobs })).html.match(/data-signoff="acceptSplit"/g)).toHaveLength(2);
    expect(renderCriterion(viewData({ route, snapshot: init({ epics: [made(["AC-2"])] }), jobs })).html.match(/data-signoff="acceptSplit"/g)).toHaveLength(2);
  });

  it("a proposal for another Criterion, a failed job and a malformed result show nothing", () => {
    const jobs = [
      jobOf({ id: "a", action: "proposeSplit", status: "done", input: { criterion: "AC-2" }, result: proposals }),
      jobOf({ id: "b", action: "proposeSplit", status: "failed", input: { criterion: "AC-1" }, result: proposals }),
    ];
    expect(renderCriterion(viewData({ route, snapshot: init(), jobs })).html).not.toContain("acceptSplit");
    const bad = [jobOf({ id: "c", action: "proposeSplit", status: "done", input: { criterion: "AC-1" }, result: [{ text: 4 }, "x", null] })];
    expect(renderCriterion(viewData({ route, snapshot: init(), jobs: bad })).html).toContain("No proposals left.");
  });

  it("has no Verification, ticket, area or requirement sections", () => {
    const out = renderCriterion(viewData({ route, snapshot: init() })).html;
    for (const id of ["c-verify", "c-tickets", "c-area", "c-reqs"]) expect(out).not.toContain(id);
  });

  it("an unknown code says so, with a way back", () => {
    const out = renderCriterion(viewData({ route: { ...route, code: "C9" }, snapshot: init() })).html;
    expect(out).toContain("No Criterion C9 in this initiative.");
    expect(out).toContain('href="#/demo/criteria"');
  });

  it("a Criterion whose text is an img tag renders with no <img", () => {
    const s = init({ items: [criterion("AC-1", "<img src=x onerror=1>")] });
    expect(renderCriterion(viewData({ route, snapshot: s })).html).not.toContain("<img");
  });

  it("escapes hostile text and uses no style attribute", () => {
    const out = renderCriterion(viewData({ route, snapshot: xssSnapshot() })).html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toMatch(/\sstyle=/);
    expect(out).not.toContain(HOSTILE);
  });
});

describe("renderCriterion in an epic", () => {
  const data = (over = {}) => viewData({ route: epicRoute, snapshot: epic(), ...over });

  it("shows what it refines, requirements, tickets and area, and no split panel", () => {
    const out = renderCriterion(data()).html;
    expect(out).toContain("refines");
    expect(out).toContain('href="#/demo/criteria/C1"');
    for (const id of ["c-verify", "c-tickets", "c-area", "c-reqs"]) expect(out).toContain(id);
    expect(out).not.toContain("c-split");
    expect(out).not.toContain("proposeSplit");
    expect(out).toContain("No requirement yet: this Criterion is a hole.");
    expect(out).toContain('href="#/demo/epics/E1/requirements"');
  });

  it("Rule and Defer show for a contradicted Criterion, with a ruling field", () => {
    const s = epic({ items: [{ ...criterion("P1", "Rows are read"), state: "contradicted" }] });
    const out = renderCriterion(data({ snapshot: s })).html;
    expect(out).toContain('data-signoff="rule"');
    expect(out).toContain('data-signoff="defer"');
    expect(out).toContain('data-field="ruling"');
    expect(renderCriterion(data()).html).not.toContain('data-signoff="rule"');
  });

  it("links and unlinks tickets as sign-offs carrying the stored ids", () => {
    const s = epic({ model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation], links: [{ ticket: "T1", criterion: "P1" }] } });
    const out = renderCriterion(data({ snapshot: s })).html;
    expect(out).toContain('data-signoff="unlinkTicket"');
    expect(out).toContain("&quot;ticket&quot;:&quot;T1&quot;");
    expect(out).toContain('data-signoff="linkTicket"');
    expect(out).toContain('data-field="ticket"');
    expect(out).toContain('<option value="T2">');
    expect(out).not.toContain('<option value="T1">');
  });

  it("every in-page link parses to a route", () => {
    for (const t of targetsOf(renderCriterion(data()).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
    for (const t of targetsOf(renderCriterion(viewData({ route, snapshot: init() })).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});

describe("the requests the Criterion page's controls build, as main.ts builds them", () => {
  const linked = { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation], links: [{ ticket: "T1", criterion: "P1" }] };
  const contradicted = () => epic({ items: [{ ...criterion("P1", "Rows are read"), state: "contradicted" }], model: linked });

  it("every sign-off body is accepted by its action's own input check (epic, a free ticket present)", () => {
    const out = renderCriterion(viewData({ route: epicRoute, snapshot: contradicted() })).html;
    const seen = expectAcceptedByActions(out, "demo", "E1");
    for (const a of ["rule", "defer", "unlinkTicket", "linkTicket", "removeCriterion"]) expect(seen, a).toContain(a);
  });

  it("Defer posts only the id, never the ruling field beside it", () => {
    const out = renderCriterion(viewData({ route: epicRoute, snapshot: contradicted() })).html;
    const all = builtRequests(out, "demo", "E1");
    expect(all.find((b) => b.action === "defer")?.request.body).toEqual({ id: "P1" });
    expect(all.find((b) => b.action === "rule")?.request.body).toEqual({ id: "P1", ruling: "because it is settled" });
  });

  it("Unlink posts the linked ticket, not the value of the link picker", () => {
    const out = renderCriterion(viewData({ route: epicRoute, snapshot: contradicted() })).html;
    expect(out).toContain('<option value="T2">');
    const all = builtRequests(out, "demo", "E1");
    expect(all.find((b) => b.action === "unlinkTicket")?.request.body).toEqual({ ticket: "T1", criterion: "P1" });
    expect(all.find((b) => b.action === "linkTicket")?.request.body).toEqual({ criterion: "P1", ticket: "T2" });
  });

  it("every sign-off and queue body at the initiative is accepted (split proposals present)", () => {
    const real = [criterion("C1", "fast"), criterion("C2", "safe")];
    const s = snapshot({ items: real, refinedBy: { C1: ["E1.C1"] }, model: { codes: { C1: "C1", C2: "C2" }, confirmations: [initiativeConfirmation], checkRun: { digest: criteriaDigest(real), at: "2026-12-01" } } });
    const jobs = [jobOf({ id: "new", action: "proposeSplit", status: "done", input: { criterion: "C1" }, result: proposals })];
    const seen = expectAcceptedByActions(renderCriterion(viewData({ route, snapshot: s, jobs })).html, "demo");
    for (const a of ["confirmCriterion", "removeCriterion", "proposeSplit", "acceptSplit"]) expect(seen, a).toContain(a);
  });
});
