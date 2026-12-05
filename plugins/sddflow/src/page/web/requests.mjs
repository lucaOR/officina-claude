/** What a control carries: its `data-*` attributes and the typed values of the inputs next to it. */

const enc = encodeURIComponent;

/** The JSON object in `data-args`, or null when it is present but not an object. */
function argsOf(raw) {
  if (raw === undefined || raw === "") return {};
  try {
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed) : null;
  } catch {
    return null;
  }
}

/**
 * The request a clicked control stands for, or null when it stands for none (or its `data-args` is not a JSON object).
 * `data-signoff="<name>"` posts to the action route, `data-queue="<action>"` queues a job and `data-retry="<id>"` retries one.
 * `data-epic` wins over the page's own epic; the typed `fields` are merged over `data-args`.
 */
export function requestFor(control, slug, epic) {
  const d = control.dataset;
  const args = argsOf(d.args);
  if (args === null) return null;
  const values = { ...args, ...control.fields };
  const scope = d.epic ?? epic;
  if (d.signoff !== undefined) return { url: `/api/initiative/${enc(slug)}/actions/${enc(d.signoff)}${scope === undefined ? "" : `?epic=${enc(scope)}`}`, body: values };
  if (d.queue !== undefined) {
    return {
      url: `/api/initiative/${enc(slug)}/jobs`,
      body: { action: d.queue, ...(scope !== undefined && { epic: scope }), ...(d.focus !== undefined && { focus: d.focus }), ...(Object.keys(values).length > 0 && { input: values }) },
    };
  }
  if (d.retry !== undefined) return { url: `/api/jobs/${enc(d.retry)}/retry`, body: {} };
  return null;
}

/** The part of a form control `collectFields` reads. */

/**
 * The values of the `[data-field]` inputs inside a control's container, keyed by the field name. A checkbox group (several boxes
 * with one name) gives the values of the ticked ones, a number input gives a number, anything else its text. A box whose value
 * holds several words stands for each of them (a spec that replaces another is written with it), so it adds them all.
 */
export function collectFields(container) {
  const out = {};
  for (const el of container.querySelectorAll("[data-field]")) {
    const name = el.dataset.field;
    if (name === undefined || name === "") continue;
    if (el.type === "checkbox") {
      const ticked = Array.isArray(out[name]) ? (out[name]) : [];
      out[name] = el.checked ? [...new Set([...ticked, ...el.value.split(/\s+/).filter((v) => v !== "")])] : ticked; // two ticked specs that replace the same one both name it, and the store refuses a repeated id
    } else if (el.type === "radio") {
      if (el.checked) out[name] = el.value;
    } else if (el.type === "number") {
      out[name] = el.value === "" ? undefined : Number(el.value);
    } else {
      out[name] = el.value;
    }
  }
  return out;
}
