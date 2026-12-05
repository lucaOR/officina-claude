import { qualify } from "./ids.mjs";

export { qualify };

/** Turns an id the app stores into the name a user sees: a Criterion's C<n> code, a requirement's R<n>, any other id as it is. */

/** A requirement's user-facing code: the stored Q<n> id shows as R<n>, so the number survives removal of earlier ones. */
export const reqCode = (id) => {
  const n = /^Q(\d+)$/.exec(id)?.[1];
  return n === undefined ? id : `R${n}`;
};

/**
 * The one labeller for item ids. Free text is never rewritten: the C<n> codes and the stored C<n> ids share one
 * namespace, so a token in a message cannot be told apart. Messages are written with codes where they are made.
 * In an epic every label is qualified: E1.C3, E1.T4, E1.R1, E1.K2. Other ids (a finding's F<n>) stay as they are.
 */
export function labeller(s) {
  const epic = s.level === "epic" ? s.up?.epic.id : undefined;
  return (id) => {
    if (s.view.codeOf[id] !== undefined) return s.view.codeOf[id];
    const stored = s.model.codes[id];
    if (stored !== undefined) return epic !== undefined ? qualify(epic, stored) : stored;
    const label = reqCode(id);
    return epic !== undefined && /^[TRK][1-9][0-9]*$/.test(label) ? qualify(epic, label) : label;
  };
}

/** Initiative ids seen from an epic: their bare codes. */
export function upLabeller(s) {
  return (id) => s.up?.codes[id] ?? id;
}
