import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { stateDir } from "../../src/state/paths.mjs";

const guard = resolve(import.meta.dirname, "..", "..", "src/hook/guard.mjs");
const root = realpathSync(mkdtempSync(join(tmpdir(), "hook-guard-")));
const stateBase = join(root, "state");
const env = { NODE_ENV: "test", PATH: process.env.PATH ?? "", SDDFLOW_STATE_DIR: stateBase, CLAUDE_PROJECT_DIR: root };

const spawn = (stdin) => spawnSync(process.execPath, [guard], { input: stdin, env, encoding: "utf8" });

describe("guard.ts", () => {
  it("prints the deny JSON for a refused Write and exits 0", () => {
    const r = spawn(JSON.stringify({ tool_name: "Write", tool_input: { file_path: ".claude/sddflow/x" }, cwd: root }));
    expect(r.status).toBe(0);
    const out = JSON.parse(r.stdout);
    expect(out.hookSpecificOutput).toMatchObject({ hookEventName: "PreToolUse", permissionDecision: "deny" });
    expect(out.hookSpecificOutput.permissionDecisionReason).toMatch(/^sddflow: /);
  });
  it("prints nothing for an allowed call and exits 0", () => {
    const r = spawn(JSON.stringify({ tool_name: "Write", tool_input: { file_path: "src/a.ts" }, cwd: root }));
    expect([r.status, r.stdout, r.stderr]).toEqual([0, "", ""]);
  });
  it("exits 2 on input that is not JSON", () => {
    const r = spawn("not json");
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("sddflow guard failed");
  });
  it("exits 2 on JSON without a tool_name", () => {
    expect(spawn("{}").status).toBe(2);
  });
  it("counts a corrupt run file as a missing run", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    mkdirSync(join(stateDir(root, env), "runs"), { recursive: true });
    writeFileSync(join(stateDir(root, env), "runs", `${id}.json`), "{not json");
    const r = spawn(JSON.stringify({ tool_name: "mcp__plugin_sddflow_writer__proposeAreas", tool_input: { run: id }, agent_id: "a1", agent_type: "sddflow:clusterer", cwd: root }));
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision).toBe("deny");
  });
});
