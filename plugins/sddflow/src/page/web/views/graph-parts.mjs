import { html } from "../html.mjs";
import { RING } from "./graph-legend.mjs";

/** What a graph view draws from: the view's data and what the page remembers about the graph. */

/** The ring a Criterion or epic Criterion is drawn with, from its state. */

export function ringOfState(state) {
  return state === "satisfied" ? { colour: RING.ok }
    : state === "conflict" ? { colour: RING.bad }
    : state === "hole" ? { colour: RING.hole, dash: true }
    : state === "no-ticket" || state === "no-epic" ? { colour: RING.none, dash: true }
    : { colour: RING.none };
}

/** The search box above a graph. It is not a field of any control: typing in it only dims the nodes that do not match. */
export const searchBox = (value) =>
  html`<label class="graph-search"><span class="muted">Find a node</span> <input type="search" data-node-search value="${value}" aria-label="Find a node" placeholder="C1, E1.C2 ..."></label>`;

/** The frame of a graph: the search box, then the part that is redrawn on its own while the owner types (`data-graph-body`). */
export const graphFrame = (search, body) =>
  html`<div class="graph-view">${searchBox(search)}<div class="graph" data-graph-body>${body}</div></div>`;
