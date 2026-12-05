/** Markup that is safe to put in a page as it is: built by `html` from escaped values, or by `raw` from a trusted source. */

class SafeHtml {
   html;
  constructor(html) {
    this.html = html;
  }
}

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes `& < > " '`. A lookup per character, so there is no pattern holding a quote for a source scanner to trip on. */
export function escapeHtml(text) {
  let out = "";
  for (const ch of text) out += Object.hasOwn(ESCAPES, ch) ? ESCAPES[ch] : ch;
  return out;
}

/** Marks a string as markup. Only the markdown renderer and the SVG builders call it, on text they built from escaped parts. */
export function raw(s) {
  return new SafeHtml(s);
}

function part(value) {
  if (value instanceof SafeHtml) return value.html;
  if (Array.isArray(value)) return value.map(part).join("");
  if (value === null || value === undefined) return "";
  return escapeHtml(String(value));
}

/**
 * A template tag that escapes every value. A value is left as it is only when it is `Safe` (made by this tag or by `raw`);
 * an object that merely has an `html` property, such as one read from JSON, is escaped like any other value. An array is
 * joined, each item by the same rule.
 */
export function html(strings, ...values) {
  let out = strings[0] ?? "";
  values.forEach((v, i) => {
    out += part(v) + (strings[i + 1] ?? "");
  });
  return new SafeHtml(out);
}
