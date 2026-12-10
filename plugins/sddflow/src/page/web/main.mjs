import { ApiError, getJson, postJson } from "./api.mjs";
import { html } from "./html.mjs";
import { confirmPrompt, confirmQuestion } from "./logic/confirm.mjs";
import { routeAfterDelete, routeWhenGone } from "./logic/delete.mjs";
import { dismiss, loadDismissed } from "./logic/dismissed.mjs";
import { clearsAfterPost, holdsTyping, snapshotFate, statusAfterPagePoll } from "./logic/guards.mjs";
import { afterEdgeClick, afterNodeClick, emptyGraph } from "./logic/graph-state.mjs";
import { navigationPlan, viewToStore } from "./logic/navigation.mjs";
import { createInflight } from "./logic/inflight.mjs";
import { PAGE_POLL_MS, jobsPollInterval } from "./logic/poll.mjs";
import { readLocal, viewKey, writeLocal } from "./logic/storage.mjs";
import { collectFields, requestFor } from "./requests.mjs";
import { renderQueue } from "./queue-panel.mjs";
import { hrefFor, parseRoute } from "./router.mjs";
import { renderCriteria } from "./views/criteria.mjs";
import { renderCriterion } from "./views/criterion.mjs";
import { renderDashboard } from "./views/dashboard.mjs";
import { renderEpics } from "./views/epics.mjs";
import { renderDelivery } from "./views/graph-delivery.mjs";
import { renderOverview } from "./views/graph-overview.mjs";
import { renderRequirementsGraph } from "./views/graph-requirements.mjs";
import { withEpicTabs } from "./views/epic-tabs.mjs";
import { renderInitiative } from "./views/initiative.mjs";
import { renderLanes } from "./views/lanes.mjs";
import { renderRequirements } from "./views/requirements.mjs";
import { renderTicket } from "./views/ticket.mjs";
import { renderTickets } from "./views/tickets.mjs";
import { attachZoom } from "./views/zoom.mjs";
import { renderEpicNav, renderInitiativeList, renderShell, renderStatusPill, renderViewTabs, VIEWS } from "./shell.mjs";

/** The view each route draws. A route with no entry here is a view a later task adds, and shows a placeholder meanwhile. */
const VIEW_TABLE = {
  dashboard: renderDashboard, initiative: renderInitiative, criteria: renderCriteria, epics: renderEpics,
  epic: withEpicTabs(renderCriteria), criterion: withEpicTabs(renderCriterion), tickets: withEpicTabs(renderTickets), ticket: withEpicTabs(renderTicket),
  requirements: withEpicTabs(renderRequirements), lanes: withEpicTabs(renderLanes),
  graph: renderOverview, delivery: renderDelivery, requirement: withEpicTabs(renderRequirementsGraph),
};

const messageOf = (e) => (e instanceof ApiError || e instanceof Error ? e.message : "something went wrong");

