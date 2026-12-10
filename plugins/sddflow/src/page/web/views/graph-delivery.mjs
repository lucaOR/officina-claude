import { deliveryLayout, groupNodeId } from "../../../core/delivery-layout.mjs";
import { html } from "../html.mjs";
import { dimmedBy } from "../logic/graph-state.mjs";
import { epicCriterionHref } from "../logic/helpers.mjs";
import { hrefFor, parseRoute } from "../router.mjs";
import { graphFrame } from "./graph-parts.mjs";
import { RING } from "./graph-legend.mjs";

/** A node's ring: red for a conflict or a blocked ticket, green for a satisfied Criterion or a ticket that is done, the rest plain. */
const ringOf = (state) =>
  state === "conflict" || state === "blocked" ? RING.bad : state === "satisfied" || state === "done" || state === "built" ? RING.ok : RING.none;

/** Epics as columns: each epic with its Criteria above and the tickets it delivers below, every name qualified (`E1.C3`, `E1.T4`). A node opens its page. */
export function renderDelivery(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const { nodes, edges } = deliveryLayout(s.epics.map((e) => ({ id: e.id, title: e.title, criteria: e.criteria.map((c) => ({ id: c.id, code: c.code })), tickets: e.tickets.map((t) => ({ id: t.id, serves: t.serves })) })));
  if (nodes.length === 0) return html`<p>No epics yet. <a href="${hrefFor({ slug, view: "epics" })}">Create one</a></p>`;
  if (s.epics.every((e) => e.tickets.length === 0)) {
    return html`<div class="graph graph-empty"><p>No tickets yet, so nothing is delivered and no line joins a Criterion to a ticket. The Criteria are listed on the <a href="${hrefFor({ slug, view: "epics" })}">Epics page</a>.</p></div>`;
  }
  const pos = new Map(nodes.map((n) => [n.id, n]));
  const w = Math.max(600, Math.max(0, ...nodes.map((n) => n.x + n.r)) + 70);
  const h = Math.max(300, Math.max(0, ...nodes.map((n) => n.y + n.r)) + 40);
  const byId = new Map(s.epics.map((e) => [e.id, e]));
  const rows = new Map(
    s.epics.flatMap((e) => [
      ...e.criteria.map((c) => [groupNodeId(e.id, c.id), { code: c.code, state: c.state }]),
      ...e.tickets.map((t) => [groupNodeId(e.id, t.id), { code: t.code, state: t.status }]),
    ]),
  );
  const label = (n) => (n.kind === "epic" ? n.ref : rows.get(n.id)?.code ?? `${n.epic}.${n.ref}`);
  const href = (n) =>
    n.kind === "epic" ? hrefFor({ slug, view: "epic", epic: n.ref }) : n.kind === "ticket" ? hrefFor({ slug, view: "ticket", epic: n.epic, ticket: n.ref }) : epicCriterionHref(slug, label(n));
  const node = (n) => {
    const name = label(n);
    const dim = dimmedBy(d.search, name);
    const target = href(n);
    const body = html`<circle cx="${n.x}" cy="${n.y}" r="${n.r}" fill="var(--bg)" stroke="${n.kind === "epic" ? "var(--focus)" : ringOf(rows.get(n.id)?.state)}" stroke-width="2"></circle><text x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="var(--text)" font-size="${n.kind === "epic" ? 11 : 10}" font-weight="600">${name}</text>`;
    return html`<g data-node="${n.id}" opacity="${dim ? 0.2 : 1}"><title>${n.kind === "epic" ? `${n.ref} ${byId.get(n.ref)?.title ?? ""}`.trim() : name}</title>${parseRoute(target).view === "notfound" ? body : html`<a href="${target}" aria-label="${name} ${n.kind}">${body}</a>`}</g>`;
  };
  return graphFrame(d.search, html`<svg role="group" aria-label="Delivery graph" viewBox="0 0 ${w} ${h}" width="${w}" class="graph-svg">
    <rect width="${w}" height="${h}" fill="var(--surface)"></rect>
    ${edges.map((e) => {
      const a = pos.get(e.from);
      const b = pos.get(e.to);
      return html`<line x1="${a.x}" y1="${a.y + a.r}" x2="${b.x}" y2="${b.y - b.r}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="4 5"></line>`;
    })}
    ${nodes.map(node)}
    <g font-size="11" fill="var(--text-muted)" aria-label="Legend"><text x="16" y="${h - 28}">Columns are epics: Criteria above, tickets it delivers below.</text></g>
  </svg>`);
}
