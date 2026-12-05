import { labeller } from "../../../core/labels.mjs";
import { canConfirm, isCriterionItem, textMap } from "../../../core/model.mjs";
export { reqCode, labeller } from "../../../core/labels.mjs";
import { hrefFor } from "../router.mjs";

/** The Criteria of the initiative: the items the model treats as Criteria. */
export const criteriaOf = (s) => s.items.filter(isCriterionItem);

/** A Criterion's user-facing code (C1). An item with no code yet shows its id, never a file path. */
export const codeOf = (s, id) => s.view.codeOf[id] ?? s.model.codes[id] ?? id;

export const criterionByCode = (s, code) =>
  criteriaOf(s).find((i) => codeOf(s, i.id) === code || i.id === code);

/** Where an epic Criterion's page lives, from its qualified code: `E1.C3` is `#/<slug>/epics/E1/criteria/C3`. */
export const epicCriterionHref = (slug, code) => {
  const [epic = "", ...rest] = code.split(".");
  return hrefFor({ slug, view: "criterion", epic, code: rest.join(".") });
};

/** Where an epic Criterion's requirements graph lives, from its qualified code: `E1.C3` is `#/<slug>/epics/E1/requirements/C3`. */
export const epicRequirementsHref = (slug, code) => {
  const [epic = "", ...rest] = code.split(".");
  return hrefFor({ slug, view: "requirement", epic, code: rest.join(".") });
};

/** The board of an epic that opens first: its Criteria until every one is green, then its tickets. */
export const phasePath = (slug, g, epic) => hrefFor({ slug, view: g.criteriaGreen ? "tickets" : "epic", epic });

/** Whether the initiative is confirmed. An epic's own model never holds that confirmation, so every level reads the readiness the snapshot carries. */
export const isInitiativeConfirmed = (s) => s.view.readiness.confirmed;

/** The epic a snapshot belongs to (`E1`), or undefined for the initiative's own snapshot. */
export const epicOf = (s) => (s.level === "epic" ? s.up?.epic.id : undefined);

/** Where an epic's page of a kind lives: its Criteria board, tickets or requirements. A snapshot with no epic (the initiative's) falls back to the epic list. */
export function epicHref(slug, s, view = "epic") {
  const epic = epicOf(s);
  return epic === undefined ? hrefFor({ slug, view: "epics" }) : hrefFor({ slug, view, epic });
}

/** Where a Criterion's page lives, from the code the screen shows: an epic Criterion by its qualified code, an initiative Criterion by its bare one. */
export const criterionHref = (slug, s, code) =>
  epicOf(s) === undefined ? hrefFor({ slug, view: "criterion", code }) : epicCriterionHref(slug, code);

/** Where an epic ticket's page lives. */
export const ticketHref = (slug, s, id) => {
  const epic = epicOf(s);
  return epic === undefined ? hrefFor({ slug, view: "epics" }) : hrefFor({ slug, view: "ticket", epic, ticket: id });
};

/** The page an attention row opens, from the label the dashboard shows: `E1.T4` is a ticket, `E1.C3` an epic Criterion, a bare code an initiative Criterion. */
export function attentionHref(slug, a) {
  const name = a.label ?? a.id;
  const [epic, ...rest] = name.split(".");
  if (!/^E[1-9][0-9]*$/.test(epic ?? "") || rest.length === 0) return hrefFor({ slug, view: "criterion", code: name });
  const code = rest.join(".");
  return code.startsWith("T") ? hrefFor({ slug, view: "ticket", epic: epic, ticket: code }) : epicCriterionHref(slug, name);
}

/**
 * A check's ref as the initiative screen shows it. The initiative stores a ref to an epic Criterion as `E1.<stored id>`;
 * the screen names it by the epic Criterion's code (`E1.C3`), which differs from the stored id.
 */
export function refName(s, ref) {
  const [epic, ...rest] = ref.split(".");
  const found = rest.length > 0 ? s.epics.find((e) => e.id === epic)?.criteria.find((c) => c.id === rest.join(".")) : undefined;
  return found?.code ?? labeller(s)(ref);
}

export const checksNaming = (s, id) => s.model.checks.filter((c) => c.refs.includes(id));

/** What removing a Criterion takes with it, as the confirm reads it: "1 open check closes, 2 ticket links go." Empty when nothing goes. */
export function removalSummary(s, id) {
  const count = (n, one, many) => (n === 0 ? [] : [n === 1 ? `1 ${one}` : `${n} ${many}`]);
  const phrases = [
    ...count(s.model.checks.filter((c) => c.status === "open" && c.refs.includes(id)).length, "open check closes", "open checks close"),
    ...count(s.model.links.filter((l) => l.criterion === id).length, "ticket link goes", "ticket links go"),
    ...(s.model.confirmations.some((c) => c.kind === "criterion" && c.id === id) ? ["its confirmation goes"] : []),
  ];
  return phrases.length === 0 ? "" : `${phrases.join(", ")}.`;
}

/** What the server would say to a confirm, mirrored so the button can be disabled with the reason beside it. */
export function confirmState(s, kind, id) {
  const conf = s.model.confirmations.find((c) => c.kind === kind && c.id === id);
  if (conf && !s.view.stale.includes(id) && !s.view.flagged.includes(id)) return { ok: false, label: "Confirmed", reason: "", board: false };
  // At the initiative a Criterion also needs an epic Criterion refining it; in an epic, the initiative Criteria it refines must be confirmed. The server checks both.
  const refiners = s.level === "initiative" && kind === "criterion" ? s.view.refinedBy[id]?.length ?? 0 : undefined;
  const up = s.level === "epic" && kind === "criterion" && s.up ? { states: s.up.states, codes: s.up.codes } : undefined;
  const r = canConfirm(kind, id, s.model, textMap(s.items, s.tickets, s.up?.items ?? []), s.view.gates.checkerRun, s.view.readiness, { label: labeller(s), refiners, up });
  return r.ok
    ? { ok: true, label: conf ? "Confirm again" : "Confirm", reason: "", board: false }
    : { ok: false, label: "Confirm", reason: r.reason, board: r.gate !== undefined };
}


/** A Brief reference as the user reads it. `R<n>` is the Requirement code elsewhere, so a Brief reference never shows bare. */
export function refLabel(ref, brief) {
  if (ref === "description") return "Description";
  const r = /^R(\d+)$/.exec(ref);
  if (r) {
    const found = brief.references[Number(r[1]) - 1];
    return found ? `Reference ${r[1]} (${found.label})` : `Reference ${r[1]}`;
  }
  const n = /^N\d+$/.exec(ref);
  return n ? `Note ${ref}` : ref;
}

/** The Confirm button's text: it names what the user is choosing to go without. */
export function confirmLabel(r) {
  if (r.openFindings > 0) return `Confirm with ${r.openFindings} open ${r.openFindings === 1 ? "finding" : "findings"}`;
  if (r.reviewed === "never") return "Confirm without a review";
  if (r.reviewed === "older") return "Confirm without a new review";
  return "Confirm initiative";
}