/** Starts the page in a document: draws the shell, loads what it shows and keeps it fresh (events for the open initiative and for the list, polling for the queue). */
export function start(doc) {
  const root = doc.getElementById("app");
  if (!root) return;
  const s = { project: "", watching: false, initiatives: [], snapshot: null, epicSnapshot: null, jobs: [], dismissed: new Set(), expanded: new Set(), route: parseRoute(doc.defaultView?.location.hash ?? ""), query: "", graph: emptyGraph() };
  const inflight = createInflight();
  let events = null;
  let eventsSlug = null;
  let loadedSlug;
  let loadedEpic;
  let jobsKey = "";
  let pageFailure = null;
  /** Why the snapshot of a route would not load, kept with the route so the view can say it instead of "Loading…". */
  let snapshotFailure = null;
  let jobsTimer;
  let unzoom = null;

  const region = (name) => doc.querySelector(`[data-region="${name}"]`);
  const put = (name, markup) => {
    const el = region(name);
    if (el) el.innerHTML = markup.html;
  };
  const say = (text) => {
    const el = region("status");
    if (el) el.textContent = text;
  };
  const drawParts = () => {
    put("initiatives", renderInitiativeList(s.initiatives, s.route, s.query, Date.now()));
    put("epics", renderEpicNav(s.snapshot, s.route));
    put("tabs", renderViewTabs(s.route));
    put("pill", renderStatusPill(s.snapshot, s.route));
    put("queue", renderQueue(s.jobs, s.watching));
  };
  /** Wires zoom and pan onto the overview svg the view just drew, and unwires the one it replaced. */
  const bindZoom = () => {
    unzoom?.();
    const svg = region("view")?.querySelector("svg[data-zoom]");
    unzoom = svg ? attachZoom(svg) : null;
  };
  const dataOf = (snapshot) => ({ route: s.route, snapshot, initiative: s.snapshot, jobs: s.jobs, now: Date.now(), dismissed: s.dismissed, expanded: s.expanded, ...s.graph });
  /** Draws the view again with the graph's remembered state. While the owner types in the node search, only the graph body is swapped, so the box keeps its focus. */
  const drawGraphBody = () => {
    const render = s.route.view === undefined ? undefined : VIEW_TABLE[s.route.view];
    const snapshot = s.route.epic === undefined ? s.snapshot : s.epicSnapshot;
    const body = region("view")?.querySelector("[data-graph-body]");
    if (render === undefined || snapshot === null || !body) return;
    const next = doc.createElement("template");
    next.innerHTML = render(dataOf(snapshot)).html;
    const fresh = next.content.querySelector("[data-graph-body]");
    if (!fresh) return;
    body.replaceChildren(...fresh.childNodes);
    bindZoom();
  };
  /** The view of the current route; a route whose snapshot has not arrived yet says so. */
  const drawView = () => {
    const r = s.route;
    const active = doc.activeElement;
    if (holdsTyping(active, active !== null && (region("view")?.contains(active) ?? false))) return; // a redraw would drop what the owner is typing
    if (r.view === "notfound") return put("view", html`<p class="view-placeholder">There is no such page.</p>`);
    if (r.slug === null) return put("view", html`<p class="view-placeholder">Pick an initiative.</p>`);
    if (r.view === undefined) return;
    const render = VIEW_TABLE[r.view];
    if (render === undefined) return put("view", html`<p class="view-placeholder">${s.snapshot?.title ?? r.slug}</p>`);
    const snapshot = r.epic === undefined ? s.snapshot : s.epicSnapshot;
    if (snapshot === null) {
      const failed = snapshotFailure !== null && snapshotFailure.slug === r.slug && snapshotFailure.epic === r.epic ? snapshotFailure.message : null;
      return put("view", failed === null ? html`<p class="view-placeholder">Loading…</p>` : html`<p class="view-placeholder">This page could not be loaded: ${failed}</p>`);
    }
    try {
      put("view", render(dataOf(snapshot)));
      bindZoom();
    } catch (e) {
      say(messageOf(e));
      put("view", html`<p class="view-placeholder">This page could not be drawn.</p>`);
    }
  };

  /** After a post went through, empties the text the owner typed beside the control and drops focus from it, so the redraw that follows is not held back for it. */
  const clearTyped = (scope) => {
    if (scope === null) return;
    for (const el of scope.querySelectorAll("input[data-field]")) {
      if (clearsAfterPost(el.type)) el.value = "";
    }
    const active = doc.activeElement;
    if (active !== null && scope.contains(active)) active.blur();
  };

  /** Moves the page to a route by its hash; the hashchange handler draws it. */
  const go = (next) => {
    if (doc.defaultView !== null) doc.defaultView.location.hash = hrefFor(next);
  };

  /** Loads the initiative's snapshot, and the epic's when the route names one. A slow answer for a route the page has left is dropped. */
  const loadSnapshot = async () => {
    const { slug, epic } = s.route;
    if (slug === null) return;
    const base = `/api/initiative/${encodeURIComponent(slug)}/snapshot`;
    const [initiative, inEpic] = await Promise.allSettled([getJson(base), epic === undefined ? Promise.resolve(null) : getJson(`${base}?epic=${encodeURIComponent(epic)}`)]);
    const fate = snapshotFate(s.route, { slug, epic });
    if (fate === "drop") return;
    const sameEpic = fate === "both";
    const gone = (r) => r.status === "rejected" && r.reason instanceof ApiError && r.reason.status === 404;
    const next = gone(initiative) ? routeWhenGone(s.route, "initiative") : sameEpic && gone(inEpic) ? routeWhenGone(s.route, "epic") : null;
    if (next !== null) return go(next);
    const failure = initiative.status === "rejected" ? initiative.reason : sameEpic && inEpic.status === "rejected" ? inEpic.reason : null;
    s.snapshot = initiative.status === "fulfilled" ? initiative.value : null;
    if (sameEpic) s.epicSnapshot = inEpic.status === "fulfilled" ? inEpic.value : null;
    snapshotFailure = failure === null ? null : { slug, epic: sameEpic ? epic : undefined, message: messageOf(failure) };
    say(failure === null ? "" : messageOf(failure));
    drawParts();
    drawView();
  };
  const loadInitiatives = async () => {
    try {
      s.initiatives = await getJson("/api/initiatives");
      const next = s.route.slug !== null && !s.initiatives.some((r) => r.slug === s.route.slug) ? routeWhenGone(s.route, "initiative") : null;
      if (next !== null) go(next);
    } catch (e) {
      say(messageOf(e));
    }
    drawParts();
  };
  const loadPage = async () => {
    try {
      const info = await getJson("/api/page");
      s.project = info.project;
      s.watching = info.watching;
      say(statusAfterPagePoll(region("status")?.textContent ?? "", pageFailure));
      pageFailure = null;
    } catch (e) {
      pageFailure = messageOf(e);
      say(pageFailure);
    }
  };
  const pollJobs = async () => {
    try {
      s.jobs = await getJson("/api/jobs");
      s.dismissed = loadDismissed(s.jobs.map((j) => j.id));
      put("queue", renderQueue(s.jobs, s.watching));
      const key = s.jobs.map((j) => `${j.id}:${j.status}`).join(",");
      if (key !== jobsKey) {
        jobsKey = key;
        drawView();
      }
    } catch {
      /* the next poll tries again; the page keeps the jobs it has */
    }
    clearTimeout(jobsTimer);
    jobsTimer = setTimeout(() => void pollJobs(), jobsPollInterval(s.jobs));
  };
  const watch = () => {
    const slug = s.route.slug;
    if (slug === eventsSlug) return;
    events?.close();
    events = null;
    eventsSlug = slug;
    if (slug === null || typeof EventSource === "undefined") return;
    events = new EventSource(`/api/initiative/${encodeURIComponent(slug)}/events`);
    events.onmessage = () => void loadSnapshot();
  };
  /** The list follows the project's initiatives folder: a new initiative comes from the writer, and a change in any
   * initiative moves its row's stage and time. One stream for the page's life; EventSource reconnects by itself. */
  const watchList = () => {
    if (typeof EventSource === "undefined") return;
    new EventSource("/api/initiatives/events").onmessage = () => void loadInitiatives();
  };

  /** `#/<slug>` alone opens the view last used for that initiative, else the overview graph. */
  const openStored = (slug) => {
    const saved = readLocal(viewKey(slug));
    const view = VIEWS.find((v) => v.view === saved)?.view ?? "graph";
    doc.defaultView?.location.replace(hrefFor({ slug, view }));
  };
  const route = () => {
    const next = parseRoute(doc.defaultView?.location.hash ?? "");
    const plan = navigationPlan(loadedSlug, next, loadedEpic);
    if (plan === "redirect") return openStored(next.slug);
    if (next.slug !== s.route.slug || next.view !== s.route.view || next.epic !== s.route.epic) s.graph = emptyGraph();
    s.route = next;
    const stored = viewToStore(next, VIEWS.map((v) => v.view));
    if (stored !== null && next.slug !== null) writeLocal(viewKey(next.slug), stored);
    watch();
    if (next.epic === undefined) {
      loadedEpic = undefined;
      s.epicSnapshot = null;
    }
    if (plan === "reload") {
      if (loadedSlug !== next.slug) s.snapshot = null;
      s.epicSnapshot = null;
      loadedSlug = next.slug;
      loadedEpic = next.epic;
      void loadSnapshot();
    } else {
      drawParts();
      drawView();
    }
  };

  const shell = () => {
    root.innerHTML = renderShell({ project: s.project, initiatives: s.initiatives, route: s.route, snapshot: s.snapshot, jobs: s.jobs, watching: s.watching, query: s.query }).html;
    drawView();
  };

  doc.addEventListener("input", (e) => {
    const t = e.target;
    if (t?.dataset.search === undefined) return;
    s.query = t.value;
    put("initiatives", renderInitiativeList(s.initiatives, s.route, s.query, Date.now()));
  });
  doc.addEventListener("input", (e) => {
    const t = e.target;
    if (t?.dataset.nodeSearch === undefined) return;
    s.graph = { ...s.graph, search: t.value };
    drawGraphBody();
  });

  /** A node or a line of a graph, clicked or chosen with Enter or Space: a node hides or shows its leaves, a line is focused. */
  const graphClick = (target) => {
    const el = target?.closest("[data-node],[data-edge]");
    if (!el || !region("view")?.contains(el)) return false;
    if (el.dataset.edge !== undefined) s.graph = afterEdgeClick(s.graph, el.dataset.edge);
    else if (el.dataset.node !== undefined && el.closest("[data-world]")) s.graph = afterNodeClick(s.graph, el.dataset.node);
    else return false;
    drawGraphBody();
    const same = (n) => n.dataset.node === el.dataset.node && n.dataset.edge === el.dataset.edge;
    [...(region("view")?.querySelectorAll("[data-node],[data-edge]") ?? [])].find(same)?.focus(); // the redraw replaced the element, so keyboard users keep their place
    return true;
  };
  doc.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && (e.target)?.matches("[data-node],[data-edge]") && graphClick(e.target)) e.preventDefault();
  });

  /**
   * Two clicks on the same graph node within 400 ms open its page. The browser's own dblclick is not used, because the first click redraws
   * the graph and a browser sends no dblclick to a node that was replaced between the clicks.
   */
  let lastClick = { node: null, at: 0 };
  const openOnSecondClick = (e) => {
    const el = (e.target)?.closest("[data-node][data-open]");
    if (!el || !region("view")?.contains(el)) return false;
    const second = lastClick.node === el.dataset.node && e.timeStamp - lastClick.at < 400;
    lastClick = second ? { node: null, at: 0 } : { node: el.dataset.node, at: e.timeStamp };
    if (second) doc.defaultView?.location.assign(el.dataset.open);
    return second;
  };

  doc.addEventListener("click", (e) => {
    if (e.detail !== 0 && openOnSecondClick(e)) return;
    if (graphClick(e.target)) return;
    const el = (e.target)?.closest("[data-signoff],[data-queue],[data-retry],[data-cancel-confirm],[data-dismiss],[data-expand]");
    if (!el) return;
    if (el.dataset.expand !== undefined) {
      const id = el.dataset.expand;
      if (!s.expanded.delete(id)) s.expanded.add(id); // kept across redraws, so a poll does not fold the text back
      drawView();
      (region("view")?.querySelector(`[data-expand="${CSS.escape(id)}"]`))?.focus();
      return;
    }
    if (el.dataset.dismiss !== undefined) {
      dismiss(el.dataset.dismiss);
      s.dismissed.add(el.dataset.dismiss);
      drawView();
      return;
    }
    if (el.dataset.cancelConfirm !== undefined) {
      const prompt = el.closest(".confirm-prompt");
      (prompt?.previousElementSibling)?.removeAttribute("hidden");
      prompt?.remove();
      return;
    }
    const question = confirmQuestion(el.dataset);
    if (question !== null) {
      el.hidden = true;
      el.insertAdjacentHTML("afterend", confirmPrompt(el.dataset, el.textContent ?? "").html);
      return;
    }
    if (s.route.slug === null) return;
    const scope = el.closest("[data-fields-scope]"); // a control outside every scope owns no fields, so a neighbour's input never rides along
    const req = requestFor({ dataset: el.dataset, fields: scope ? collectFields({ querySelectorAll: (sel) => scope.querySelectorAll(sel) }) : {} }, s.route.slug, s.route.epic);
    if (req === null) return;
    const key = `${req.url} ${JSON.stringify(req.body)}`;
    if (!inflight.begin(key)) return;
    (el).disabled = true;
    void postJson(req.url, req.body)
      .then(() => {
        say("");
        clearTyped(scope);
        const next = routeAfterDelete(el.dataset.signoff, JSON.parse(el.dataset.args ?? "{}"), s.route);
        if (next !== null) go(next); // the hash change reloads the page's data, so no snapshot reload here
        return Promise.all([next === null ? loadSnapshot() : undefined, el.dataset.signoff === "deleteInitiative" ? loadInitiatives() : undefined, pollJobs().then(() => undefined)]);
      })
      .catch((err) => say(messageOf(err)))
      .finally(() => {
        inflight.end(key);
        (el).disabled = false;
      });
  });

  doc.defaultView?.addEventListener("hashchange", route);

  shell();
  void (async () => {
    await Promise.all([loadPage(), loadInitiatives()]);
    shell();
    route();
    watchList();
    void pollJobs();
    setInterval(() => void loadPage().then(() => put("queue", renderQueue(s.jobs, s.watching))), PAGE_POLL_MS);
  })();
}

if (typeof document !== "undefined") start(document);
