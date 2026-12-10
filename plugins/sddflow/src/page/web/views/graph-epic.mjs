import { INITIATIVE_ID } from "../../../core/overview-layout.mjs";
import { codeOf, criteriaOf, epicCriterionHref } from "../logic/helpers.mjs";
import { hrefFor } from "../router.mjs";
import { ringOfState } from "./graph-parts.mjs";
import { RING } from "./graph-legend.mjs";

/** A ticket's ring: red when blocked, green when done or built, the rest plain. */
const ticketRing = (status) => ({ colour: status === "blocked" ? RING.bad : status === "done" || status === "built" ? RING.ok : RING.none });

/**
 * What `drawGraph` draws for one epic, read from the epic's own snapshot: the epic in the centre, its Criteria grouped by area (a Criterion with
 * no area has the empty area, so the group is unnamed), and its tickets as leaves joined to the Criteria they serve through the links.
 * Names are qualified (`E1.C3`, `E1.T4`).
 */
export function epicModel(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const epic = d.route.epic ?? "";
  const centre = `${epic} ${s.up?.epic.title ?? ""}`.trim();
  const info = new Map([[INITIATIVE_ID, {
    label: centre, kind: "epic", parents: [], href: hrefFor({ slug, view: "epic", epic }), ring: { colour: RING.none },
    tip: [centre, `${criteriaOf(s).length} Criteria`, `${s.tickets.length} tickets`],
  }]]);
  const areaOf = new Map();
  for (const a of s.model.areas) for (const id of a.criteria) areaOf.set(id, a.name);
  const codes = new Map();
  const criteria = criteriaOf(s).map((c) => {
    const code = codeOf(s, c.id);
    codes.set(c.id, code);
    const area = areaOf.get(c.id) ?? "";
    const state = s.view.states[c.id] ?? "draft";
    info.set(code, { label: code, kind: "epic-criterion", ring: ringOfState(state), parents: [INITIATIVE_ID], href: epicCriterionHref(slug, code), tip: [`${code} · epic Criterion`, `State: ${state}`, ...(area === "" ? [] : [`Area: ${area}`])] });
    return { code, area };
  });
  const tickets = s.tickets.map((t) => {
    const label = `${epic}.${t.id}`;
    const serves = [...new Set(s.model.links.filter((l) => l.ticket === t.id && codes.has(l.criterion)).map((l) => codes.get(l.criterion)))];
    const status = s.statuses[t.id] ?? "draft";
    info.set(label, { label, kind: "ticket", ring: ticketRing(status), parents: serves.length > 0 ? serves : [INITIATIVE_ID], href: hrefFor({ slug, view: "ticket", epic, ticket: t.id }), tip: [`${label} · ticket`, `Status: ${status}`, ...(serves.length > 0 ? [`Serves ${serves.join(", ")}`] : ["Serves no Criterion"])] });
    return { id: label, criteria: serves };
  });
  return { info, layoutInput: { criteria, tickets }, ariaLabel: "Delivery graph", trayLabel: "Tickets serving no Criterion", sizes: "large = epic · middle = Criterion · small = ticket · wedges are areas", zoomKey: `${slug}/delivery/${epic}` };
}
