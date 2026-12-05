import { escapeHtml, html, raw } from "../html.mjs";

/** The question a control asks before it acts (`data-confirm`), or null when it acts at once or was already confirmed. */
export function confirmQuestion(dataset) {
  return dataset.confirm !== undefined && dataset.confirm !== "" && dataset.confirmed === undefined ? dataset.confirm : null;
}

const KEPT = ["signoff", "queue", "retry", "args", "epic", "focus"];
const attr = (name, value) => ` data-${name}="${escapeHtml(value)}"`;

/**
 * The inline prompt that replaces a control with `data-confirm`: the question, a "Yes, ..." button that carries the control's
 * request attributes and is marked confirmed, and a Cancel. The page never uses `window.confirm`.
 */
export function confirmPrompt(dataset, buttonText) {
  const kept = KEPT.flatMap((k) => (dataset[k] === undefined ? [] : [attr(k, dataset[k])])).join("");
  const label = `Yes, ${buttonText.charAt(0).toLowerCase()}${buttonText.slice(1)}`;
  return html`<span class="confirm-prompt" role="group" aria-label="Confirm"><span>${dataset.confirm ?? ""}</span> ${raw(`<button type="button" class="danger" data-confirmed="1"${kept}>`)}${label}</button> <button type="button" class="quiet" data-cancel-confirm>Cancel</button></span>`;
}
