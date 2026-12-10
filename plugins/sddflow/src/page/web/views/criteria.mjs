import { criterionGate, recheckCandidates, unlinkedCriteria } from "../../../core/model.mjs";
import { html } from "../html.mjs";
import { codeOf, confirmState, criteriaOf, criterionHref, epicCriterionHref, epicOf, removalSummary } from "../logic/helpers.mjs";
import { renderChecks } from "./checks.mjs";
import { gateLine, jobFor, link, linkTo, marker, plural, proposalsOf, queueButton, ring, signoff, terminalHint } from "./parts.mjs";

const GATE_NOTE = {
  "not-ready": "Confirming a Criterion waits until the initiative is ready.",
  changed: "The initiative changed since it was confirmed. Confirm it again before confirming Criteria.",
  "checker-not-run": "The checker has not run on these Criteria. Run checks before confirming.",
};

/** The epic Criteria refining one initiative Criterion, each a link to its page, or "No epic yet". */
export function refinedBy(slug, codes) {
  if (codes.length === 0) return html`<span class="refined-by" data-none>No epic yet</span>`;
  return html`<span class="refined-by">Refined by ${codes.map((c, n) => html`${n > 0 ? ", " : ""}${linkTo(epicCriterionHref(slug, c), c, "mono")}`)}</span>`;
}

/** The initiative Criteria an epic Criterion refines, each a link to its page. */
export function refines(slug, s, id) {
  const codes = s.model.refines.filter((r) => r.criterion === id).map((r) => s.up?.codes[r.initiative] ?? r.initiative);
  return html`<span class="refines">refines ${codes.map((c, n) => html`${n > 0 ? ", " : ""}${link({ slug, view: "criterion", code: c }, c, "mono")}`)}</span>`;
}

const isRecheckProposal = (v) => {
  const p = v;
  return typeof p === "object" && p !== null && ["criterion", "code", "ticket", "label", "title"].every((k) => typeof p[k] === "string");
};

/** The links the newest recheck proposed that are still open: not linked meanwhile, and both ends still there. Accept is a sign-off; the page remembers a dismissed list by its job id. */
function recheckPanel(d, epic) {
  const s = d.snapshot;
  const found = proposalsOf(jobFor(d, "recheckLinks", { epic, done: true }), d, isRecheckProposal);
  if (found === null) return html``;
  const linked = new Set(s.model.links.map((l) => `${l.ticket}:${l.criterion}`));
  const criteria = new Set(criteriaOf(s).map((i) => i.id));
  const tickets = new Set(s.tickets.map((t) => t.id));
  const rows = found.rows.filter((p) => !linked.has(`${p.ticket}:${p.criterion}`) && criteria.has(p.criterion) && tickets.has(p.ticket));
  return html`<section aria-label="Recheck links" class="recheck"><div class="sec-head"><h3>${`Recheck links: ${plural(found.rows.length, "proposal", "proposals")}`}</h3><span class="grow"></span><button type="button" class="quiet sm" data-dismiss="${found.job.id}">Close</button></div>
    ${found.rows.length === 0 ? html`<p class="muted">No ticket serves the unlinked Criteria.</p>` : rows.length === 0 ? html`<p class="muted">Nothing left to review.</p>` : html`<ul class="recheck-rows">${rows.map((p) => {
      const name = `${p.code} ← ${p.label}`;
      return html`<li aria-label="${name}"><span class="mono">${name}</span> <span class="title">${p.title}</span><span class="acts">${signoff("Accept", "linkTicket", { args: { ticket: p.ticket, criterion: p.criterion }, cls: "primary sm", label: `Accept ${name}` })}</span></li>`;
    })}</ul>`}</section>`;
}

/** A Criterion text longer than this may not fit the two lines a row shows, so its row gets a Show more button. */
const LONG_TEXT = 120;

/**
 * One row per Criterion: code, state ring, Confirm, and under the text what the Criterion links to. At the initiative that is the epic
 * Criteria refining it; in an epic it is the initiative Criteria it refines, and the board also carries the epic's queue buttons.
 * Criteria are written in the terminal, so the board has no form to add or edit one.
 */
