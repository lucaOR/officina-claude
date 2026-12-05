import { html } from "../html.mjs";
import { phasePath } from "../logic/helpers.mjs";
import { deleteQuestion, workCounts } from "../logic/delete.mjs";
import { hrefFor } from "../router.mjs";
import { signoff } from "./parts.mjs";

const LABEL = { criteria: "Criteria", tickets: "Tickets", board: "Board", requirements: "Requirements", lanes: "Lanes" };
const TABS = ["criteria", "tickets", "board", "requirements", "lanes"];

/** The tab a route sits under: the Criteria tab also covers the Criterion pages, Tickets the ticket pages, Requirements one Criterion's graph. */
export function tabOfView(view) {
  switch (view) {
    case "epic": case "criterion": return "criteria";
    case "tickets": case "ticket": return "tickets";
    case "requirements": case "requirement": return "requirements";
    case "lanes": return "lanes";
    default: return null;
  }
}

/** The epic's code and title, with the row of its pages under it. Board opens whichever board the phase calls for: the Criteria until they are green, then the tickets. */
export function renderEpicTabs(d) {
  const slug = d.route.slug;
  const epic = d.route.epic;
  if (epic === undefined) return html``;
  const here = tabOfView(d.route.view);
  const title = d.snapshot.up?.epic.title;
  const href = {
    criteria: hrefFor({ slug, view: "epic", epic }), tickets: hrefFor({ slug, view: "tickets", epic }), board: phasePath(slug, d.snapshot.view.gates, epic),
    requirements: hrefFor({ slug, view: "requirements", epic }), lanes: hrefFor({ slug, view: "lanes", epic }),
  };
  const name = title === undefined ? epic : `${epic} · ${title}`;
  const ask = deleteQuestion("epic", { name, tickets: d.snapshot.tickets.length, ...workCounts(d.jobs, { initiative: slug, epic }) });
  return html`<h2 class="epic-head">${name}</h2>
<p class="head-acts">${signoff("Delete epic", "deleteEpic", { confirm: ask, cls: "danger sm", label: `Delete epic ${name}` })}</p>
<nav aria-label="Epic" class="epic-tabs views">${TABS.map((t) => html`<a class="nav-link" href="${href[t]}" aria-current="${t === here ? "page" : "false"}">${LABEL[t]}</a>`)}</nav>`;
}

/** A view with the epic's tabs above it when the route names an epic. */
export const withEpicTabs = (render) => (d) =>
  d.route.epic === undefined ? render(d) : html`${renderEpicTabs(d)}${render(d)}`;
