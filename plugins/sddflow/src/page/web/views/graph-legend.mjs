import { html } from "../html.mjs";

/** The ring colours of the graphs, as the design tokens. */
export const RING = { ok: "var(--ok)", bad: "var(--danger)", none: "var(--faint)", hole: "var(--warn)", prog: "var(--info)" };

const ROWS = [
  { colour: RING.ok, text: "green: covered or done" },
  { colour: RING.bad, text: "red: conflict or blocked" },
  { colour: RING.none, text: "grey: missing or to do" },
  { colour: RING.hole, dash: "3 3", text: "amber dashed: hole" },
  { colour: RING.none, dash: "3 3", text: "grey dashed: none below yet" },
  { colour: RING.prog, text: "blue arc: in progress (Criteria)" },
];

/** The colour and size key, drawn in screen space at the bottom left, so it does not pan or zoom. */
export function renderLegend(sizes = "large = initiative · middle = Criterion · small = epic Criterion") {
  return html`<g class="graph-legend" font-size="11" fill="var(--text-muted)" pointer-events="none" aria-label="Legend">
    <text x="16" y="440" fill="var(--text)" font-weight="600">Node size</text>
    <text x="16" y="456">${sizes}</text>
    <text x="16" y="480" fill="var(--text)" font-weight="600">Ring colour</text>
    ${ROWS.map((r, i) => html`<line x1="16" y1="${494 + i * 14}" x2="30" y2="${494 + i * 14}" stroke="${r.colour}" stroke-width="2"${r.dash === undefined ? "" : html` stroke-dasharray="${r.dash}"`}></line><text x="38" y="${498 + i * 14}">${r.text}</text>`)}
    <line x1="190" y1="494" x2="210" y2="494" stroke="var(--border-strong)" stroke-dasharray="4 5"></line>
    <text x="218" y="498">grey dashed line: click it to focus</text>
  </g>`;
}
