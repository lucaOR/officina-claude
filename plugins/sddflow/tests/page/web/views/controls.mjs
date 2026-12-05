import { expect } from "../../../helpers/expect.mjs";
import { confirmPrompt, confirmQuestion } from "../../../../src/page/web/logic/confirm.mjs";
import { PAGE_INPUT_CHECKS } from "../../../../src/actions/signoff.mjs";
import { collectFields, requestFor } from "../../../../src/page/web/requests.mjs";

const VOID = new Set(["input", "br", "img", "hr", "meta", "link"]);
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Reads markup into a tree, enough to find a control's scope the way main.ts does. */
function parse(markup) {
  const root = { tag: "#root", attrs: {}, children: [], parent: null };
  let cur = root;
  for (const m of markup.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"]|"[^"]*")*)>/g)) {
    const [, close, tag = "", rest = ""] = m;
    if (close === "/") {
      while (cur !== root && cur.tag !== tag.toLowerCase()) cur = cur.parent;
      if (cur !== root) cur = cur.parent;
      continue;
    }
    const attrs = {};
    for (const a of rest.matchAll(/([a-zA-Z][\w:-]*)(?:="([^"]*)")?/g)) attrs[a[1]] = decode(a[2] ?? "");
    const node = { tag: tag.toLowerCase(), attrs, children: [], parent: cur };
    cur.children.push(node);
    if (!VOID.has(node.tag) && !rest.endsWith("/")) cur = node;
  }
  return root;
}

const walk = (n, out = []) => {
  out.push(n);
  for (const c of n.children) walk(c, out);
  return out;
};

const camel = (name) => name.replace(/^data-/, "").replace(/-([a-z])/g, (_m, c) => c.toUpperCase());

/** What the owner would have entered: a text field holds some text, a number or date a valid one, every box is ticked, a select has its first real option chosen. */
function fieldOf(n) {
  const field = n.attrs["data-field"];
  if (n.tag === "select") {
    const option = walk(n).find((o) => o.tag === "option" && (o.attrs.value ?? "") !== "");
    return { dataset: { field }, value: option?.attrs.value ?? "" };
  }
  const type = n.attrs.type;
  if (type === "checkbox") return { dataset: { field }, type, value: n.attrs.value ?? "", checked: true };
  const typed = type === "number" ? "1.5" : type === "date" ? "2026-12-04" : "because it is settled";
  return { dataset: { field }, type, value: n.attrs.value ?? typed };
}

const isControl = (n) => n.tag === "button" && (n.attrs["data-signoff"] !== undefined || n.attrs["data-queue"] !== undefined);
const datasetOf = (n) => Object.fromEntries(Object.entries(n.attrs).filter(([k]) => k.startsWith("data-")).map(([k, v]) => [camel(k), v]));

/** The request main.ts would send for a click on one control: its fields come from its closest `data-fields-scope` only. */
function build(control, slug, epic) {
  let scope = control;
  while (scope !== null && scope.attrs["data-fields-scope"] === undefined) scope = scope.parent;
  const els = scope === null ? [] : walk(scope).filter((n) => n.attrs["data-field"] !== undefined).map(fieldOf);
  const dataset = datasetOf(control);
  const request = requestFor({ dataset, fields: collectFields({ querySelectorAll: () => els }) }, slug, epic);
  expect(request, `no request for ${JSON.stringify(dataset)}`).not.toBeNull();
  return { control, action: (control.attrs["data-signoff"] ?? control.attrs["data-queue"]), request: request, fields: els.map((e) => e.dataset.field) };
}

/** Every sign-off and queue control in the markup, with the request main.ts would send for a click on it. */
export function builtRequests(markup, slug, epic) {
  return walk(parse(markup)).filter(isControl).map((control) => build(control, slug, epic));
}

/**
 * For every control that asks first (`data-confirm`), the request of the prompt's own "Yes" button. The prompt is put next to the
 * control, as main.ts does, so it sits in the same field scope.
 */
export function confirmedRequests(markup, slug, epic) {
  const root = parse(markup);
  const asking = walk(root).filter((n) => isControl(n) && confirmQuestion(datasetOf(n)) !== null);
  return asking.map((control) => {
    const prompt = parse(confirmPrompt(datasetOf(control), "Confirm").html);
    const parent = control.parent;
    const yes = walk(prompt).find((n) => n.attrs["data-confirmed"] !== undefined);
    expect(yes, "no confirm button").toBeDefined();
    expect(confirmQuestion(datasetOf(yes))).toBeNull();
    for (const n of prompt.children) n.parent = parent;
    parent.children.splice(parent.children.indexOf(control) + 1, 0, ...prompt.children);
    return build(yes, slug, epic);
  });
}

/** Each field scope of the markup: the field names it holds and the controls in it. */
export function scopesOf(markup) {
  return walk(parse(markup)).filter((n) => n.attrs["data-fields-scope"] !== undefined).map((scope) => {
    const all = walk(scope);
    return { fields: all.filter((n) => n.attrs["data-field"] !== undefined).map((n) => n.attrs["data-field"]), actions: all.filter(isControl).map((n) => (n.attrs["data-signoff"] ?? n.attrs["data-queue"])) };
  });
}

/** Every `data-field` input in the markup that sits in no field scope: its value would never ride with any control. */
export const fieldsOutsideScope = (markup) =>
  walk(parse(markup)).filter((n) => n.attrs["data-field"] !== undefined).filter((n) => {
    for (let p = n; p !== null; p = p.parent) if (p.attrs["data-fields-scope"] !== undefined) return false;
    return true;
  }).length;

/** Holds each built sign-off body to the action's own input check, and each queue body to the shape the job route takes. Returns the actions seen. */
export function expectAccepted(built) {
  return built.map(({ control, action, request }) => {
    if (control.attrs["data-signoff"] !== undefined) {
      const check = (PAGE_INPUT_CHECKS)[action];
      expect(check, `no input check for ${action}`).toBeDefined();
      expect(() => (check)(request.body, "input"), `${action} ${JSON.stringify(request.body)}`).not.toThrow();
    } else {
      const body = request.body;
      expect(Object.keys(body).every((k) => ["action", "epic", "focus", "input"].includes(k)), JSON.stringify(body)).toBe(true);
      expect(body.action).toBe(action);
    }
    return action;
  });
}

/** Holds every sign-off and queue control of the markup to its action's input check. Returns the actions seen. */
export const expectAcceptedByActions = (markup, slug, epic) => expectAccepted(builtRequests(markup, slug, epic));
