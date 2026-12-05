import { levels } from "../../../core/readiness.mjs";
import { projectDashboard } from "../../../core/dashboard.mjs";
import { html } from "../html.mjs";
import { attentionHref } from "../logic/helpers.mjs";
import { nextStep } from "../logic/readiness-gates.mjs";
import { parseRoute } from "../router.mjs";
import { link, plural, queueButton, signoff, gateLine } from "./parts.mjs";

const KIND = { contradicted: "Contradicted", blocked: "Blocked", paused: "Paused", affected: "Affected by change", changed: "Changed since you looked" };
const SEGMENTS = [["confirmed", "Confirmed", "var(--ok)"], ["contradicted", "Contradicted", "var(--danger)"], ["unknowable", "Unknowable", "var(--warn)"], ["unverified", "Unverified", "var(--text-muted)"]];
const hours = (n) => `${Math.round(n * 10) / 10} h`;

/** The bar is an SVG, because the page's CSP blocks the `style=` a flex-grow segment would need. */
function progress(p) {
  const checked = p.total - p.unverified;
  let x = 0;
  const rects = SEGMENTS.filter(([k]) => p[k] > 0).map(([k, , fill]) => {
    const width = (p[k] / p.total) * 100;
    const r = html`<rect data-seg="${k}" x="${x}" y="0" width="${width}" height="1" fill="${fill}"></rect>`;
    x += width;
    return r;
  });
  return html`<div>
    <p>${`${checked} of ${p.total} items checked against code`}</p>
    <svg class="progress-bar" aria-hidden="true" viewBox="0 0 100 1" preserveAspectRatio="none" width="100%" height="12">${rects}</svg>
    <ul aria-label="Progress by state" class="progress-legend">${SEGMENTS.map(([k, label, fill]) => html`<li><svg class="swatch" aria-hidden="true" width="10" height="10"><rect width="10" height="10" fill="${fill}"></rect></svg> ${label}: ${p[k]}</li>`)}</ul>
  </div>`;
}

function next(d, n) {
  if (n === null) return html`<p>Nothing to do next.</p>`;
  const slug = d.route.slug;
  if (n.action === "verify-batch" && n.epic !== undefined) return queueButton(d, "verify", n.label, { epic: n.epic });
  const target = n.target === "initiative" ? link({ slug, view: "initiative" }, n.label, "button primary")
    : n.target === "criteria" ? link({ slug, view: "criteria" }, n.label, "button primary")
    : n.epic !== undefined ? link({ slug, view: n.target === "tickets" ? "tickets" : "epic", epic: n.epic }, n.label, "button primary")
    : link({ slug, view: "epics" }, n.label, "button primary");
  return html`<div>${target}</div>`;
}

/** The five dashboard sections, from the snapshot alone: where the initiative stands first, then what is next, progress, time and what needs attention. */
export function renderDashboard(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const dash = projectDashboard(s, new Date(d.now).toISOString());
  const step = nextStep(s.view.readiness, levels(s));
  const { time, attention, initiative } = dash;
  return html`${gateLine(html`${step.lead}<b>${step.bold}</b>`)}
<div class="dashboard">
  <section aria-labelledby="d-intent"><h2 id="d-intent">Initiative</h2>
    <p>${initiative.openFindings === 0 ? "No open findings." : `${plural(initiative.openFindings, "open finding", "open findings")}.`}</p></section>
  <section aria-labelledby="d-next"><h2 id="d-next">Next</h2>${next(d, dash.next)}</section>
  <section aria-labelledby="d-progress"><h2 id="d-progress">Progress</h2>${progress(dash.progress)}</section>
  <section aria-labelledby="d-time"><h2 id="d-time">Time</h2>
    <p>Estimated ${hours(time.estimated)}, logged ${hours(time.logged)}.</p>
    <p>${time.calibration === null ? "No finished tickets with an estimate yet." : `Finished tickets ran ${Math.round(time.calibration * 100) / 100} times their estimate.`}</p></section>
  <section aria-labelledby="d-attention"><h2 id="d-attention">Attention</h2>
    <p>${signoff("Mark all as seen", "markSeen")}</p>
    ${attention.length === 0 ? html`<p>Nothing needs attention.</p>` : html`<ul aria-label="Needs attention" class="attention">${attention.map((a) => {
      const href = attentionHref(slug, a);
      const body = html`<strong>${KIND[a.kind]}</strong> ${a.label ?? a.id}: ${a.text}`;
      return parseRoute(href).view === "notfound" ? html`<li><span>${body}</span></li>` : html`<li><a href="${href}">${body}</a></li>`;
    })}</ul>`}</section>
</div>`;
}
