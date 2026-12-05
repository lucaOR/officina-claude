import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { AGENT_FILES, renderAgent } from "../../tools/build-agents.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { AGENTS } from "../../src/roles/roles.mjs";
import { ROLE_TOOLS, WRITER_PREFIX } from "../../src/roles/names.mjs";
import { makeProject } from "../mcp/fixture.mjs";

const repo = resolve(import.meta.dirname, "../..");
const files = AGENT_FILES(repo);

/** Splits an agent file into its frontmatter lines and its body. */
function split(text) {
  const m = /^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/.exec(text);
  if (!m) throw new Error("no frontmatter");
  const front = {};
  for (const line of m[1].split("\n")) front[line.slice(0, line.indexOf(":"))] = line.slice(line.indexOf(": ") + 2);
  return { front, body: m[2] };
}

const roleKey = (role) => (role.startsWith("persona:") ? "persona" : role);
const read = (path) => readFileSync(path, "utf8");

describe("agents/", () => {
  it("holds exactly one file per AGENTS name, and the table has 16", () => {
    expect(AGENTS.length).toBe(16);
    expect(readdirSync(resolve(repo, "agents")).sort()).toEqual(AGENTS.map((a) => `${a.name}.md`).sort());
  });

  it("matches what the generator writes (drift test)", () => {
    for (const f of files) expect(read(f.path), f.name).toBe(f.content);
  });

  it("ends each file with its prompt, byte for byte", () => {
    for (const def of AGENTS) {
      const prompt = read(resolve(repo, "src/agent/prompts", `${def.name}.md`));
      const text = read(resolve(repo, "agents", `${def.name}.md`));
      expect(split(text).body, def.name).toBe(prompt);
      expect(text, def.name).toBe(renderAgent(def, prompt, split(text).front.tools.split(", ")));
    }
  });

  it("lists Read, Grep, Glob, get_context, then the role tools as full names", () => {
    for (const def of AGENTS) {
      const tools = split(read(resolve(repo, "agents", `${def.name}.md`))).front.tools.split(", ");
      const expected = ["Read", "Grep", "Glob", ...["get_context", ...ROLE_TOOLS[roleKey(def.role)]].map((t) => WRITER_PREFIX + t)];
      expect(tools, def.name).toEqual(expected);
      for (const banned of ["Write", "Edit", "Bash", "start_run", "end_run"]) expect(tools.join(" "), def.name).not.toContain(banned);
    }
  });

  it("gives a persona exactly get_context, list_items and readModel among the writer tools", () => {
    for (const def of AGENTS.filter((a) => a.role.startsWith("persona:"))) {
      const tools = split(read(resolve(repo, "agents", `${def.name}.md`))).front.tools.split(", ");
      expect(tools.filter((t) => t.startsWith(WRITER_PREFIX)), def.name).toEqual(
        ["get_context", "list_items", "readModel"].map((t) => WRITER_PREFIX + t),
      );
    }
  });

  it("names only registered writer tools of class read or role", async () => {
    const { ctx } = await makeProject();
    const registry = new Map(buildRegistry(ctx).map((t) => [WRITER_PREFIX + t.name, t.class]));
    for (const def of AGENTS) {
      const tools = split(read(resolve(repo, "agents", `${def.name}.md`))).front.tools.split(", ");
      for (const t of tools.filter((x) => x.startsWith("mcp__"))) {
        expect(["read", "role"], `${def.name} ${t}`).toContain(registry.get(t));
      }
    }
  });

  it("has no model, hooks, mcpServers or permissionMode in the frontmatter", () => {
    for (const def of AGENTS) {
      const keys = Object.keys(split(read(resolve(repo, "agents", `${def.name}.md`))).front);
      expect(keys, def.name).toEqual(["name", "description", "tools"]);
    }
  });

  it("uses the writer prefix Claude Code gives a plugin server", () => {
    expect(WRITER_PREFIX).toBe("mcp__plugin_sddflow_writer__");
  });
});
