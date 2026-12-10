import { epicReason } from "../../../core/readiness.mjs";
import { html } from "../html.mjs";
import { isEpicId } from "../router.mjs";
import { epicCriterionHref } from "../logic/helpers.mjs";
import { gateLine, link, linkTo, plural, ring } from "./parts.mjs";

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
    const key = `epic:${e.id}`;
    const open = n > 0 && d.expanded?.has(key) === true;
    const codeOf = (id) => s.view.codeOf[id] ?? id;
    return html`<li aria-label="${e.id}" class="epic-row" ${open ? "data-expanded" : ""}>
    <div class="epic-head">${n > 0 ? html`<button type="button" class="quiet sm twisty" data-expand="${key}" aria-expanded="${open ? "true" : "false"}" aria-controls="crit-${e.id}" aria-label="${open ? "Hide" : "Show"} the Criteria of ${e.id}"><span aria-hidden="true">${open ? "▾" : "▸"}</span></button>` : html`<span class="twisty-gap"></span>`}${isEpicId(e.id) ? link({ slug, view: "epic", epic: e.id }, e.id, "mono code") : html`<span class="mono code">${e.id}</span>`} <span class="txt">${e.title}</span> <span class="muted">${plural(n, "Criterion", "Criteria")}</span> <span class="badge" data-tone="${reason === "" ? "ok" : "warn"}">${reason === "" ? "green" : reason}</span>${isEpicId(e.id) ? link({ slug, view: "epic", epic: e.id }, "Open epic board →", "open-board") : ""}</div>
    ${open ? html`<ul class="epic-criteria" id="crit-${e.id}" aria-label="Criteria of ${e.id}">${e.criteria.map((c) => html`<li class="epic-criterion">${ring(c.state, 18)} ${linkTo(epicCriterionHref(slug, c.code), c.code, "mono code")} <span class="txt">${c.text}</span>${c.refines.length > 0 ? html` <span class="muted">refines ${c.refines.map(codeOf).join(", ")}</span>` : ""}</li>`)}</ul>` : ""}
  </li>`;
  })}</ul>`}
</div>`;
}
