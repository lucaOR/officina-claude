import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criteriaDigest } from "../../../../src/core/model.mjs";
import { initiativeConfirmation, check, criterion, epicSnapshot, snapshot, ticket } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderCriteria } from "../../../../src/page/web/views/criteria.mjs";
import { expectAcceptedByActions } from "./controls.mjs";
import { HOSTILE, jobOf, targetsOf, viewData, xssSnapshot } from "../fixtures.mjs";

const route = { slug: "demo", view: "criteria" };
const epicRoute = { slug: "demo", view: "epic", epic: "E1" };

const items = [criterion("AC-1", "fast"), criterion("AC-2", "safe")];
const board = (model = {}, extra = {}) =>
  snapshot({ items, refinedBy: { "AC-1": ["E1.C1"] }, model: { codes: { "AC-1": "C1", "AC-2": "C2" }, confirmations: [initiativeConfirmation], checkRun: { digest: criteriaDigest(items), at: "2026-12-01" }, ...model }, ...extra });
/** Epic E1 with a ticket, an unlinked Criterion and a checker run on file. */
const epic = (model = {}) => epicSnapshot({
  tickets: [ticket("T1")],
  model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation], ...model },
});

describe("renderCriteria long text", () => {
  const longItems = [criterion("AC-1", "x".repeat(200)), criterion("AC-2", "short")];
  const longBoard = () => snapshot({ items: longItems, model: { codes: { "AC-1": "C1", "AC-2": "C2" }, confirmations: [initiativeConfirmation] } });

  it("gives only a long Criterion a Show more button, folded by default", () => {
    const out = renderCriteria(viewData({ route, snapshot: longBoard() })).html;
    expect(out.match(/data-expand=/g)?.length).toBe(1);
    expect(out).toContain('data-expand="AC-1"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain("Show more");
    expect(out).not.toContain("data-expanded");
  });

  it("shows the whole text and Show less once the row is expanded", () => {
    const out = renderCriteria(viewData({ route, snapshot: longBoard(), expanded: new Set(["AC-1"]) })).html;
    expect(out).toContain("data-expanded");
    expect(out).toContain('aria-expanded="true"');
    expect(out).toContain("Show less");
  });
});

describe("renderCriteria checks", () => {
  it("a stored check's Close button is a plain small button, not the primary one", () => {
    const out = renderCriteria(viewData({ route, snapshot: board({ checks: [check("K1", "not-enough", [])] }) })).html;
    expect(out).toContain('data-signoff="closeCheck"');
    expect(out).not.toMatch(/class="primary sm"[^>]*data-signoff="closeCheck"/);
  });
});

describe("renderCriteria at the initiative", () => {
  it("opens with the gate line: how many Criteria are confirmed", () => {
    const out = renderCriteria(viewData({ route, snapshot: board() })).html;
    expect(out.startsWith('<p class="gate-line')).toBe(true);
    expect(out).toContain("0 of 2 Criteria confirmed");
  });

  it("while the initiative is not ready the gate line says so, with a link to the Initiative", () => {
    const out = renderCriteria(viewData({ route, snapshot: snapshot({ items, model: { codes: { "AC-1": "C1" } } }) })).html;
    expect(out.startsWith('<p class="gate-line gate-note">')).toBe(true);
    expect(out).toContain("waits until the initiative is ready");
    expect(out).toContain('href="#/demo/initiative"');
  });

  it("lists each Criterion by code with its ring, its page link and its refiners or No epic yet", () => {
    const out = renderCriteria(viewData({ route, snapshot: board() })).html;
    expect(out).toContain('aria-label="C1"');
    expect(out).toContain('href="#/demo/criteria/C1"');
    expect(out).toContain("Refined by");
    expect(out).toContain('href="#/demo/epics/E1/criteria/C1"');
    expect(out).toContain("No epic yet");
    expect(out).toContain('aria-label="satisfied"');
  });

  it("Confirm is a sign-off with the stored id when nothing blocks it", () => {
    const out = renderCriteria(viewData({ route, snapshot: board() })).html;
    expect(out).toContain('data-signoff="confirmCriterion"');
    expect(out).toContain("&quot;id&quot;:&quot;AC-1&quot;");
  });

  it.each(["hole", "conflict"])("Confirm is absent while an open %s blocks it, and the reason shows", (kind) => {
    const s = board({ checks: [check("K1", kind, ["AC-1"], "no ticket serves it")] });
    const out = renderCriteria(viewData({ route, snapshot: s })).html;
    const row = out.slice(out.indexOf('aria-label="C1"'), out.indexOf('aria-label="C2"'));
    expect(row).not.toContain("confirmCriterion");
    expect(row).toContain("disabled");
    expect(row).toContain(`open ${kind}`);
  });

  it("Remove asks first (data-confirm) and carries the stored id; a point has no Remove", () => {
    const point = { ...criterion("P1", "a point"), kind: "point" };
    const s = snapshot({ items: [criterion("AC-1"), point], model: { codes: { "AC-1": "C1", P1: "C2" }, confirmations: [initiativeConfirmation] } });
    const out = renderCriteria(viewData({ route, snapshot: s })).html;
    expect(out.match(/data-signoff="removeCriterion"/g)).toHaveLength(1);
    expect(out).toContain("data-confirm=\"Remove C1?");
  });

  it("an open stored check can be closed with a reason, and a derived one is read only", () => {
    const s = board({ checks: [check("K1", "hole", ["AC-1"], "gap"), check("B1", "conflict", ["AC-2"], "files disagree")] });
    const out = renderCriteria(viewData({ route, snapshot: s })).html;
    expect(out).toContain('data-signoff="closeCheck"');
    expect(out.match(/data-signoff="closeCheck"/g)).toHaveLength(1);
    expect(out).toContain('data-field="reason"');
    expect(out).toContain("Derived from the files");
  });

  it("an initiative with no Criteria shows the empty-state copy", () => {
    const out = renderCriteria(viewData({ route, snapshot: snapshot({ model: { confirmations: [initiativeConfirmation] } }) })).html;
    expect(out).toContain("No Criteria yet.");
    expect(out).not.toContain("<ul aria-label=\"Criteria\"");
  });

  it("has no Run checks queue button at the initiative, but a terminal hint instead", () => {
    const out = renderCriteria(viewData({ route, snapshot: board() })).html;
    expect(out).not.toContain('data-queue="runChecks"');
    expect(out).toContain("terminal-hint");
    expect(out).toContain("Run the sddflow checker on the Criteria of demo.");
    expect(out).not.toContain("data-queue");
  });

  it("a Criterion whose text is an img tag renders with no <img", () => {
    const out = renderCriteria(viewData({ route, snapshot: snapshot({ items: [criterion("AC-1", "<img src=x onerror=1>")], model: { codes: { "AC-1": "C1" } } }) })).html;
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img src=x onerror=1&gt;");
  });

  it("escapes hostile text everywhere and uses no style attribute", () => {
    const out = renderCriteria(viewData({ route, snapshot: xssSnapshot() })).html;
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toMatch(/\sstyle=/);
    expect(out).not.toContain(HOSTILE);
  });

  it("every in-page link parses to a route", () => {
    for (const snap of [board(), snapshot({ items })]) {
      for (const t of targetsOf(renderCriteria(viewData({ route, snapshot: snap })).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
    }
  });
});

describe("renderCriteria in an epic", () => {
  const data = (over = {}) => viewData({ route: epicRoute, snapshot: epic(), ...over });

  it("queues runChecks, runClustering and recheckLinks in the epic", () => {
    const out = renderCriteria(data()).html;
    for (const a of ["runChecks", "runClustering", "recheckLinks"]) expect(out).toContain(`data-queue="${a}"`);
    expect(out.match(/data-epic="E1"/g)?.length).toBeGreaterThanOrEqual(3);
    expect(out).toContain("Recheck links (1 ticket)");
  });

  it("a queued runChecks job shows queued and disables its button; a done one shows done", () => {
    const queued = renderCriteria(data({ jobs: [jobOf({ id: "j1", action: "runChecks", epic: "E1" })] })).html;
    expect(queued).toContain(">queued<");
    expect(queued).toMatch(/data-queue="runChecks"[^>]*disabled/);
    const done = renderCriteria(data({ jobs: [jobOf({ id: "j1", action: "runChecks", epic: "E1", status: "done" })] })).html;
    expect(done).toContain(">done<");
    const running = renderCriteria(data({ jobs: [jobOf({ id: "j1", action: "runChecks", epic: "E1", status: "claimed" })] })).html;
    expect(running).toContain(">running<");
  });

  it("a job of another initiative or epic does not show", () => {
    const out = renderCriteria(data({ jobs: [jobOf({ id: "j1", action: "runChecks", epic: "E2" }), jobOf({ id: "j2", action: "runChecks", epic: "E1", initiative: "other" })] })).html;
    expect(out).not.toContain(">queued<");
  });

  it("shows the initiative Criteria each epic Criterion refines, linked", () => {
    const out = renderCriteria(data()).html;
    expect(out).toContain("refines");
    expect(out).toContain('href="#/demo/criteria/C1"');
    expect(out).toContain('href="#/demo/epics/E1/criteria/C1"');
  });

  it("lists the proposals of the newest done recheck, with Accept as a linkTicket sign-off, and hides them once dismissed", () => {
    const result = [{ criterion: "P1", code: "E1.C1", ticket: "T1", label: "E1.T1", title: "Write it" }];
    const jobs = [jobOf({ id: "r1", action: "recheckLinks", epic: "E1", status: "done", result })];
    const out = renderCriteria(data({ jobs })).html;
    expect(out).toContain('data-signoff="linkTicket"');
    expect(out).toContain("&quot;ticket&quot;:&quot;T1&quot;");
    expect(out).toContain("&quot;criterion&quot;:&quot;P1&quot;");
    expect(renderCriteria(data({ jobs, dismissed: new Set(["r1"]) })).html).not.toContain("linkTicket");
  });

  it("drops a proposal already linked meanwhile, and a proposal whose ticket is gone", () => {
    const result = [
      { criterion: "P1", code: "E1.C1", ticket: "T1", label: "E1.T1", title: "linked" },
      { criterion: "P1", code: "E1.C1", ticket: "T9", label: "E1.T9", title: "gone" },
    ];
    const s = epic({ links: [{ ticket: "T1", criterion: "P1" }] });
    const out = renderCriteria(data({ snapshot: s, jobs: [jobOf({ id: "r1", action: "recheckLinks", epic: "E1", status: "done", result })] })).html;
    expect(out).toContain("Nothing left to review.");
    expect(out).not.toContain('data-signoff="linkTicket"');
  });

  it("every in-page link parses to a route", () => {
    for (const t of targetsOf(renderCriteria(data()).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});

describe("the requests the Criteria board's controls build, as main.ts builds them", () => {
  it("every sign-off and queue body is accepted at the initiative (stored check present)", () => {
    const real = [criterion("C1", "fast"), criterion("C2", "safe")];
    const s = snapshot({ items: real, refinedBy: { C1: ["E1.C1"], C2: ["E1.C2"] }, model: { codes: { C1: "C1", C2: "C2" }, confirmations: [initiativeConfirmation], checkRun: { digest: criteriaDigest(real), at: "2026-12-01" }, checks: [check("K1", "hole", ["C1"], "gap")] } });
    const seen = expectAcceptedByActions(renderCriteria(viewData({ route, snapshot: s })).html, "demo");
    for (const a of ["confirmCriterion", "removeCriterion", "closeCheck"]) expect(seen, a).toContain(a);
  });

  it("every sign-off and queue body is accepted in an epic (recheck proposals present)", () => {
    const result = [{ criterion: "P1", code: "E1.C1", ticket: "T1", label: "E1.T1", title: "Write it" }];
    const jobs = [jobOf({ id: "r1", action: "recheckLinks", epic: "E1", status: "done", result })];
    const s = epicSnapshot({ tickets: [ticket("T1")], model: { codes: { P1: "C1" }, refines: [{ criterion: "P1", initiative: "C1" }], confirmations: [initiativeConfirmation], checks: [check("K1", "hole", ["P1"], "gap")] } });
    const seen = expectAcceptedByActions(renderCriteria(viewData({ route: epicRoute, snapshot: s, jobs })).html, "demo", "E1");
    for (const a of ["runChecks", "runClustering", "recheckLinks", "linkTicket", "closeCheck"]) expect(seen, a).toContain(a);
  });
});
