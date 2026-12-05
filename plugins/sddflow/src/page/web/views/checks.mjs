import { html } from "../html.mjs";
import { labeller, refName } from "../logic/helpers.mjs";
import { signoff } from "./parts.mjs";

const STORED = /^K[1-9][0-9]*$/;

function row(s, c) {
  const open = c.status === "open";
  const stored = STORED.test(c.id);
  const code = labeller(s)(c.id);
  return html`<li data-status="${c.status}" data-fields-scope>
    <strong>${code}</strong> (${c.kind}), ${c.status}: ${c.text}
    ${c.refs.length > 0 ? html`<span class="muted"> Names ${c.refs.map((r) => refName(s, r)).join(", ")}.</span>` : ""}
    ${!open && c.closedReason !== "" ? ` (closed: ${c.closedReason})` : ""}
    ${open && !stored ? html`<span class="muted"> Derived from the files; it clears when the cause is fixed. Edit the file to fix it.</span>` : ""}
    ${open && stored ? html`<span class="close-check"><input data-field="reason" aria-label="Reason for closing ${code}" placeholder="Why it is settled"> ${signoff("Close", "closeCheck", { args: { id: c.id }, cls: "primary sm", label: `Close ${code}` })}</span>` : ""}
  </li>`;
}

/** Check findings. A stored check (K) can be closed with a reason; a derived one (B, V) is shown read-only. Each names the items it refers to by the code the screen shows. */
export function renderChecks(s, checks, label = "Checks") {
  if (checks.length === 0) return html`<p class="muted">No findings.</p>`;
  return html`<ul aria-label="${label}">${checks.map((c) => row(s, c))}</ul>`;
}
