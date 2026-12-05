import { epicReason } from "../../../core/readiness.mjs";
import { html } from "../html.mjs";
import { isEpicId } from "../router.mjs";
import { gateLine, link, plural } from "./parts.mjs";

/**
 * The epics of the initiative: code, title, Criteria count and what each still needs. The list is read-only: an epic is made by
 * splitting a Criterion from its page, or by the terminal.
 */
export function renderEpics(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const epics = s.epics;
  const waiting = epics.filter((e) => epicReason(e) !== "").length;
  const line = epics.length === 0 ? "No epics yet" : waiting === 0 ? `${plural(epics.length, "epic", "epics")}, all green` : `${plural(epics.length, "epic", "epics")}, ${waiting} not green`;
  return html`${gateLine(line)}
<div class="epic-list">
  ${epics.length === 0 ? html`<p>No epics yet. Split a Criterion from its page, or ask Claude in your terminal to add one.</p>` : html`<ul aria-label="Epics" class="epics">${epics.map((e) => {
    const reason = epicReason(e);
    const n = e.criteria.length;
    return html`<li aria-label="${e.id}" class="epic-row">${isEpicId(e.id) ? link({ slug, view: "epic", epic: e.id }, e.id, "mono code") : html`<span class="mono code">${e.id}</span>`} <span class="txt">${e.title}</span> <span class="muted">${plural(n, "Criterion", "Criteria")}</span> <span class="badge" data-tone="${reason === "" ? "ok" : "warn"}">${reason === "" ? "green" : reason}</span></li>`;
  })}</ul>`}
</div>`;
}
