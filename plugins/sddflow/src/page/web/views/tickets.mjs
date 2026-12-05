import { calibration, currentEstimate, elapsedHours, loggedHours, overrun } from "../../../core/estimate.mjs";
import { ticketsCiting } from "../../../core/links.mjs";
import { html } from "../html.mjs";
import { isInitiativeConfirmed, labeller, ticketHref } from "../logic/helpers.mjs";
import { deleteTicketButton, gateLine, link, linkTo, marker, plural, queueButton, ring, signoff } from "./parts.mjs";

/** The three columns of the board, left to right. */
export const COLUMNS = [
  { key: "todo", title: "To do" },
  { key: "progress", title: "In progress" },
  { key: "done", title: "Done" },
];

/** The column a status sits in: in progress, in review and built are in progress, done and dropped are done, the rest to do. */
export const columnOf = (s) =>
  s === "in-progress" || s === "in-review" || s === "built" ? "progress" : s === "done" || s === "dropped" ? "done" : "todo";

const hours = (n) => `${Math.round(n * 100) / 100} h`;
const today = (now) => new Date(now).toISOString().slice(0, 10);

/** The kinds of imported item a ticket cites, as the badges on its card. */
function markersOf(s, id) {
  const cited = ticketsCiting(s.items, s.tickets);
  const byItem = new Map(s.items.map((i) => [i.id, i]));
  const out = new Set();
  for (const [itemId, ts] of cited) if (ts.some((t) => t.id === id)) out.add(marker(byItem.get(itemId)));
  const own = byItem.get(id); // an imported point's ticket has the id of its item
  if (own) out.add(marker(own));
  return [...out];
}

/** The estimate line of a card, the agent's proposal with Accept, and the start, end and work-log controls. The user declares all of it; nothing is measured. */
function time(d, t, name) {
  const { time: data } = d.snapshot;
  const id = t.id;
  const estimate = currentEstimate(data.estimates, id);
  const logged = loggedHours(data.work, id);
  const elapsed = elapsedHours(data.spans, id);
  const proposed = data.estimates.filter((r) => r.ticket === id && r.by === "agent" && !r.accepted)
    .reduce((best, r) => (best === null || r.at >= best.at ? r : best), null);
  const open = data.spans.some((s) => s.ticket === id && s.ended === "");
  return html`<div class="estimate"><p>${estimate === null ? `No estimate, logged ${hours(logged)}` : `Estimated ${hours(estimate)}, logged ${hours(logged)}`}${overrun(estimate, logged) ? html` <strong class="flag" data-tone="warn">Over estimate</strong>` : ""}${elapsed === null ? "" : html` <span class="muted">Elapsed ${hours(elapsed)}</span>`}</p>
    ${proposed === null ? "" : html`<p>Agent proposes ${hours(proposed.hours)} ${signoff("Accept", "acceptEstimate", { args: { ticket: id }, cls: "sm", label: `Accept estimate on ${name}` })}</p>`}</div>
  <div class="time">
    ${open ? html`<button type="button" class="secondary sm" disabled>Start</button> ${signoff("End", "endTask", { args: { ticket: id }, cls: "secondary sm", label: `End ${name}` })}`
      : html`${signoff("Start", "startTask", { args: { ticket: id }, cls: "secondary sm", label: `Start ${name}` })} <button type="button" class="secondary sm" disabled>End</button>`}
    <div class="log-work" data-fields-scope>
      <label>Hours <input type="number" step="0.25" min="0" data-field="hours" aria-label="Hours on ${name}"></label>
      <label>Date <input type="date" data-field="date" value="${today(d.now)}" aria-label="Date of the work on ${name}"></label>
      <label>Note <input data-field="note" maxlength="2000" aria-label="Note on the work on ${name}"></label>
      ${signoff("Log work", "logWork", { args: { ticket: id }, cls: "sm", label: `Log work on ${name}` })}
    </div>
  </div>`;
}

/** What a draft ticket with no Criterion linked offers: queue the linking agent for it. */
function linking(d, id, epic) {
  const s = d.snapshot;
  if ((s.statuses[id] ?? "draft") !== "draft" || s.model.links.some((l) => l.ticket === id)) return html``;
  return html`<p class="link-criteria"><span class="badge" data-tone="warn">No Criteria linked</span> ${queueButton(d, "linkCriteria", "Link Criteria", { ...(epic !== undefined && { epic }), args: { ticket: id }, ticket: id })}</p>`;
}

