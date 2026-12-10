import { html } from "./html.mjs";

/** How many of the newest jobs the sidebar lists. */
export const SHOWN_JOBS = 8;

/** What the owner pastes into a Claude session so it starts the watcher and serves the queued jobs. */
export const WATCH_PROMPT = "Run the queued sddflow jobs from the page.";

const target =(j) => [j.initiative, j.epic, j.focus].filter((p) => p !== undefined && p !== "").join(" · ");

/** The same request: the action, initiative, epic, focus and input a retry copies. */
const sameRequest = (a, b) =>
  a.action === b.action && a.initiative === b.initiative && a.epic === b.epic && a.focus === b.focus && JSON.stringify(a.input) === JSON.stringify(b.input);

/** `later` are the jobs queued after this one. A failed or expired job that a newer copy already answers is marked retried, so Retry is not clicked twice. */
function row(j, later) {
  const ended = j.status === "failed" || j.status === "expired";
  const retried = ended && later.some((l) => sameRequest(j, l));
  const retryable = ended && !retried;
  return html`<li class="job" data-status="${j.status}">
    <span class="job-action">${j.action}</span>
    <span class="job-target">${target(j)}</span>
    <span class="job-status">${j.status}</span>
    ${ended && j.note ? html`<span class="job-note">${j.note}</span>` : ""}
    ${retried ? html`<span class="job-retried">retried</span>` : ""}
    ${retryable ? html`<button type="button" class="quiet" data-retry="${j.id}">Retry</button>` : ""}
  </li>`;
}

/**
 * The jobs the page queued and how each stands. A failed or expired job shows why and a Retry button until a newer copy of it exists; nothing else offers one,
 * because nothing retries by itself. While no Claude session watches the queue, a queued job says it is waiting for one.
 */
export function renderQueue(jobs, watching) {
  const waiting = !watching && jobs.some((j) => j.status === "queued");
  const first = Math.max(0, jobs.length - SHOWN_JOBS);
  const shown = jobs.slice(first).map((j, i) => row(j, jobs.slice(first + i + 1))).reverse();
  return html`<section class="queue-panel" aria-label="Queue">
    <h2 class="side-heading">Queue</h2>
    ${waiting ? html`<p class="queue-waiting terminal-hint">Waiting for a Claude session. Tell Claude in your terminal: <code class="prompt">${WATCH_PROMPT}</code></p>` : ""}
    ${shown.length === 0 ? html`<p class="queue-empty">Nothing queued.</p>` : html`<ul class="job-list">${shown}</ul>`}
  </section>`;
}
