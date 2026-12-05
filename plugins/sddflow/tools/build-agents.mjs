// Dev-time generator: writes agents/<name>.md from the AGENTS table and src/agent/prompts/<name>.md.
// Run: node tools/build-agents.mjs. The drift test fails when a committed file differs from this output.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { AGENTS } from "../src/roles/roles.mjs";
import { ROLE_TOOLS, WRITER_PREFIX } from "../src/roles/names.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The tools of one agent: the read tools of Claude Code, get_context, then the role's tools, as full names. */
function toolsOf(def) {
  const roleKey = def.role.startsWith("persona:") ? "persona" : def.role;
  return ["Read", "Grep", "Glob", ...["get_context", ...ROLE_TOOLS[roleKey]].map((t) => `${WRITER_PREFIX}${t}`)];
}

/** The file text of one agent: frontmatter, a blank line, then the prompt unchanged. */
export function renderAgent(def, prompt, tools) {
  const head = ["---", `name: ${def.name}`, `description: ${JSON.stringify(def.description)}`, `tools: ${tools.join(", ")}`, "---"];
  return `${head.join("\n")}\n\n${prompt}`;
}

/** Every agent file the generator writes, as { name, path, content } with absolute paths. */
export function AGENT_FILES(repo) {
  return AGENTS.map((def) => {
    const prompt = readFileSync(join(repo, "src", "agent", "prompts", `${def.name}.md`), "utf8");
    return { name: def.name, path: join(repo, "agents", `${def.name}.md`), content: renderAgent(def, prompt, toolsOf(def)) };
  });
}

function run() {
  mkdirSync(join(root, "agents"), { recursive: true });
  for (const f of AGENT_FILES(root)) writeFileSync(f.path, f.content);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
