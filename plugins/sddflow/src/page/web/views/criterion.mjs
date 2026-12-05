import { html } from "../html.mjs";
import { checksNaming, codeOf, confirmState, criterionByCode, epicOf, labeller, removalSummary, ticketHref } from "../logic/helpers.mjs";
import { renderChecks } from "./checks.mjs";
import { confirmButton, refinedBy, refines } from "./criteria.mjs";
import { gateLine, jobFor, link, linkTo, marker, proposalsOf, queueButton, ring, signoff } from "./parts.mjs";

const isSplit = (v) => {
  const p = v;
  return typeof p === "object" && p !== null && typeof p.text === "string" && (p.epic === null || typeof p.epic === "string") && (p.newEpic === null || typeof p.newEpic === "string");
};

const targetOf = (p) => (p.epic !== null ? p.epic : `new epic ${p.newEpic ?? ""}`);

/** The proposals of the newest done `proposeSplit` job for this Criterion, minus those an epic Criterion already carries. Accept is a sign-off; Dismiss hides the list by its job id. */
function split(d, id) {
  const s = d.snapshot;
  const found = proposalsOf(jobFor(d, "proposeSplit", { criterion: id, done: true }), d, isSplit);
  const taken = new Set(s.epics.flatMap((e) => e.criteria.map((c) => `${e.id}\u0000${c.text}`)));
  // A new-epic proposal has no epic code yet; once accepted it is an epic of that title holding this text and refining this Criterion.
  const made = (p) => s.epics.some((e) => e.title === p.newEpic && e.criteria.some((c) => c.text === p.text && c.refines.includes(id)));
  const rows = found === null ? [] : found.rows.filter((p) => (p.epic === null ? !made(p) : !taken.has(`${p.epic}\u0000${p.text}`)));
  return html`<section aria-labelledby="c-split"><h3 id="c-split">Split into epics</h3>
    <p>${queueButton(d, "proposeSplit", "Propose epic Criteria", { args: { criterion: id }, criterion: id })}</p>
    ${found === null ? "" : rows.length === 0 ? html`<p class="muted">No proposals left.</p>` : html`<ul aria-label="Proposed epic Criteria">${rows.map((p) => html`<li><span>${p.text}</span> <span class="badge">${targetOf(p)}</span>
      ${signoff("Accept", "acceptSplit", { args: { criterion: id, text: p.text, ...(p.epic !== null ? { epic: p.epic } : { newEpic: p.newEpic }) }, cls: "primary sm" })}</li>`)}</ul>
      <p><button type="button" class="quiet sm" data-dismiss="${found.job.id}">Dismiss</button></p>`}
  </section>`;
}

function verification(item, code) {
  const m = item.kind === "criterion" ? marker(item) : item.state === "imported-unverified" ? "unverified" : item.state;
  const rulable = item.kind === "criterion" && (item.state === "contradicted" || item.state === "unknowable");
  return html`<section aria-labelledby="c-verify"><h3 id="c-verify">Verification</h3>
    <p><span class="badge" data-tone="${m === "confirmed" ? "ok" : m === "unverified" ? "" : "warn"}">${m}</span>${item.evidence === "" ? "" : html` <span class="mono">${item.evidence}</span>`}</p>
    ${item.ruling === "" ? "" : html`<p>Ruling: ${item.ruling}</p>`}
    ${rulable ? html`<div class="ruling"><span data-fields-scope><label>Ruling for ${code} <input data-field="ruling" aria-label="Ruling for ${code}" maxlength="500"></label>
      ${signoff("Rule", "rule", { args: { id: item.id }, label: `Rule ${code}` })}</span> ${signoff("Defer", "defer", { args: { id: item.id }, cls: "quiet", label: `Defer ${code}` })}</div>` : ""}
  </section>`;
}

