/** localStorage that never throws: a blocked or full store just forgets. */
export function readLocal(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeLocal(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* the setting then lasts only for this page */
  }
}

export const viewKey = (slug) => `sddflow:view:${slug}`;
