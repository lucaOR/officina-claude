import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "../helpers/expect.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("src/mcp/server.mjs as a child process", () => {
  it("serves initialize, tools/list and exits 0 on stdin end with only JSON on stdout", async () => {
    // A global NODE_OPTIONS loader must not leak into the plain-Node child.
    const env = { ...process.env };
    delete env.NODE_OPTIONS;
    env.SDDFLOW_STATE_DIR = mkdtempSync(join(tmpdir(), "stdio-state-"));
    env.CLAUDE_PROJECT_DIR = mkdtempSync(join(tmpdir(), "stdio-project-"));
    const child = spawn(process.execPath, ["src/mcp/server.mjs"], { cwd: repo, env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    const messages = [
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/list" },
    ];
    child.stdin.end(messages.map((m) => JSON.stringify(m) + "\n").join(""));
    const code = await new Promise((resolve) => child.on("close", resolve));
    expect(stderr).toBe("");
    expect(code).toBe(0);
    const lines = stdout.split("\n").filter(Boolean);
    expect(lines).toHaveLength(2);
    const parsed = lines.map((l) => JSON.parse(l));
    for (const p of parsed) expect(p.jsonrpc).toBe("2.0");
    const byId = new Map(parsed.map((p) => [p.id, p]));
    expect(byId.get(1).result.serverInfo.name).toBe("sddflow-writer");
    expect(byId.get(1).result.serverInfo.version).toMatch(/^\d+\.\d+\.\d+/);
    const names = byId.get(2).result.tools.map((t) => t.name);
    expect(names).toEqual(expect.arrayContaining(["list_initiatives", "get_snapshot", "get_item", "get_context", "list_items", "readModel", "addCriterion", "createEpic", "editBrief"]));
    expect(names).not.toContain("confirmCriterion");
  });
});
