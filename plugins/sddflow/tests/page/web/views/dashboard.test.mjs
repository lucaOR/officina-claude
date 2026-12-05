import { describe, expect, it } from "../../../helpers/expect.mjs";
import { briefDigest } from "../../../../src/core/readiness.mjs";
import { criteriaDigest, digestFor } from "../../../../src/core/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderDashboard } from "../../../../src/page/web/views/dashboard.mjs";
import { criterion, emptyDashboard, epicSummary, snapshot } from "../../../fixtures/model.mjs";
import { expectAcceptedByActions } from "./controls.mjs";
import { HOSTILE, jobOf, richSnapshot, targetsOf, viewData, xssSnapshot } from "../fixtures.mjs";

const route = { slug: "demo", view: "dashboard" };

/** A confirmed initiative whose one confirmed Criterion is refined by E1, and E1 has an unverified batch to check. */
function verifySnapshot() {
  const brief = { description: "x", references: [], notes: [] };
  const items = [criterion("AC-1", "Export works")];
  const m = { codes: { "AC-1": "C1" }, refines: [], links: [], areas: [], reqs: [], checks: [] };
  const conf = { kind: "criterion", id: "AC-1", digest: digestFor("criterion", "AC-1", { "AC-1": "Export works" }, { ...snapshot().model, ...m, confirmations: [] }), brief: briefDigest(brief), at: "2026-12-01" };
  return snapshot({
    brief, items, refinedBy: { "AC-1": ["E1.C1"] },
    model: { codes: m.codes, checkRun: { digest: criteriaDigest(items), at: "2026-12-01" }, confirmations: [{ kind: "initiative", id: "initiative", digest: briefDigest(brief), at: "2026-12-01" }, conf] },
    epics: [epicSummary({ id: "E1", dashboard: emptyDashboard({ next: { label: "Check 3 items against code", target: "tickets", action: "verify-batch", epic: undefined } }) })],
  });
}

describe("renderDashboard", () => {
  it("opens with where the initiative stands", () => {
    const out = renderDashboard(viewData({ route, snapshot: richSnapshot() })).html;
    expect(out.startsWith('<p class="gate-line')).toBe(true);
    expect(out).toContain("Ready · next: ");
  });

  it("shows the open findings count, progress, time and the attention list", () => {
    const out = renderDashboard(viewData({ route })).html;
    expect(out).toContain("1 open finding.");
    expect(out).toContain("items checked against code");
    expect(out).toContain("Estimated 0 h, logged 0 h.");
    expect(out).toContain("Nothing needs attention.");
  });

  it("Mark all as seen is a sign-off and the dashboard queues nothing without a verify step", () => {
    const out = renderDashboard(viewData({ route })).html;
    expect(out).toContain('data-signoff="markSeen"');
    expect(out).not.toContain("data-queue");
  });

  it("a verify next step in an epic is a queue button for verify in that epic, and shows its job state", () => {
    const s = verifySnapshot();
    const epics = s.epics.map((e) => ({ ...e, dashboard: { ...e.dashboard, next: { label: "E1: Check 3 items against code", target: "tickets", action: "verify-batch", epic: "E1" } } }));
    const withEpic = { ...s, epics };
    const out = renderDashboard(viewData({ route, snapshot: withEpic })).html;
    expect(out).toContain('data-queue="verify"');
    expect(out).toContain('data-epic="E1"');
    expect(out).toContain("E1: Check 3 items against code");
    const queued = renderDashboard(viewData({ route, snapshot: withEpic, jobs: [jobOf({ id: "j1", action: "verify", epic: "E1" })] })).html;
    expect(queued).toContain(">queued<");
    expect(queued).toContain("disabled");
  });

  it("a next step that is not a verify run is a link to its page", () => {
    const out = renderDashboard(viewData({ route, snapshot: snapshot({ title: "t" }) })).html;
    expect(targetsOf(out).filter((t) => t.startsWith("#")).every((t) => parseRoute(t).view !== "notfound")).toBe(true);
  });

  it("an attention row links to a page the router opens", () => {
    const s = richSnapshot();
    const items = s.items.map((i) => ({ ...i, state: "contradicted" }));
    const out = renderDashboard(viewData({ route, snapshot: { ...s, items } })).html;
    const links = targetsOf(out).filter((t) => t.startsWith("#/demo/criteria/"));
    expect(links.length).toBeGreaterThan(0);
    for (const t of targetsOf(out).filter((x) => x.startsWith("#"))) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("uses no style attribute: the progress bar is an SVG", () => {
    const out = renderDashboard(viewData({ route })).html;
    expect(out).not.toMatch(/\sstyle=/);
    expect(out).toContain("<svg");
  });

  it("escapes hostile text", () => {
    const out = renderDashboard(viewData({ route, snapshot: xssSnapshot() })).html;
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toContain(HOSTILE);
  });

  it("the requests it builds pass the actions' own checks", () => {
    expect(expectAcceptedByActions(renderDashboard(viewData({ route })).html, "demo")).toEqual(["markSeen"]);
  });
});
