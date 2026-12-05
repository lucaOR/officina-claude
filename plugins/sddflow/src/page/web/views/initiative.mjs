import { levels } from "../../../core/readiness.mjs";
import { html } from "../html.mjs";
import { confirmLabel, criteriaOf, refLabel } from "../logic/helpers.mjs";
import { gateStatuses, nextStep } from "../logic/readiness-gates.mjs";
import { renderMarkdown, safeHref } from "../markdown.mjs";
import { deleteQuestion, workCounts } from "../logic/delete.mjs";
import { gateLine, link, plural, signoff, terminalHint } from "./parts.mjs";

const STATE = {
  "not-reviewed": "Not reviewed", "open-findings": "Open findings", "nothing-open": "Nothing open", ready: "Ready", changed: "Changed since ready",
};
const STATUS_TEXT = { done: "Done.", now: "Next step.", later: "Not yet.", kept: "Kept open: you confirmed without it.", todo: "Open." };

const current = (status) => (status === "now" ? html`aria-current="step"` : "");

const kindLabel = (kind) => {
  const t = kind.replace(/-/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

function findingRow(f, brief) {
  return html`<li class="finding" data-fields-scope>
    <div class="fh"><span class="kind" data-kind="${f.kind}">${kindLabel(f.kind)}</span>
      <span class="fid">${f.id}${f.refs.length > 0 ? html` <span class="muted">Names ${f.refs.map((r) => refLabel(r, brief)).join(", ")}.</span>` : ""}</span></div>
    <p>${f.text}</p>
    <div class="close-row"><input data-field="reason" aria-label="Reason for closing ${f.id}" placeholder="Why it is settled"> ${signoff("Close", "closeFinding", { args: { id: f.id }, cls: "primary sm", label: `Close ${f.id}` })}</div>
  </li>`;
}

/** What confirming now waives, as the question the confirm asks. */
function waived(s) {
  const r = s.view.readiness;
  const ids = s.findings.filter((f) => f.status === "open").map((f) => f.id);
  const parts = [
    ...(ids.length > 0 ? [`You are confirming with ${ids.length > 1 ? `${ids.slice(0, -1).join(", ")} and ${ids.at(-1)}` : ids[0]} open.`] : []),
    ...(r.reviewed === "never" ? ["No review has read this Brief."] : r.reviewed === "older" ? ["The last review read an older text."] : []),
  ];
  return [...parts, "Confirming marks the initiative ready at the text you see now. Criteria can then be confirmed against it, and any later edit to the description or references flags them."].join(" ");
}

function readiness(s) {
  const r = s.view.readiness;
  const open = s.findings.filter((f) => f.status === "open");
  const g = gateStatuses(r);
  const reviewWhy = r.reviewed === "never" ? (g.review === "kept" ? "You confirmed without a review." : "The agent reads the description, references and notes, and files a finding for each gap it sees.")
    : r.reviewed === "older" ? "The last review read the Brief before your latest edit. Run it on the new text." : "";
  const findingsState = open.length > 0 ? `${open.length} open` : r.reviewed === "never" ? "" : r.reviewed === "current" ? "None open" : "None open from the last review";
  const findingsWhy = open.length > 0 ? (r.ready ? "You confirmed with them open." : "Close each one with a reason, or fix the Brief and run the review again.")
    : r.reviewed === "never" ? "Findings show up here after a review." : r.reviewed === "older" ? "A new review may file some." : "";
  const confirmWhy = r.ready ? "Editing the description or references marks it changed; notes don't."
    : r.changed ? "Confirmed before the latest edit. Confirm again to make it ready."
    : "Marks the initiative ready, so Criteria can be confirmed against it. Only you can do this.";
  return html`<section id="readiness" aria-label="Readiness" class="block">
  <div class="block-head"><h3 class="chrome">Readiness</h3></div>
  <ol class="gates">
    <li class="gate" data-status="${g.review}" ${current(g.review)}><span class="dot" aria-hidden="true"></span><span class="name">Review</span><span class="sr-only">${STATUS_TEXT[g.review]}</span>
      <span class="state">${r.reviewed === "never" ? "Not run" : r.reviewed === "older" ? "Read an older text" : "Clarify intent read the current Brief"}</span>
      ${reviewWhy === "" ? "" : html`<span class="why">${reviewWhy}</span>`}
      <span class="act">${terminalHint(r.reviewed === "never" ? "Run review." : "Run review again.")}</span></li>
    <li class="gate" data-status="${g.findings}" ${current(g.findings)}><span class="dot" aria-hidden="true"></span><span class="name">Findings</span><span class="sr-only">${STATUS_TEXT[g.findings]}</span>
      ${findingsState === "" ? "" : html`<span class="state">${findingsState}</span>`}
      ${findingsWhy === "" ? "" : html`<span class="why">${findingsWhy}</span>`}
      ${open.length > 0 ? html`<ul class="findings" aria-label="Open findings">${open.map((f) => findingRow(f, s.brief))}</ul>` : ""}</li>
    <li class="gate" data-status="${g.confirm}" ${current(g.confirm)}><span class="dot" aria-hidden="true"></span><span class="name">Confirm</span><span class="sr-only">${STATUS_TEXT[g.confirm]}</span>
      <span class="state">${r.ready ? "Confirmed by you" : r.changed ? "Confirmed an older text" : "Not confirmed"}</span>
      <span class="why">${confirmWhy}</span>
      ${r.ready ? "" : html`<span class="act">${signoff(confirmLabel(r), "confirmInitiative", { args: { digest: r.digest, openFindings: r.openFindings }, confirm: waived(s), })}</span>`}</li>
  </ol></section>`;
}

function downstream(d) {
  const s = d.snapshot;
  const r = s.view.readiness;
  const criteria = criteriaOf(s);
  const confirmed = s.model.confirmations.filter((c) => c.kind === "criterion" && criteria.some((i) => i.id === c.id)).length;
  const sentence = r.changed ? "Criteria confirmed against the old text are flagged; nothing is blocked." : r.ready ? "Criteria can be confirmed against this text." : "Criteria stay drafts until the initiative is ready.";
  const slug = d.route.slug;
  const green = s.view.gates.criteriaGreen;
  return html`<section aria-labelledby="i-downstream" class="${r.changed ? "down flag-on" : "down"}"><h3 id="i-downstream" class="chrome">Downstream</h3>
    <div class="sum"><ul class="inline"><li>${plural(criteria.length, "Criterion", "Criteria")}</li><li>${confirmed} confirmed</li><li>${s.view.flagged.length} flagged</li><li>${plural(s.epics.length, "epic", "epics")}</li></ul><p class="muted">${sentence}</p></div>
    ${link({ slug, view: green ? "epics" : "criteria" }, `Open the ${green ? "epic list" : "Criteria board"}`, "open")}</section>`;
}

function briefBlock(b, changed) {
  const flag = changed ? html` <span class="badge" data-tone="warn">Changed since ready</span>` : "";
  const empty = b.description.trim() === "" && b.references.length === 0 && b.notes.length === 0;
  return html`<section aria-labelledby="i-brief" class="brief"><div class="sec-head"><h3 id="i-brief">Brief</h3></div>
    <p class="muted">Written in your terminal; the page only shows it. Editing the description or the references marks the initiative changed; notes never do.</p>
    ${empty ? html`<p class="muted">The Brief is empty. Ask Claude in your terminal to describe what this initiative is for.</p>` : ""}
    <section class="sec"><div class="sec-head"><h4>Description${flag}</h4></div>${b.description.trim() === "" ? "" : html`<div class="brief-description md md-prose">${renderMarkdown(b.description)}</div>`}</section>
    <section class="sec"><div class="sec-head"><h4>References${flag}</h4></div>
      ${b.references.length === 0 ? "" : html`<ul aria-label="References" class="refs">${b.references.map((r) => {
        const href = safeHref(r.target);
        return html`<li class="ref-row"><span class="rk mono">${href === null ? "Path" : "Link"}</span><span class="rd">${href === null ? html`<strong>${r.label}</strong>` : html`<a href="${href}" target="_blank" rel="noopener noreferrer">${r.label}</a>`} <code>${r.target}</code></span></li>`;
      })}</ul>`}</section>
    <section class="sec"><div class="sec-head"><h4>Notes</h4></div>
      ${b.notes.length === 0 ? "" : html`<ul aria-label="Notes" class="notes">${[...b.notes].reverse().map((n) => html`<li class="note-item"><time datetime="${n.at}" class="mono">${n.at.slice(0, 10)}</time> <div class="nt md md-prose">${renderMarkdown(n.text)}</div></li>`)}</ul>`}</section>
  </section>`;
}

/** The initiative page: where it stands, its readiness gates, what that means downstream, and the Brief it rests on, read only. */
export function renderInitiative(d) {
  const s = d.snapshot;
  const r = s.view.readiness;
  const step = nextStep(r, levels(s));
  const count = criteriaOf(s).length;
  return html`${gateLine(html`${step.lead}<b>${step.bold}</b>`, "next")}
<div class="initiative">
  <h2>${s.title}</h2>
  <p class="head-acts">${signoff("Delete initiative", "deleteInitiative", { cls: "danger sm", label: `Delete initiative ${s.title}`, confirm: deleteQuestion("initiative", { name: s.title, epics: s.epics.length, tickets: s.tickets.length + s.epics.reduce((n, e) => n + e.tickets.length, 0), ...workCounts(d.jobs, { initiative: d.route.slug }) }) })}</p>
  <p class="meta">${STATE[r.state]} · ${plural(count, "Criterion", "Criteria")}${s.briefEditedAt ? ` · Last edit ${s.briefEditedAt.slice(0, 10)}` : ""}</p>
  ${readiness(s)}${downstream(d)}${briefBlock(s.brief, r.changed)}
</div>`;
}
