import { parse } from "../vendor/smol-toml/index.js";

export function parseToml(text) {
  return parse(text);
}

const BARE = /^[A-Za-z0-9_-]+$/;
const ESC = {
  "\\": "\\\\", '"': '\\"', "\n": "\\n", "\t": "\\t", "\r": "\\r",
};

function str(value) {
  let out = "";
  for (const ch of value) {
    const esc = ESC[ch];
    const cp = ch.codePointAt(0);
    if (esc !== undefined) out += esc;
    else if (cp < 0x20 || cp === 0x7f) out += `\\u${cp.toString(16).padStart(4, "0")}`;
    else out += ch;
  }
  return `"${out}"`;
}

const key = (k) => (BARE.test(k) ? k : str(k));

function scalar(v) {
  if (Array.isArray(v)) return `[${v.map(str).join(", ")}]`;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new TypeError("number");
    return String(v);
  }
  return str(v);
}

/** Byte-compatible port of tomlw.dumps for one array of tables. */
export function dumpTables(
  name,
  rows,
) {
  const k = key(name);
  if (rows.length === 0) return `${k} = []\n`;
  const blocks = rows.map((row) =>
    [`[[${k}]]`, ...Object.entries(row).map(([f, v]) => `${key(f)} = ${scalar(v)}`)].join("\n"),
  );
  return blocks.join("\n\n") + "\n";
}
