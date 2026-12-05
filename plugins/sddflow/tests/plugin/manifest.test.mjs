import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";

const repo = resolve(import.meta.dirname, "../..");
const json = (rel) => JSON.parse(readFileSync(resolve(repo, rel), "utf8"));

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
});
