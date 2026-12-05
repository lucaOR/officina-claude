import { levels } from "../../core/readiness.mjs";
import { html } from "./html.mjs";
import { ago } from "./logic/ago.mjs";
import { LEVEL_LABEL } from "./logic/readiness-gates.mjs";
import { renderQueue } from "./queue-panel.mjs";
import { hrefFor, isEpicId, isSlug } from "./router.mjs";

/** The pages of an initiative, as tabs in the toolbar. */
export const VIEWS = [
  { view: "graph", label: "Overview graph" },
  { view: "initiative", label: "Initiative" },
  { view: "criteria", label: "Criteria" },
  { view: "epics", label: "Epics" },
  { view: "delivery", label: "Delivery" },
  { view: "dashboard", label: "Dashboard" },
];

/** The tab a route belongs to: an epic's pages (tickets, its Criteria, requirements) sit under Epics. */
export function tabOf(r) {
  switch (r.view) {
    case "criteria": return "criteria";
    case "criterion": return r.epic === undefined ? "criteria" : "epics";
    case "epics": case "epic": case "tickets": case "ticket": case "requirements": case "requirement": return "epics";
    case "lanes": return r.epic === undefined ? "graph" : "epics";
    case "graph": return "graph";
    case undefined: case "notfound": return undefined;
    default: return r.view;
  }
}

/** The initiatives whose slug or title holds the query, ignoring case. */
export function filterInitiatives(rows, query) {
  const q = query.trim().toLowerCase();
  return q === "" ? [...rows] : rows.filter((r) => r.slug.toLowerCase().includes(q) || r.title.toLowerCase().includes(q));
}

export function renderInitiativeList(rows, route, query, now) {
  const shown = filterInitiatives(rows, query);
  if (shown.length === 0) return html`<p class="queue-empty">${rows.length === 0 ? "No initiatives yet. In the terminal, ask Claude to create one." : "No initiative matches."}</p>`;
  return html`<ul class="initiative-list">${shown.map((r) => {
    const meta = [r.old ? "old format: cannot open" : r.stage, ago(r.changedAt, now)].filter((p) => p !== null && p !== "").join(" · ");
    const body = html`<span class="initiative-slug">${r.title}</span><span class="initiative-secondary">${r.slug}${meta === "" ? "" : ` · ${meta}`}</span>`;
    return r.old || !isSlug(r.slug)
      ? html`<li><span class="initiative-row" aria-disabled="true">${body}</span></li>`
      : html`<li><a class="initiative-row" href="${hrefFor({ slug: r.slug })}" aria-current="${r.slug === route.slug ? "page" : "false"}">${body}</a></li>`;
  })}</ul>`;
}

export function renderEpicNav(snapshot, route) {
  const epics = (snapshot?.epics ?? []).filter((e) => isEpicId(e.id));
  if (route.slug === null || epics.length === 0) return html``;
  const slug = route.slug;
  return html`<nav class="epic-nav" aria-label="Epics"><h2 class="side-heading">Epics</h2><ul class="initiative-list">${epics.map((e) => html`<li><a class="initiative-row" href="${hrefFor({ slug, view: "epic", epic: e.id })}" aria-current="${route.epic === e.id ? "page" : "false"}"><span class="initiative-slug mono">${e.id}</span><span class="initiative-secondary">${e.title}</span></a></li>`)}</ul></nav>`;
}

const LEVEL_VIEW = { initiative: "initiative", criteria: "criteria", epics: "epics", tickets: "epics" };

/** Four level dots and the first level that needs the user, linked to where they fix it. */
export function renderStatusPill(snapshot, route) {
  if (route.slug === null || snapshot === null) return html``;
  const all = levels(snapshot);
  const next = all.find((l) => !l.done);
  const dots = all.map((l) => html`<span class="pill-dot" role="img" data-done="${l.done}" data-now="${l === next}" aria-label="${LEVEL_LABEL[l.name]}: ${l.done ? "done" : "not done"}"></span>`);
  if (!next) return html`<span class="status-pill">${dots}<span class="pill-reason">All done</span></span>`;
  return html`<a class="status-pill" href="${hrefFor({ slug: route.slug, view: LEVEL_VIEW[next.name] })}" aria-label="${LEVEL_LABEL[next.name]} · ${next.reason}">${dots}<span class="pill-reason"><span class="pill-level">${LEVEL_LABEL[next.name]}</span><span class="pill-why"> · ${next.reason}</span></span></a>`;
}

export function renderViewTabs(route) {
  if (route.slug === null) return html``;
  const slug = route.slug;
  const here = tabOf(route);
  return html`<nav class="views" aria-label="Views">${VIEWS.map((v) => html`<a class="nav-link" href="${hrefFor({ slug, view: v.view })}" aria-current="${v.view === here ? "page" : "false"}">${v.label}</a>`)}</nav>`;
}

/**
 * The page around a view: the project path on top, the initiatives (with search), the epics, the status pill and the queue in
 * the sidebar, the view tabs in the toolbar. Each part sits in a `data-region` element, so the page can swap one part without
 * touching the search box or the view.
 */
export function renderShell(s) {
  const now = s.now ?? Date.now();
  const query = s.query ?? "";
  return html`<div class="app">
  <aside class="sidebar" aria-label="Sidebar">
    <div class="sidebar-top"><span class="app-name">sddflow</span></div>
    <div class="sidebar-body">
      <section class="initiatives" aria-label="Initiatives">
        <h2 class="side-heading">Initiatives</h2>
        <input type="search" class="initiative-search" data-search aria-label="Search initiatives" placeholder="Search initiatives" value="${query}">
        <div data-region="initiatives">${renderInitiativeList(s.initiatives, s.route, query, now)}</div>
      </section>
      <div data-region="pill">${renderStatusPill(s.snapshot, s.route)}</div>
      <div data-region="epics">${renderEpicNav(s.snapshot, s.route)}</div>
      <div data-region="queue">${renderQueue(s.jobs, s.watching)}</div>
    </div>
  </aside>
  <div class="main">
    <header class="page-head"><span class="side-heading">Project</span> <code class="project-path" title="${s.project}">${s.project}</code></header>
    <div class="toolbar"><div data-region="tabs">${renderViewTabs(s.route)}</div></div>
    <div class="main-body">
      <p class="status-line" role="status" data-region="status"></p>
      <main id="view" data-region="view"></main>
    </div>
  </div>
</div>`;
}
