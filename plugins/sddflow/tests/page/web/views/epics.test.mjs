import { describe, expect, it } from "../../../helpers/expect.mjs";
import { epicCriterion, epicSummary, snapshot } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderEpicTabs, withEpicTabs } from "../../../../src/page/web/views/epic-tabs.mjs";
import { expectAcceptedByActions } from "./controls.mjs";
import { renderEpics } from "../../../../src/page/web/views/epics.mjs";
import { renderCriteria } from "../../../../src/page/web/views/criteria.mjs";
import { epicViewData, jobOf, targetsOf, viewData, xssSnapshot } from "../fixtures.mjs";

const route = { slug: "demo", view: "epics" };

describe("renderEpics", () => {
  it("opens with where the epics stand, then lists each epic by code, title, Criteria count and what it needs", () => {
    const out = renderEpics(viewData({ route })).html;
    expect(out.startsWith('<p class="gate-line">2 epics, 1 not green')).toBe(true);
    expect(out).toContain('href="#/demo/epics/E1"');
    expect(out).toContain("1 Criterion");
    expect(out).toContain("0 Criteria");
    expect(out).toContain("no Criteria");
  });

  it("gives an epic with Criteria a folded toggle, and none to an epic without", () => {
    const s = snapshot({ epics: [epicSummary({ id: "E1", criteria: [epicCriterion("C1")] }), epicSummary({ id: "E2", criteria: [] })] });
    const out = renderEpics(viewData({ route, snapshot: s })).html;
    expect(out.match(/data-expand=/g)?.length).toBe(1);
    expect(out).toContain('data-expand="epic:E1"');
    expect(out).toContain('aria-expanded="false"');
    expect(out).not.toContain("epic-criteria");
  });

  it("lists one row per Criterion, each linked to its page, once the epic is expanded", () => {
    const s = snapshot({ epics: [epicSummary({ id: "E1", criteria: [epicCriterion("C1"), epicCriterion("C2")] })] });
    const out = renderEpics(viewData({ route, snapshot: s, expanded: new Set(["epic:E1"]) })).html;
    expect(out).toContain('aria-expanded="true"');
    expect(out.match(/class="epic-criterion"/g)?.length).toBe(2);
    expect(out).toContain('href="#/demo/epics/E1/criteria/C1"');
    expect(out).toContain("text of C2");
  });

  it("gives each epic an explicit Open epic board link, beside its code link", () => {
    const out = renderEpics(viewData({ route })).html;
    expect(out).toContain('class="open-board" href="#/demo/epics/E1"');
    expect(out).toContain("Open epic board");
  });

  it("calls an epic green when it needs nothing", () => {
    const s = snapshot({ epics: [epicSummary({ id: "E1", criteria: [epicCriterion("C1")] })] });
    const out = renderEpics(viewData({ route, snapshot: s })).html;
    expect(out).toContain('data-tone="ok">green<');
    expect(out).toContain("1 epic, all green");
  });

  it("is read-only: only the expand toggle, no sign-off, queue button or input", () => {
    const out = renderEpics(viewData({ route })).html;
    expect(out).not.toMatch(/<input|data-signoff|data-queue/);
    expect(out.match(/<button/g)?.length ?? 0).toBe(out.match(/data-expand=/g)?.length ?? 0);
  });

  it("says so, and how to add one, with no epics", () => {
    const out = renderEpics(viewData({ route, snapshot: snapshot() })).html;
    expect(out).toContain("No epics yet.");
    expect(out).toContain("ask Claude in your terminal");
  });

  it("escapes hostile epic titles and links only to epic ids the router opens", () => {
    const out = renderEpics(viewData({ route, snapshot: xssSnapshot() })).html;
    expect(out).not.toContain("<script");
    for (const t of targetsOf(out)) expect(parseRoute(t).view, t).not.toBe("notfound");
    const odd = snapshot({ epics: [epicSummary({ id: "../x" })] });
    expect(renderEpics(viewData({ route, snapshot: odd })).html).not.toContain("href=");
  });
});

describe("renderEpicTabs", () => {
  it("shows the epic's code and title and five tabs, the right one current", () => {
    const out = renderEpicTabs(epicViewData("tickets")).html;
    expect(out).toContain("E1 · Import");
    expect(out.match(/class="nav-link"/g)).toHaveLength(5);
    for (const label of ["Criteria", "Tickets", "Board", "Requirements", "Lanes"]) expect(out).toContain(`>${label}</a>`);
    expect(out).toContain('href="#/demo/epics/E1/tickets" aria-current="page"');
    expect(out.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("keeps the Criteria tab current on a Criterion page, Tickets on a ticket page, Requirements on a graph", () => {
    expect(renderEpicTabs(epicViewData("criterion")).html).toContain('href="#/demo/epics/E1" aria-current="page"');
    expect(renderEpicTabs(epicViewData("ticket")).html).toContain('href="#/demo/epics/E1/tickets" aria-current="page"');
    expect(renderEpicTabs(epicViewData("requirement")).html).toContain('href="#/demo/epics/E1/requirements" aria-current="page"');
    expect(renderEpicTabs(epicViewData("lanes")).html).toContain('href="#/demo/epics/E1/lanes" aria-current="page"');
  });

  it("Board opens the Criteria until they are green, then the tickets", () => {
    const notGreen = epicViewData("epic");
    expect(renderEpicTabs(notGreen).html).toContain('href="#/demo/epics/E1" aria-current="false">Board<');
    const green = { ...notGreen, snapshot: { ...notGreen.snapshot, view: { ...notGreen.snapshot.view, gates: { ...notGreen.snapshot.view.gates, criteriaGreen: true } } } };
    expect(renderEpicTabs(green).html).toContain('href="#/demo/epics/E1/tickets" aria-current="false">Board<');
  });

  it("draws nothing with no epic in the route, and every link parses to a route", () => {
    expect(renderEpicTabs(viewData({ route })).html).toBe("");
    for (const t of targetsOf(renderEpicTabs(epicViewData("epic")).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("withEpicTabs puts the tabs above an epic's view and leaves an initiative view alone", () => {
    const wrapped = withEpicTabs(renderCriteria);
    expect(wrapped(epicViewData("epic")).html.startsWith('<h2 class="epic-head">')).toBe(true);
    const plain = viewData({ route: { slug: "demo", view: "criteria" } });
    expect(wrapped(plain).html).toBe(renderCriteria(plain).html);
  });
});

describe("renderEpicTabs delete button", () => {
  it("offers Delete epic between the epic head and the tabs, asking with the ticket count and the epic's work", () => {
    const jobs = [jobOf({ id: "j1", action: "runChecks", epic: "E1", status: "queued" }), jobOf({ id: "j2", action: "runChecks", epic: "E2", status: "running" })];
    const out = renderEpicTabs(epicViewData("tickets", { jobs })).html;
    expect(out).toMatch(/<\/h2>\s*<p class="head-acts">[\s\S]*data-signoff="deleteEpic"[\s\S]*<nav /);
    expect(out).toContain('data-confirm="Delete epic E1 · Import? It and its 4 tickets move to the archive. 1 queued job is removed."');
    expect(out).toContain('class="danger sm"');
  });
  it("posts an action the server accepts", () => {
    expect(expectAcceptedByActions(renderEpicTabs(epicViewData("tickets")).html, "demo", "E1")).toContain("deleteEpic");
  });
});
