/** What the graph views remember between redraws: the search text, the nodes whose leaves are hidden, the focused line and the selected node. All keyed by node or line id, so a refreshed snapshot draws the same picture. */

export const emptyGraph = () => ({ search: "", hidden: new Set(), focus: null, selected: null });

/** The set with `id` added, or removed when it was there. The input is left as it was. */
export function toggled(set, id) {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
}

/** Whether a search is active and the label does not hold it, ignoring case; such a node is drawn faint. */
export function dimmedBy(search, label) {
  const q = search.trim().toLowerCase();
  return q !== "" && !label.toLowerCase().includes(q);
}

/** The state after a click on a node: its leaves are hidden or shown again, and it becomes the selected node. */
export const afterNodeClick = (g, id) => ({ ...g, hidden: toggled(g.hidden, id), selected: id });

/** The state after a click on a line: it is focused, or the focus is dropped when it already was. */
export const afterEdgeClick = (g, key) => ({ ...g, focus: g.focus === key ? null : key });
