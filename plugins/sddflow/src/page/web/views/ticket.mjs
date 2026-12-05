import { html } from "../html.mjs";
import { renderMarkdown } from "../markdown.mjs";
import { checksNaming, codeOf, confirmState, criteriaOf, criterionHref, epicOf, labeller } from "../logic/helpers.mjs";
import { renderChecks } from "./checks.mjs";
import { deleteTicketButton, gateLine, jobFor, link, linkTo, queueButton, ring, signoff } from "./parts.mjs";

const isRows = (v) =>
  Array.isArray(v) && v.every((r) => typeof r === "object" && r !== null && typeof (r).criterion === "string" && typeof (r).code === "string");

const isRecheck = (v) => {
  const r = v;
  return typeof r === "object" && r !== null && !Array.isArray(r) && typeof r.ticket === "string" && typeof r.label === "string" && isRows(r.add) && isRows(r.remove);
};

/** The link changes the newest check of this ticket proposed that are still open: a Link not linked yet, an Unlink still linked, both ends still there. Accept is a sign-off; Close hides the list by its job id. */
function recheck(d, id, epic) {
  const s = d.snapshot;
  const job = jobFor(d, "recheckTicket", { ...(epic !== undefined && { epic }), ticket: id, done: true });
  if (job === undefined || d.dismissed.has(job.id) || !isRecheck(job.result) || job.result.ticket !== id) return html``;
  const result = job.result;
  const linked = new Set(s.model.links.filter((l) => l.ticket === id).map((l) => l.criterion));
  const criteria = new Set(criteriaOf(s).map((i) => i.id));
  const all = [
    ...result.add.map((r) => ({ kind: "link", ...r })),
    ...result.remove.map((r) => ({ kind: "unlink", ...r })),
  ];
  const rows = all.filter((r) => criteria.has(r.criterion) && (r.kind === "link" ? !linked.has(r.criterion) : linked.has(r.criterion)));
  return html`<section aria-label="Link check" class="recheck"><div class="sec-head"><h3>${`Link check for ${result.label}`}</h3><span class="grow"></span><button type="button" class="quiet sm" data-dismiss="${job.id}">Close</button></div>
    ${all.length === 0 ? html`<p class="muted">No link changes proposed.</p>` : rows.length === 0 ? html`<p class="muted">Nothing left to review.</p>` : html`<ul class="recheck-rows">${rows.map((r) => {
      const name = `${r.kind === "link" ? "Link" : "Unlink"} ${r.code}`;
      return html`<li aria-label="${name}"><span class="mono">${name}</span><span class="acts">${signoff("Accept", r.kind === "link" ? "linkTicket" : "unlinkTicket", { args: { ticket: id, criterion: r.criterion }, cls: "primary sm", label: `Accept ${name}` })}</span></li>`;
    })}</ul>`}</section>`;
}

/** The Confirm button of a ticket. While something blocks it the button carries no sign-off at all and is disabled, with the reason beside it. */
function confirmTicketButton(s, id, name) {
  const st = confirmState(s, "ticket", id);
  if (!st.ok) return html`<span class="confirm"><button type="button" class="sm" disabled>${st.label}</button>${st.reason === "" ? "" : html` <span class="reason">${st.reason}</span>`}</span>`;
  return html`<span class="confirm">${signoff(st.label, "confirmTicket", { args: { id }, cls: "primary", label: `${st.label} ${name}` })}</span>`;
}

function missing(d, id) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const epic = epicOf(s);
  return html`${gateLine(html`No ticket ${id} in this ${epic === undefined ? "initiative" : "epic"}.`)}
<p>${link(epic === undefined ? { slug, view: "epics" } : { slug, view: "tickets", epic }, "Back to the Ticket board")}</p>`;
}

/** A ticket's own page: status, the Criteria it serves, its findings, Confirm, and the link check. Its description and Verify are Markdown. */
export function renderTicket(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const id = d.route.ticket ?? "";
  const t = s.tickets.find((x) => x.id === id);
  if (t === undefined) return missing(d, id);
  const epic = epicOf(s);
  const name = labeller(s)(id);
  const status = s.statuses[id] ?? "draft";
  const paused = s.view.paused.includes(id);
  const serves = [...new Set(s.model.links.filter((l) => l.ticket === id).map((l) => l.criterion))];
  const board = epic === undefined ? { slug, view: "epics" } : { slug, view: "tickets", epic };
  const noLinks = status === "draft" && serves.length === 0;
  return html`${gateLine(html`${name} · ${status}${paused ? " · paused" : ""}`)}
<div class="ticket">
  <h2>${ring(status, 28)} ${name} ${t.title}</h2>
  <p><span class="badge">${status}</span> ${paused ? html`<span class="badge" data-tone="warn">paused</span> ` : ""}${confirmTicketButton(s, id, name)}
    ${noLinks ? html`<span class="link-criteria"><span class="badge" data-tone="warn">No Criteria linked</span> ${queueButton(d, "linkCriteria", "Link Criteria", { ...(epic !== undefined && { epic }), args: { ticket: id }, ticket: id })}</span>` : ""}
    ${queueButton(d, "recheckTicket", "Check links", { ...(epic !== undefined && { epic }), args: { ticket: id }, ticket: id })}
    ${deleteTicketButton(d, id, name)}</p>
  ${recheck(d, id, epic)}
  ${paused ? html`<p>A Criterion this ticket serves changed. It takes no verdict until that Criterion is confirmed again.</p>` : ""}
  ${t.description === "" ? "" : html`<div class="ticket-description">${renderMarkdown(t.description)}</div>`}
  ${t.verify === "" ? "" : html`<div class="ticket-verify"><p class="muted">Verify:</p>${renderMarkdown(t.verify)}</div>`}
  <section aria-labelledby="t-serves"><h3 id="t-serves">Criteria served</h3>
    ${serves.length === 0 ? html`<p>This ticket serves no Criterion, so it is a hole. Link it from a Criterion page.</p>` : html`<ul aria-label="Criteria served">${serves.map((c) => html`<li>${linkTo(criterionHref(slug, s, codeOf(s, c)), codeOf(s, c), "mono")}</li>`)}</ul>`}</section>
  <section aria-labelledby="t-checks"><h3 id="t-checks">Findings</h3>${renderChecks(s, checksNaming(s, id), "Findings")}</section>
  <p>${link(board, "Back to the Ticket board")}</p>
</div>`;
}
