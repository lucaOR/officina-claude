// Dev-time sync script: copies smol-toml from node_modules into src/vendor.
// Never runs at install or run time. Run: node tools/vendor-deps.mjs
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(root, "node_modules", "smol-toml");
const destDir = join(root, "src", "vendor", "smol-toml");

/** Every file the script copies, as { from, to } absolute paths (LICENSE and dist/*.js). */
export function copyList() {
  const dist = readdirSync(join(srcDir, "dist")).filter((f) => f.endsWith(".js"));
  return [
    { from: join(srcDir, "LICENSE"), to: join(destDir, "LICENSE") },
    ...dist.sort().map((f) => ({ from: join(srcDir, "dist", f), to: join(destDir, f) })),
  ];
}

function run() {
  const pkg = JSON.parse(readFileSync(join(srcDir, "package.json"), "utf8"));
  rmSync(destDir, { recursive: true, force: true });
  mkdirSync(destDir, { recursive: true });
  for (const { from, to } of copyList()) cpSync(from, to);
  writeFileSync(join(destDir, "VERSION"), `${pkg.name} ${pkg.version} ${pkg.license}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
