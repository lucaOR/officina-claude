const CODE = /^C([1-9][0-9]*)$/;

/**
 * Stable user-facing Criterion codes (C1, C2, ...). Existing codes are kept, including those of ids no longer
 * listed, so a number is never reused; new ids get the next numbers in input order.
 */
export function assignCodes(itemIds, existing) {
  const out = { ...existing };
  let max = 0;
  for (const code of Object.values(existing)) {
    const m = CODE.exec(code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  for (const id of itemIds) {
    if (!(id in out)) out[id] = `C${++max}`;
  }
  return out;
}

/**
 * The id a reference names. Agents are told the codes only, so a reference equal to some item's code means that item,
 * even when it is also the stored id of another item (stored C1 can carry the code C2 while point P1 carries C1).
 * A reference that is no item's code is returned as it is, which covers ticket ids and ids with no code.
 */
export function idOfRef(ref, codes) {
  for (const [id, code] of Object.entries(codes)) if (code === ref) return id;
  return ref;
}
