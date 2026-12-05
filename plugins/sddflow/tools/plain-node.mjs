// Shared by the guard test and the smoke script. Plain JS, built-ins only.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dirname, "..");

export const PLAIN_NODE_FOLDERS = ["src/core", "src/store", "src/vendor", "src/actions", "src/roles", "src/state", "src/hook", "src/mcp", "src/page", "skills/sddflow/scripts"];

/** Folders that run in the browser, not in Node: they have their own import rules, checked by tests/page/web/closure.test.mjs. */
export const BROWSER_FOLDERS = ["src/page/web"];

/** Folders inside the plain-Node ones that listModules skips: the browser folders. */
export const PLAIN_NODE_EXCLUDE = BROWSER_FOLDERS;

const MODULE_FILE = /\.(?:mjs|js)$/;

/** Every module under the plain-Node folders, relative to root, skipping the excluded browser folders. */
export function listModules(root) {
  const found = [];
  const walk = (rel) => {
    // A missing folder throws: a typo in PLAIN_NODE_FOLDERS must fail loudly, and walk only recurses into directories readdir returned.
    const entries = readdirSync(join(root, rel), { withFileTypes: true });
    for (const entry of entries) {
      const path = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!PLAIN_NODE_EXCLUDE.includes(path)) walk(path);
      }
      else if (MODULE_FILE.test(entry.name)) found.push(path);
    }
  };
  for (const folder of PLAIN_NODE_FOLDERS) walk(folder);
  return found.sort();
}

/** Characters after which a `/` starts a regex literal instead of dividing. */
const REGEX_AFTER = "(,=:[!&|?{};+-*%<>~^";

/** A keyword before a `/` means a regex follows (`return /'/.test(x)`), though the keyword ends in a letter. A property such as `a.return` is not one. */
const REGEX_KEYWORDS = /(?:^|[^\w$.])(?:return|typeof|case|do|else|in|of|new|delete|void|throw|yield|await)$/;

/** Whether a `/` after the code so far starts a regex literal: it does at the start or after an operator or an opening bracket, and divides after a name, a number or a closing bracket. */
function startsRegex(code) {
  const trimmed = code.trimEnd();
  const before = trimmed.slice(-1);
  return before === "" || REGEX_AFTER.includes(before) || REGEX_KEYWORDS.test(trimmed);
}

/** The index just past the regex literal that starts at `start`, or -1 when the line holds no closing slash. */
function regexEnd(source, start) {
  let inClass = false;
  for (let j = start + 1; j < source.length && source[j] !== "\n"; j += 1) {
    const c = source[j];
    if (c === "\\") j += 1;
    else if (c === "[") inClass = true;
    else if (c === "]") inClass = false;
    else if (c === "/" && !inClass) return j + 1;
  }
  return -1;
}

/** Drops // and block comments, leaving string, template and regex literals untouched. */
function stripComments(source) {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === "/" && next !== "/" && next !== "*" && startsRegex(out) && regexEnd(source, i) !== -1) {
      const end = regexEnd(source, i);
      out += source.slice(i, end);
      i = end;
    } else if (c === "'" || c === '"' || c === "`") {
      let j = i + 1;
      while (j < source.length && source[j] !== c) j += source[j] === "\\" ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (c === "/" && next === "/") {
      while (i < source.length && source[i] !== "\n") i += 1;
    } else if (c === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      i = end === -1 ? source.length : end + 2;
      out += " ";
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

const SPECIFIER =
  /\b(?:import|export)\b[^'"`;()]*?\bfrom\s*(['"])([^'"]+)\1|\bimport\s*\(?\s*(['"])([^'"]+)\3|\brequire\s*\(\s*(['"])([^'"]+)\5/g;

/** Module specifiers of static, side-effect and dynamic imports and require calls. */
export function specifiers(source) {
  const found = [];
  for (const m of stripComments(source).matchAll(SPECIFIER)) found.push(m[2] ?? m[4] ?? m[6]);
  return found;
}

/** A bare specifier names a package; built-ins without node: count as bare on purpose. */
export function isBare(spec) {
  return !(spec.startsWith("node:") || spec.startsWith("./") || spec.startsWith("../"));
}

/**
 * Every relative module reachable from `entry` (root-relative, entry included), following value imports, `import type`,
 * `export ... from` and dynamic imports alike. `node:` and bare specifiers are skipped. A relative specifier that
 * resolves to no file throws, so a broken import cannot hide part of the graph.
 */
export function importClosure(root, entry) {
  const seen = new Set();
  const visit = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    const file = join(root, rel);
    for (const spec of specifiers(readFileSync(file, "utf8"))) {
      if (!(spec.startsWith("./") || spec.startsWith("../"))) continue;
      const target = resolve(dirname(file), spec);
      if (!existsSync(target) || !statSync(target).isFile()) throw new Error(`${rel} imports ${spec}, which is not a file`);
      if (MODULE_FILE.test(target)) visit(relative(root, target).split("\\").join("/"));
    }
  };
  visit(entry);
  return [...seen].sort();
}

/**
 * The modules a browser entry reaches, root-relative and sorted: the same walk as `importClosure`, so `import type` and
 * `export ... from` count too. The page's closure test checks the folders, the specifiers and the `.mjs` endings.
 */
export function browserClosure(entry, root = REPO_ROOT) {
  return importClosure(root, entry);
}
