// Loads every plain-Node module on plain node from a temp copy with no node_modules.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { PLAIN_NODE_EXCLUDE, PLAIN_NODE_FOLDERS, listModules } from "./plain-node.mjs";

const repo = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// A global NODE_OPTIONS (a --import loader such as tsx) could make plain Node load what it cannot load by itself.
const childEnv = { ...process.env };
delete childEnv.NODE_OPTIONS;
const tmp = mkdtempSync(join(tmpdir(), "plain-node-"));
let code;
try {
  cpSync(join(repo, "package.json"), join(tmp, "package.json"));
  for (const folder of PLAIN_NODE_FOLDERS) {
    cpSync(join(repo, folder), join(tmp, folder), {
      recursive: true,
      filter: (from) => !PLAIN_NODE_EXCLUDE.some((x) => from === join(repo, x)),
    });
  }
  const modules = listModules(tmp);
  const loader = join(tmp, "load-all.mjs");
  writeFileSync(
    loader,
    `const modules = ${JSON.stringify(modules.map((m) => pathToFileURL(join(tmp, m)).href))};
for (const url of modules) {
  try {
    await import(url);
  } catch (error) {
    console.error("smoke failed: " + url + "\\n" + (error && error.stack ? error.stack : error));
    process.exit(1);
  }
}
console.log("smoke ok: " + modules.length + " modules");
`,
  );
  const run = spawnSync(process.execPath, [loader], { cwd: tmp, encoding: "utf8", env: childEnv });
  process.stdout.write(run.stdout);
  process.stderr.write(run.stderr);
  code = run.status === 0 ? 0 : 1;
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
process.exit(code);
