const MEM_ID = /^M([1-9][0-9]*)$/;

export function isMemId(s) {
  return MEM_ID.test(s);
}

/** Next memlog id after the highest existing one; ids are never reused. */
export function nextMemId(existing) {
  let max = 0;
  for (const id of existing) {
    const m = MEM_ID.exec(id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `M${max + 1}`;
}

/** Keys of the last-looked digests: an imported point and its ticket share an id, so each kind has its own prefix. */
export const itemKey = (id) => `item:${id}`;
export const ticketKey = (id) => `ticket:${id}`;

/** Key of an initiative Criterion's text in an epic's digest map, so it never masks an epic item of the same id. */
export const initiativeKey = (id) => `initiative:${id}`;

/** An epic item's display code: the epic code, a dot, the item's own code (`E1.C3`). */
export const qualify = (epic, code) => `${epic}.${code}`;

/** Next id of the form <prefix><n> after the highest in `ids`; ids that do not fit the form are ignored. */
export function nextId(prefix, ids) {
  let max = 0;
  for (const x of ids) {
    const m = new RegExp(`^${prefix}([1-9][0-9]*)$`).exec(x);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
}
