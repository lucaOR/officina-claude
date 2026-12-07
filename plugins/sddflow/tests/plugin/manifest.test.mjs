import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pack } from "../../../../tools/pack-check.mjs";
import { describe, expect, it } from "../helpers/expect.mjs";

const repo = resolve(import.meta.dirname, "../..");
const json = (rel) => JSON.parse(readFileSync(resolve(repo, rel), "utf8"));
const pluginRoot = repo;
const pkg = json("package.json");
const manifest = json(".claude-plugin/plugin.json");
const marketplace = JSON.parse(readFileSync(resolve(repo, "../../.claude-plugin/marketplace.json"), "utf8"));

// Every ${CLAUDE_PLUGIN_ROOT}/<rel> string in the given JSON files.
function pluginRootPaths(files) {
  const found = new Set();
  for (const file of files) {
    for (const m of readFileSync(resolve(repo, file), "utf8").matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([^"\s]+)/g)) found.add(m[1]);
  }
  return [...found];
}

describe("plugin manifest", () => {
  it("names the plugin sddflow at the version of package.json, with the owner as author", () => {
    const manifest = json(".claude-plugin/plugin.json");
    expect(manifest.name).toBe("sddflow");
    expect(manifest.version).toBe(json("package.json").version);
    expect(manifest.author).toEqual({ name: "Luca Oronzo" });
  });

  it("declares one writer server that starts the file it points at", () => {
    const { mcpServers } = json(".mcp.json");
    expect(Object.keys(mcpServers)).toEqual(["writer"]);
    const arg = mcpServers.writer.args[0];
    expect(arg).toBe("${CLAUDE_PLUGIN_ROOT}/src/mcp/server.mjs");
    expect(existsSync(resolve(repo, arg.replace("${CLAUDE_PLUGIN_ROOT}/", "")))).toBe(true);
  });

  it("ships the hooks file", () => {
    expect(existsSync(resolve(repo, "hooks/hooks.json"))).toBe(true);
  });

  it("ships the skill file", () => {
    expect(existsSync(resolve(repo, "skills/sddflow/SKILL.md"))).toBe(true);
  });

  it("every ${CLAUDE_PLUGIN_ROOT} path in .mcp.json and hooks.json exists and ships", () => {
    const files = pack(pluginRoot);
    const paths = pluginRootPaths([".mcp.json", "hooks/hooks.json"]);
    expect(paths.length).toBeGreaterThan(0);
    for (const rel of paths) {
      expect(existsSync(join(pluginRoot, rel)), rel).toBe(true);
      expect(files, rel).toContain(rel);
    }
  });

  it("package.json, plugin.json and the marketplace agree on 0.3.1", () => {
    expect(pkg.version).toBe("0.3.1");
    expect(manifest.version).toBe("0.3.1");
    expect(marketplace.plugins.find((p) => p.name === "sddflow")?.version).toBe("0.3.1");
  });
});
