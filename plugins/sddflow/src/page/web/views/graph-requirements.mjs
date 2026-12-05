import { html } from "../html.mjs";
import { dimmedBy } from "../logic/graph-state.mjs";
import { codeOf, criterionByCode, criterionHref, labeller } from "../logic/helpers.mjs";
import { hrefFor, parseRoute } from "../router.mjs";
import { graphFrame } from "./graph-parts.mjs";
import { RING } from "./graph-legend.mjs";

const CX = 300;
const CY = 200;
const R_LEAF = 130;

/** A link, or the plain text when the router would not open it. */
const open = (href, text) => (parseRoute(href).view === "notfound" ? html`${text}` : html`<a href="${href}">${text}</a>`);

/**
 * One Criterion at the centre, its requirements as leaves joined by straight lines. A green ring means the requirement implements
 * the Criterion, a red one that it contradicts it. Leaves are labelled E1.R1, E1.R2 ... from the stored Q<n> id, never by raw id.
 */
export function renderRequirementsGraph(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const epic = d.route.epic;
  const asked = d.route.code ?? "";
  const crit = criterionByCode(s, epic === undefined || asked.includes(".") ? asked : `${epic}.${asked}`); // an epic's route carries the bare code, and the epic shows its Criteria qualified
  const back = epic === undefined ? { href: hrefFor({ slug, view: "graph" }), text: "Back to the graph" } : { href: hrefFor({ slug, view: "requirements", epic }), text: "Back to the requirements" };
  if (!crit) return html`<p>No Criterion ${d.route.code ?? ""} in this ${epic === undefined ? "initiative" : "epic"}. ${open(back.href, back.text)}</p>`;
  const shown = codeOf(s, crit.id);
  const name = labeller(s);
  const reqs = s.model.reqs.filter((r) => r.criterion === crit.id).map((r) => ({ ...r, code: name(r.id) }));
  const n = reqs.length;
  const svg = html`<svg role="group" aria-label="Requirements of ${shown}" viewBox="0 0 600 400" class="graph-svg">
    <rect width="600" height="400" fill="var(--surface)"></rect>
    ${reqs.map((r, i) => {
      const a = -Math.PI / 2 + (2 * Math.PI * i) / n;
      const x = CX + R_LEAF * Math.cos(a);
      const y = CY + R_LEAF * Math.sin(a);
      return html`<g data-req="${r.code}" opacity="${dimmedBy(d.search, r.code) ? 0.2 : 1}">
        <line x1="${CX + 30 * Math.cos(a)}" y1="${CY + 30 * Math.sin(a)}" x2="${x - 20 * Math.cos(a)}" y2="${y - 20 * Math.sin(a)}" stroke="var(--border-strong)" stroke-width="1" stroke-dasharray="4 5"></line>
        <g role="img" aria-label="${r.code} ${r.relation}"><title>${r.code} ${r.relation}: ${r.text}</title>
        <circle cx="${x}" cy="${y}" r="20" fill="var(--bg)" stroke="${r.relation === "implements" ? RING.ok : RING.bad}" stroke-width="2"></circle>
        <text x="${x}" y="${y + 4}" text-anchor="middle" fill="var(--text)" font-size="11" font-weight="600">${r.code}</text></g></g>`;
    })}
    <g role="img" aria-label="${shown} Criterion"><circle cx="${CX}" cy="${CY}" r="30" fill="var(--bg)" stroke="${n === 0 ? RING.hole : RING.none}" stroke-width="2.5" ${n === 0 ? html`stroke-dasharray="5 4"` : ""}></circle>
    <text x="${CX}" y="${CY + 4}" text-anchor="middle" fill="var(--text)" font-size="12" font-weight="600">${shown}</text></g>
    <g font-size="11" fill="var(--text-muted)" aria-label="Legend">
      <line x1="16" y1="360" x2="30" y2="360" stroke="${RING.ok}" stroke-width="2"></line><text x="38" y="364">green: implements</text>
      <line x1="16" y1="376" x2="30" y2="376" stroke="${RING.bad}" stroke-width="2"></line><text x="38" y="380">red: contradicts</text>
    </g></svg>`;
  const list = n === 0 ? html`<p>No requirement yet: this Criterion is a hole</p>` : html`<ul aria-label="Requirements">${reqs.map((r) => html`<li><strong>${r.code}</strong> (${r.relation}) ${r.text}</li>`)}</ul>`;
  return html`${graphFrame(d.search, svg)}${list}<p>${open(criterionHref(slug, s, shown), `Open ${shown}`)} · ${open(back.href, back.text)}</p>`;
}