function tickets(d, id) {
  const s = d.snapshot;
  const name = labeller(s);
  const linked = s.model.links.filter((l) => l.criterion === id).map((l) => l.ticket);
  const free = s.tickets.filter((t) => !linked.includes(t.id));
  return html`<section aria-labelledby="c-tickets"><h3 id="c-tickets">Tickets</h3>
    ${linked.length === 0 ? html`<p>No ticket serves this Criterion.</p>` : html`<ul aria-label="Tickets serving this Criterion">${linked.map((t) => html`<li>${linkTo(ticketHref(d.route.slug, s, t), name(t))} ${s.tickets.find((x) => x.id === t)?.title ?? ""}
      ${signoff("Unlink", "unlinkTicket", { args: { ticket: t, criterion: id }, cls: "quiet sm", label: `Unlink ${name(t)}` })}</li>`)}</ul>`}
    ${free.length === 0 ? "" : html`<p data-fields-scope><select data-field="ticket" aria-label="Ticket to link"><option value="">Pick a ticket</option>${free.map((t) => html`<option value="${t.id}">${name(t.id)} ${t.title}</option>`)}</select>
      ${signoff("Link", "linkTicket", { args: { criterion: id } })}</p>`}
  </section>`;
}

function missing(d, code) {
  const s = d.snapshot;
  const slug = d.route.slug;
  return html`${gateLine(html`No Criterion ${code} in this ${epicOf(s) === undefined ? "initiative" : "epic"}.`)}
<p>${link(d.route.epic === undefined ? { slug, view: "criteria" } : { slug, view: "epic", epic: d.route.epic }, "Back to the Criteria board")}</p>`;
}

/**
 * A Criterion's own page. At the initiative: text, state, the epic Criteria refining it, the split proposals, findings and Confirm.
 * In an epic: the same with the initiative Criteria it refines in place of the split panel, and its verification, requirements,
 * tickets and area, which only an epic has.
 */
export function renderCriterion(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const wanted = d.route.code ?? "";
  const item = criterionByCode(s, wanted) ?? (d.route.epic === undefined ? undefined : criterionByCode(s, `${d.route.epic}.${wanted}`));
  if (item === undefined) return missing(d, wanted);
  const id = item.id;
  const code = codeOf(s, id);
  const epic = epicOf(s);
  const state = s.view.states[id] ?? "draft";
  const st = confirmState(s, "criterion", id);
  const reqs = s.model.reqs.filter((r) => r.criterion === id);
  const board = epic === undefined ? { slug, view: "criteria" } : { slug, view: "epic", epic };
  const area = s.model.areas.find((a) => a.criteria.includes(id));
  return html`${gateLine(html`${code} · ${state}${s.view.stale.includes(id) ? " · needs re-confirmation" : ""}${s.view.flagged.includes(id) ? " · initiative changed since" : ""}`)}
<div class="criterion">
  <h2>${ring(state, 28)} ${code}</h2>
  <p>${item.text}</p>
  <p><span class="badge">${state}</span>
    ${s.view.stale.includes(id) ? html`<span class="badge" data-tone="warn">needs re-confirmation</span>` : ""}
    ${s.view.flagged.includes(id) ? html`<span class="badge" data-tone="warn">initiative changed since</span>` : ""}
    ${confirmButton(s, id, code, st, false)}
    ${item.kind === "criterion" ? signoff("Remove", "removeCriterion", { args: { id }, confirm: `Remove ${code}? ${removalSummary(s, id)}`.trim(), cls: "danger", label: `Remove ${code}` }) : ""}</p>
  ${st.ok || st.reason === "" ? "" : html`<p class="blocked">${st.reason}</p>`}
  ${epic === undefined ? html`<p>${refinedBy(slug, s.view.refinedBy[id] ?? [])}</p>${split(d, id)}` : html`<p>${refines(slug, s, id)}</p>${verification(item, code)}`}
  ${epic === undefined ? "" : html`<section aria-labelledby="c-reqs"><h3 id="c-reqs">Requirements</h3>
    <p>${link({ slug, view: "requirements", epic }, "Requirements graph")}</p>
    ${reqs.length === 0 ? html`<p>No requirement yet: this Criterion is a hole.</p>` : html`<ul aria-label="Requirements">${reqs.map((r) => html`<li><strong>${labeller(s)(r.id)}</strong> (${r.relation}) ${r.text}</li>`)}</ul>`}</section>
    ${tickets(d, id)}
    <section aria-labelledby="c-area"><h3 id="c-area">Area</h3><p>${area === undefined ? "No area." : area.name}</p></section>`}
  <section aria-labelledby="c-checks"><h3 id="c-checks">Findings</h3>${renderChecks(s, checksNaming(s, id), "Findings")}</section>
  <p>${link(board, "Back to the Criteria board")}</p>
</div>`;
}

