// No file of the sddflow plugin may name a private project. The names come from the gitignored list the other
// plugins' tests read: $PROJECT_TERMS_FILE, or else `.project-terms` at the repo root, one term per line, `#` starting
// a comment. Each term matches case-insensitively as a whole word. Without that file the check is skipped. A failure
// names the file and the line only, never the term, because test output can reach a public log.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";

const pluginRoot = resolve(import.meta.dirname, "..", "..");
const termsFile = process.env.PROJECT_TERMS_FILE || join(pluginRoot, "..", "..", ".project-terms");

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function* walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else if (entry.isFile()) yield path;
  }
}

test("no file of the plugin names a private project", (t) => {
  if (!existsSync(termsFile)) return t.skip("no .project-terms file");
  const terms = readFileSync(termsFile, "utf8").split("\n").map((line) => line.split("#", 1)[0].trim()).filter(Boolean);
  if (terms.length === 0) return t.skip("empty .project-terms file");
  const pattern = new RegExp(`\\b(?:${terms.map(escapeRe).join("|")})\\b`, "i");
  const hits = [];
  for (const file of [...walk(pluginRoot)].sort()) {
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (pattern.test(line)) hits.push(`${relative(pluginRoot, file)}:${i + 1}`);
    });
  }
  assert.deepEqual(hits, [], "private project names at these lines");
});
