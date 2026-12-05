import { describe, expect, it } from "../../helpers/expect.mjs";
import { parseRoute } from "../../../src/page/web/router.mjs";
import { filterInitiatives, renderEpicNav, renderInitiativeList, renderShell, renderStatusPill, renderViewTabs, tabOf } from "../../../src/page/web/shell.mjs";
import { HOSTILE, initiativeRows, jobsEveryStatus, richSnapshot, xssJobs, xssRows, xssSnapshot } from "./fixtures.mjs";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const data = (over = {}) => ({
  project: "/home/me/work/demo-project", initiatives: initiativeRows(), route: { slug: "demo", view: "dashboard" }, snapshot: richSnapshot(),
  jobs: jobsEveryStatus(), watching: true, now: NOW, ...over,
});

/** Every href and data-nav value in a piece of markup. */
const targets = (markup) => [...markup.matchAll(/\b(?:href|data-nav)="([^"]*)"/g)].map((m) => m[1] ?? "");

describe("renderShell", () => {
  it("shows the full project path in the header", () => {
    expect(renderShell(data()).html).toContain("/home/me/work/demo-project");
  });

  it("lists the initiatives, the epics, the view tabs, the status pill and the queue", () => {
    const out = renderShell(data()).html;
    expect(out).toContain("Demo initiative");
    expect(out).toContain('aria-label="Epics"');
    expect(out).toContain('aria-label="Views"');
    expect(out).toContain("status-pill");
    expect(out).toContain('aria-label="Queue"');
    expect(out).toContain('data-search');
    expect(out).toContain("Retry");
  });

  it("puts the status pill in the sidebar, not the toolbar", () => {
    const out = renderShell(data()).html;
    const sidebar = out.slice(out.indexOf("<aside"), out.indexOf("</aside>"));
    expect(sidebar).toContain("status-pill");
    expect(out.slice(out.indexOf("</aside>"))).not.toContain("status-pill");
  });

  it("lists an old-format initiative without a link", () => {
    const out = renderInitiativeList(initiativeRows(), { slug: "demo", view: "dashboard" }, "", NOW).html;
    expect(out).toContain("old format");
    expect(out).not.toContain('href="#/legacy"');
  });

  it("filters the initiatives by slug or title, ignoring case", () => {
    const rows = initiativeRows();
    expect(filterInitiatives(rows, "LEG").map((r) => r.slug)).toEqual(["legacy"]);
    expect(filterInitiatives(rows, "initiative").map((r) => r.slug)).toEqual(["demo"]);
    expect(filterInitiatives(rows, "  ").length).toBe(2);
    expect(renderInitiativeList(rows, { slug: null }, "zzz", NOW).html).toContain("No initiative matches.");
  });

  it("with no initiatives at all, points to the terminal to create one; a search with no match does not", () => {
    expect(renderInitiativeList([], { slug: null }, "", NOW).html).toContain("ask Claude to create one");
    expect(renderInitiativeList(initiativeRows(), { slug: null }, "zzz", NOW).html).not.toContain("ask Claude");
  });

  it("puts the epics under their heading and marks the open one", () => {
    const out = renderEpicNav(richSnapshot(), { slug: "demo", view: "epic", epic: "E1" }).html;
    expect(out).toContain("E1");
    expect(out).toContain("Import");
    expect(out).toContain('href="#/demo/epics/E1"');
  });

  it("shows no epic nav, tabs or pill without an initiative", () => {
    expect(renderEpicNav(richSnapshot(), { slug: null }).html).toBe("");
    expect(renderViewTabs({ slug: null }).html).toBe("");
    expect(renderStatusPill(richSnapshot(), { slug: null }).html).toBe("");
    expect(renderStatusPill(null, { slug: "demo" }).html).toBe("");
  });

  it("marks the tab of the current view", () => {
    expect(renderViewTabs({ slug: "demo", view: "ticket", epic: "E1", ticket: "T1" }).html).toMatch(/aria-current="page">Epics/);
    expect(tabOf(parseRoute("#/demo/criteria/C1"))).toBe("criteria");
    expect(tabOf(parseRoute("#/demo/epics/E1/criteria/C1"))).toBe("epics");
    expect(tabOf(parseRoute("#/demo/lanes"))).toBe("graph");
    expect(tabOf(parseRoute("#/demo/epics/E1/lanes"))).toBe("epics");
    expect(tabOf({ slug: "demo" })).toBeUndefined();
  });

  it("links the pill to the first level that needs the owner", () => {
    const out = renderStatusPill(richSnapshot(), { slug: "demo", view: "dashboard" }).html;
    expect(out).toMatch(/<a class="status-pill" href="#\/demo\/[a-z]+"/);
    expect(out).toContain("pill-why");
  });

  it("every href and data-nav parses to a route that is not notfound", () => {
    const routes = [{ slug: null }, { slug: "demo", view: "dashboard" }, { slug: "demo", view: "epic", epic: "E1" }, { slug: "demo", view: "criterion", code: "C1" }];
    for (const route of routes) {
      for (const t of targets(renderShell(data({ route })).html)) {
        expect(t, t).toMatch(/^#\//);
        expect(parseRoute(t).view, t).not.toBe("notfound");
      }
    }
    expect(targets(renderShell(data()).html).length).toBeGreaterThan(8);
  });

  it("escapes hostile text everywhere and writes no style attribute", () => {
    const out = renderShell(data({ project: HOSTILE, initiatives: xssRows(), snapshot: xssSnapshot(), jobs: xssJobs(), query: HOSTILE })).html;
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain(" style=");
    expect(renderShell(data()).html).not.toContain(" style=");
  });

  it("shows a slug or epic id the router would reject as plain text, never as a link", () => {
    const rows = [{ slug: "Bad Slug", title: "Odd one", stage: "draft", changedAt: null, old: false }, ...initiativeRows()];
    const list = renderInitiativeList(rows, { slug: null }, "", NOW).html;
    expect(list).toContain("Odd one");
    expect(list).not.toContain("Bad Slug\"");
    expect(list).not.toContain('href="#/Bad');
    expect(list).toContain('href="#/demo"');
    const snap = richSnapshot();
    const odd = { ...snap, epics: [{ ...snap.epics[0], id: "x/../y", title: "Odd epic" }, ...snap.epics] };
    const nav = renderEpicNav(odd, { slug: "demo", view: "epics" }).html;
    expect(nav).not.toContain("Odd epic");
    expect(nav).toContain('href="#/demo/epics/E1"');
    for (const t of targets(list + nav)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});
