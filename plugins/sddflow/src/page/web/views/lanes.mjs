import { html } from "../html.mjs";
import { codeOf, criteriaOf, criterionHref, labeller, ticketHref } from "../logic/helpers.mjs";
import { hrefFor } from "../router.mjs";
import { gateLine, linkTo, plural, ring } from "./parts.mjs";

/** The tickets serving each Criterion. An epic's own links say it; at the initiative the epics' summaries do: a ticket serves the Criterion that its epic Criterion refines. */
function chipsOf(d, id) {
  const s = d.snapshot;
  const slug = d.route.slug;
  if (s.level === "epic") {
    const name = labeller(s);
    const ids = s.model.links.filter((l) => l.criterion === id).map((l) => l.ticket);
    return s.tickets.filter((t) => ids.includes(t.id)).map((t) => ({ label: name(t.id), href: ticketHref(slug, s, t.id), status: s.statuses[t.id] ?? "draft" }));
  }
  return s.epics.flatMap((e) => {
    const mine = new Set(e.criteria.filter((c) => c.refines.includes(id)).map((c) => c.id));
    return e.tickets.filter((t) => t.serves.some((c) => mine.has(c))).map((t) => ({ label: t.code, href: hrefFor({ slug, view: "ticket", epic: e.id, ticket: t.id }), status: t.status }));
  });
}

/** One lane per Criterion: its code and state ring, then a chip for each ticket that serves it, with the ticket's status ring. */
export function renderLanes(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const criteria = criteriaOf(s);
  if (criteria.length === 0) return html`${gateLine("No Criteria yet")}<p>No Criteria yet.</p>`;
  const lanes = criteria.map((c) => ({ c, code: codeOf(s, c.id), chips: chipsOf(d, c.id) }));
  const bare = lanes.filter((l) => l.chips.length === 0).length;
  return html`${gateLine(`${plural(lanes.length, "lane", "lanes")}, ${bare === 0 ? "every one has a ticket" : `${bare} with no ticket`}`)}
<div class="lanes">${lanes.map((l) => html`<section class="lane" aria-label="Lane ${l.code}">
  <h3 class="lane-head">${ring(s.view.states[l.c.id] ?? "draft", 20)} ${linkTo(criterionHref(slug, s, l.code), l.code)}</h3>
  ${l.chips.length === 0 ? html`<span class="lane-empty">No ticket yet</span>` : html`<ul class="lane-chips">${l.chips.map((t) => html`<li>${ring(t.status, 16)} ${linkTo(t.href, t.label)}</li>`)}</ul>`}
</section>`)}</div>`;
}
