import { html } from "../html.mjs";
import { deleteQuestion, workCounts } from "../logic/delete.mjs";
import { hrefFor, parseRoute } from "../router.mjs";

/** What every view draws from: where the page is, the snapshot it shows (the epic's, on an epic route), the queue, the clock and the dismissed proposals. */

export const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/** A link to a route, or the plain label when the route is one the router would not open. */
export const link = (route, label, cls = "") => linkTo(hrefFor(route), label, cls);

/** A link to a hash built from data: the plain label when the router would not open it. */
export function linkTo(href, label, cls = "") {
  const attr = cls === "" ? "" : html` class="${cls}"`;
  return parseRoute(href).view === "notfound" ? html`<span${attr}>${label}</span>` : html`<a${attr} href="${href}">${label}</a>`;
}

const COLOR = {
  satisfied: "var(--ok)", done: "var(--ok)", built: "var(--ok)",
  conflict: "var(--danger)", blocked: "var(--danger)",
  hole: "var(--warn)", "not-enough": "var(--warn)", "in-review": "var(--warn)",
  "in-progress": "var(--accent)",
};
const DASH = { hole: "3 3", "no-ticket": "3 3", "no-epic": "3 3", "not-enough": "12 6", "in-progress": "12 6", draft: "2 4" };

/** A thin ring in the state's colour; the state is its accessible name too, so colour is never the only signal. Presentation attributes only, because the page's CSP blocks `style=`. */
export function ring(state, size) {
  return html`<svg role="img" aria-label="${state}" width="${size}" height="${size}" viewBox="0 0 20 20" class="state-ring"><circle cx="10" cy="10" r="8" fill="none" stroke="${COLOR[state] ?? "var(--text-muted)"}" stroke-width="2" stroke-dasharray="${DASH[state] ?? ""}"></circle></svg>`;
}

/** The marker text of an item: its state, where a contradiction with no ruling needs one. */
export function marker(i) {
  if (i.state === "imported-unverified") return "unverified";
  if (i.state === "contradicted") return i.ruling === "" ? "needs ruling" : "contradicted, ruled";
  return i.state;
}

/** A sign-off button: it carries the action and its arguments, and the page posts them to the action route. Weighty (the `primary` class) unless the caller picks a lighter one. */
export function signoff(text, action, o = {}) {
  const cls = o.cls ?? "primary";
  return html`<button type="button" class="${cls}" data-signoff="${action}" data-args="${JSON.stringify(o.args ?? {})}" ${o.confirm === undefined ? "" : html`data-confirm="${o.confirm}"`} ${o.label === undefined ? "" : html`aria-label="${o.label}"`} ${o.describedBy === undefined ? "" : html`aria-describedby="${o.describedBy}"`}>${text}</button>`;
}

/** A Delete button for a ticket, which asks first. An imported point is not a ticket the owner can delete here, so it gets none. */
export function deleteTicketButton(d, id, name) {
  if (d.snapshot.items.some((i) => i.id === id)) return html``;
  const counts = workCounts(d.jobs, { initiative: d.route.slug, epic: d.route.epic, ticket: id });
  return signoff("Delete", "deleteTicket", { args: { ticket: id }, confirm: deleteQuestion("ticket", { name, ...counts }), cls: "danger sm", label: `Delete ${name}` });
}

const BUSY = new Set(["queued", "claimed", "running"]);

/** The newest job of an action for the initiative, the epic and (when given) the Criterion or ticket it was queued for. Jobs arrive oldest first. */
export function jobFor(d, action, o = {}) {
  const slug = d.route.slug;
  const named = (j, key, want) =>
    want === undefined || (typeof j.input === "object" && j.input !== null && (j.input)[key] === want);
  const found = d.jobs.filter((j) => j.action === action && j.initiative === slug && j.epic === o.epic
    && named(j, "criterion", o.criterion) && named(j, "ticket", o.ticket)
    && (o.done !== true || j.status === "done"));
  return found.at(-1);
}

/** A queue button: a ghosted control that queues a job for the session and shows the state of the newest job of that action (`queued`, `running`, `done`). */
export function queueButton(d, action, text, o = {}) {
  const job = jobFor(d, action, o);
  const state = job === undefined ? "" : job.status === "claimed" ? "running" : job.status;
  const busy = job !== undefined && BUSY.has(job.status);
  return html`<span class="queue-control"><button type="button" class="quiet" data-queue="${action}" ${o.epic === undefined ? "" : html`data-epic="${o.epic}"`} data-args="${JSON.stringify(o.args ?? {})}" ${o.disabled === true || busy ? "disabled" : ""}>${text}</button>${state === "" ? "" : html` <span class="job-state" data-status="${job?.status ?? ""}">${state}</span>`}</span>`;
}

/** What a step that only the terminal runs looks like on the page: a hint, never a button. */
export const terminalHint = (text, prompt) => prompt === undefined
  ? html`<span class="terminal-hint muted">${text} Ask Claude in your terminal.</span>`
  : html`<span class="terminal-hint muted">${text} Tell Claude in your terminal: <code class="prompt">${prompt}</code></span>`;

/** The first line of every view: where it stands. */
export const gateLine = (inner, extra = "") => html`<p class="${extra === "" ? "gate-line" : `gate-line ${extra}`}">${inner}</p>`;

/** The proposals of the newest done job: its id, and the rows when the result has the shape of `ok`. */
export function proposalsOf(job, d, ok) {
  if (job === undefined || job.status !== "done" || d.dismissed.has(job.id) || !Array.isArray(job.result)) return null;
  return { job, rows: job.result.filter(ok) };
}
