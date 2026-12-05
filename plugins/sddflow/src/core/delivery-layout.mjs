/**
 * `ref` is the group id, Criterion id or ticket id the node stands for; `id` is unique in the picture, because every
 * epic numbers its Criteria and tickets from 1 and so each is drawn in its own group's column as `<group>/<id>`.
 * `epic` is the id of the group the node belongs to.
 */

export const COLUMN_W = 130;
const ROW = 50;
const Y_EPIC = 120;
const R = { epic: 26, criterion: 20, ticket: 16 };
const MARGIN = 70;

/** The id of a Criterion or ticket drawn in a group's column. */
export const groupNodeId = (group, item) => `${group}/${item}`;

/**
 * One column per group: the group node, its Criteria stacked above and its tickets stacked below, with a straight line
 * from each Criterion to each ticket that serves it. Pure and deterministic.
 */
export function deliveryLayout(groups) {
  const nodes = [];
  const edges = [];
  groups.forEach((g, col) => {
    const x = MARGIN + col * COLUMN_W;
    nodes.push({ id: g.id, kind: "epic", ref: g.id, x, y: Y_EPIC, r: R.epic, epic: g.id });
    g.criteria.forEach((c, i) => {
      nodes.push({ id: groupNodeId(g.id, c.id), kind: "criterion", ref: c.id, x, y: Y_EPIC - ROW * (i + 1), r: R.criterion, epic: g.id });
    });
    g.tickets.forEach((t, i) => {
      const id = groupNodeId(g.id, t.id);
      nodes.push({ id, kind: "ticket", ref: t.id, x, y: Y_EPIC + ROW * (i + 1), r: R.ticket, epic: g.id });
      for (const c of t.serves) if (g.criteria.some((k) => k.id === c)) edges.push({ from: groupNodeId(g.id, c), to: id });
    });
  });

  // Criteria stack upward, so shift everything down when the tallest stack would leave the top of the picture.
  const top = Math.min(...nodes.map((n) => n.y - n.r), Infinity);
  if (top < 10) for (const n of nodes) n.y += 10 - top;
  return { nodes, edges };
}