export function renderCriteria(d) {
  const s = d.snapshot;
  const slug = d.route.slug;
  const { view } = s;
  const criteria = criteriaOf(s);
  const epic = epicOf(s);
  const gate = criterionGate(view.readiness, view.gates.checkerRun);
  const confirmed = criteria.filter((i) => s.model.confirmations.some((c) => c.kind === "criterion" && c.id === i.id)).length;
  const anyUnlinked = unlinkedCriteria(s).length > 0;
  const line = gate !== null
    ? html`<span class="grow">${GATE_NOTE[gate]}</span>${gate === "checker-not-run" ? "" : html` ${link({ slug, view: "initiative" }, "Open the Initiative")}`}`
    : html`${confirmed} of ${plural(criteria.length, "Criterion", "Criteria")} confirmed`;
  return html`${gateLine(line, gate === null ? "" : "gate-note")}
<div class="criteria-board">
  ${epic === undefined ? "" : html`<div class="board-bar">${link({ slug, view: "tickets", epic }, "Ticket board")}${queueButton(d, "runClustering", "Cluster areas", { epic, disabled: criteria.length === 0 })}${queueButton(d, "recheckLinks", anyUnlinked ? `Recheck links (${plural(recheckCandidates(s).length, "ticket", "tickets")})` : "Recheck links", { epic, disabled: !anyUnlinked })}</div>${recheckPanel(d, epic)}`}
  ${criteria.length === 0 ? html`<p>No Criteria yet. Ask Claude in your terminal to add your first one, or to import some.</p>` : html`<ul aria-label="Criteria" class="rows">${criteria.map((i) => {
    const code = codeOf(s, i.id);
    const st = confirmState(s, "criterion", i.id);
    const reason = st.board ? "" : st.reason;
    const long = i.text.length > LONG_TEXT;
    const open = long && d.expanded?.has(i.id) === true;
    return html`<li aria-label="${code}" class="row" data-fields-scope ${open ? "data-expanded" : ""}>
      ${ring(view.states[i.id] ?? "draft", 24)}
      ${linkTo(criterionHref(slug, s, code), code, "mono code")}
      <div class="tx"><span class="txt" id="txt-${i.id}">${i.text}</span><span class="sub">
        ${long ? html`<button type="button" class="quiet sm more" data-expand="${i.id}" aria-expanded="${open ? "true" : "false"}" aria-controls="txt-${i.id}">${open ? "Show less" : "Show more"}</button>` : ""}
        ${epic === undefined ? refinedBy(slug, view.refinedBy[i.id] ?? []) : refines(slug, s, i.id)}
        ${i.kind === "criterion" && marker(i) === "needs ruling" ? html`<span class="badge" data-tone="warn">needs ruling</span>` : ""}
        ${view.stale.includes(i.id) ? html`<span class="badge" data-tone="warn">needs re-confirmation</span>` : ""}
        ${view.flagged.includes(i.id) ? html`<span class="badge" data-tone="warn">initiative changed since</span>` : ""}
        ${reason === "" ? "" : html`<span class="reason">${reason}</span>`}</span></div>
      <div class="acts">${confirmButton(s, i.id, code, st, gate !== null)}${i.kind === "criterion" ? signoff("Remove", "removeCriterion", { args: { id: i.id }, confirm: `Remove ${code}? ${removalSummary(s, i.id)}`.trim(), cls: "danger sm", label: `Remove ${code}` }) : ""}</div>
    </li>`;
  })}</ul>`}
  <section aria-labelledby="cb-checks"><div class="sec-head"><h3 id="cb-checks">Checks</h3></div>
    ${renderChecks(s, s.model.checks.filter((c) => c.status === "open"))}
    <p class="run-row">${epic === undefined ? terminalHint("The checker runs from the terminal.", `Run the sddflow checker on the Criteria of ${slug}.`) : queueButton(d, "runChecks", "Run checks", { epic, disabled: criteria.length === 0 })}
      <span class="muted">${view.gates.checkerRun === false ? "The checker has not run on these Criteria." : "The checker has run on these Criteria."}</span></p>
  </section>
</div>`;
}

/** The Confirm button of a Criterion. While something blocks it the button carries no sign-off at all and is disabled, so no click can reach the action. */
export function confirmButton(s, id, code, st, boardBlocked) {
  if (!st.ok) return html`<span class="confirm"><button type="button" class="sm" disabled ${boardBlocked && st.board ? html`aria-describedby="criteria-gate"` : ""}>${st.label}</button></span>`;
  return html`<span class="confirm">${signoff(st.label, "confirmCriterion", { args: { id }, cls: "primary sm", label: `${st.label} ${code}` })}</span>`;
}
