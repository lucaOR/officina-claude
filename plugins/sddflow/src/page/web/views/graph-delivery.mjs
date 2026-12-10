import { html } from "../html.mjs";
import { hrefFor } from "../router.mjs";
import { epicModel } from "./graph-epic.mjs";
import { drawGraph } from "./graph-overview.mjs";

/** The epics to choose from, as links; the chosen one is marked. */
const picker = (slug, epics, chosen) => html`<nav class="epic-picker" aria-label="Epic">${epics.map((e) =>
  html`<a href="${hrefFor({ slug, view: "delivery", epic: e.id })}" ${e.id === chosen ? html`aria-current="page"` : ""}>${e.id} ${e.title}</a>`)}</nav>`;

/**
 * Delivery shows one epic at a time, picked from a row of links: the epic in the centre, its Criteria in a wedge per area and its tickets
 * as leaves, each joined to the Criteria it serves. With no epic chosen it only offers the choice.
 */
export function renderDelivery(d) {
  const slug = d.route.slug;
  const epics = d.initiative?.epics ?? [];
  if (d.route.epic === undefined) {
    if (epics.length === 0) return html`<p>No epics yet. <a href="${hrefFor({ slug, view: "epics" })}">Create one</a></p>`;
    return html`<div class="graph graph-empty"><p>Pick an epic to see its areas and tickets.</p>${picker(slug, epics, undefined)}</div>`;
  }
  return html`${picker(slug, epics, d.route.epic)}${drawGraph(d, epicModel(d))}`;
}