/** The moves of a card: between to do and in progress, and the user's own Done and Dropped, which ask first. A paused ticket takes no verdict. */
function moves(s, id, name, column, paused) {
  if (column === "done") return html``;
  const ask = (to) => `Mark ${name} ${to}? Only you can do this, and it is recorded as your decision.`;
  return html`<div class="moves">${column === "todo"
    ? signoff("Move to in progress", "mark", { args: { id, status: "in-progress" }, cls: "sm", label: `Move ${name} to in progress` })
    : signoff("Move to to do", "mark", { args: { id, status: "ready-for-dev" }, cls: "secondary sm", label: `Move ${name} to to do` })}
    ${paused ? "" : html`${signoff("Mark done", "mark", { args: { id, status: "done" }, confirm: ask("done"), cls: "secondary sm", label: `Mark ${name} done` })}
    ${signoff("Mark dropped", "mark", { args: { id, status: "dropped" }, confirm: ask("dropped"), cls: "secondary sm", label: `Mark ${name} dropped` })}`}</div>`;
}

function card(d, t, column) {
  const s = d.snapshot;
  const id = t.id;
  const name = labeller(s)(id);
  const status = s.statuses[id] ?? "draft";
  const paused = s.view.paused.includes(id);
  const markers = markersOf(s, id);
  return html`<li aria-label="${name}" class="card">
    <h3>${ring(status, 18)} ${linkTo(ticketHref(d.route.slug, s, id), name, "mono")} ${t.title}</h3>
    <p>Status: ${status}</p>
    ${linking(d, id, d.route.epic)}
    ${paused ? html`<p><span class="badge" data-tone="warn">paused</span> A Criterion this ticket serves changed. It takes no verdict until that Criterion is confirmed again.</p>` : ""}
    ${markers.length === 0 ? "" : html`<p>${markers.map((m) => html`<span class="badge" data-tone="${m === "confirmed" ? "ok" : m === "unverified" ? "" : "warn"}">${m}</span> `)}</p>`}
    ${t.unknown === "" ? "" : html`<p>Unknown: ${t.unknown} ${signoff("Clear unknown", "setUnknown", { args: { id, unknown: "" }, cls: "secondary sm", label: `Clear unknown on ${name}` })}</p>`}
    ${time(d, t, name)}
    ${moves(s, id, name, column, paused)}
    ${deleteTicketButton(d, id, name)}
  </li>`;
}

/** Logged over estimated hours across finished tickets, by type. The ratios come from core. */
function calibrationBlock(s) {
  const types = Object.entries(calibration(s.tickets, s.time.estimates, s.time.work, s.statuses).byType);
  return html`<section aria-label="Calibration" class="calibration"><h2>Calibration</h2>${types.length === 0
    ? html`<p class="muted">No finished ticket has both an estimate and logged hours yet.</p>`
    : html`<p class="muted">Logged hours divided by estimated hours (1 means on estimate, above 1 means over).</p><ul>${types.map(([k, v]) => html`<li>Type ${k}: ${`${Math.round(v * 100) / 100}`} times the estimate</li>`)}</ul>`}</section>`;
}

/**
 * An epic's ticket cards in three columns, with the lock banner and the calibration above. A card moves with a button; Done and
 * Dropped ask first and are the user's alone. New tickets are written in the terminal, so the board only offers a hint for them.
 */
export function renderTickets(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  if (s.level !== "epic") return html`${gateLine("Tickets belong to an epic")}<p>${link({ slug, view: "epics" }, "Open an epic")} to see its tickets.</p>`;
  const epic = d.route.epic;
  const locked = !isInitiativeConfirmed(s);
  const done = s.tickets.filter((t) => columnOf(s.statuses[t.id] ?? "draft") === "done").length;
  const line = s.tickets.length === 0 ? "No tickets yet" : `${done} of ${plural(s.tickets.length, "ticket", "tickets")} done`;
  return html`${gateLine(line, locked ? "gate-note" : "")}
<div class="board">
  ${locked ? html`<p role="status" aria-label="Initiative lock" class="banner" data-tone="warn">The initiative is not confirmed yet, so the board is locked for new tickets and verdicts. Moving a card between to do and in progress still works.</p>` : ""}
  <div class="toolbar">${link(epic === undefined ? { slug, view: "epics" } : { slug, view: "epic", epic }, "Criteria board")}
    ${queueButton(d, "verify", "Run verification", { ...(epic !== undefined && { epic }), disabled: locked })}
    <span class="terminal-hint muted">Ask the agent for the next ticket, in your terminal.</span></div>
  ${calibrationBlock(s)}
  <div class="columns">${COLUMNS.map((c) => html`<section aria-label="${c.title}" class="column"><h2>${c.title}</h2>
    <ul>${s.tickets.filter((t) => columnOf(s.statuses[t.id] ?? "draft") === c.key).map((t) => card(d, t, c.key))}</ul></section>`)}</div>
</div>`;
}
