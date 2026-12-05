import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";

const repo = resolve(import.meta.dirname, "../..");
const readme = readFileSync(resolve(repo, "README.md"), "utf8");
const rootReadme = readFileSync(resolve(repo, "../../README.md"), "utf8");
const NODE_RANGE = "^22.18.0 || >=24.2.0";
const e2e = readFileSync(resolve(repo, "tools/e2e-headless.mjs"), "utf8");
const pluginSection = (() => {
  const at = readme.indexOf("## As a Claude Code plugin");
  const rest = readme.slice(at + 3);
  const next = rest.search(/\n## /);
  return (next < 0 ? rest : rest.slice(0, next)).trimEnd();
})();

describe("README", () => {
  it("names no part of the removed app anywhere", () => {
    expect(readme).not.toMatch(/npm start|\bNext\b|app\/components|Sessions block|Choose folder/);
  });
  it("names no build, lint or type-check step", () => {
    expect(readme).not.toMatch(/vitest|eslint|typecheck|npm run lint/);
  });
});

describe("README plugin section", () => {
  it("names the page, the Node floor and loopback, and says the page key reaches the session", () => {
    expect(pluginSection).toMatch(/page/);
    expect(pluginSection).toContain(NODE_RANGE);
    expect(pluginSection).toMatch(/loopback/);
    expect(pluginSection).toMatch(/page\.mjs start. prints the key URL/);
    expect(pluginSection).toMatch(/route rule|action routes/);
  });
  it("is at most 20 lines", () => {
    expect(pluginSection.split("\n").length).toBeLessThanOrEqual(20);
  });
  it("says the guard covers the main session and does not say it keeps subagents out", () => {
    expect(pluginSection).not.toMatch(/keeps subagents out/);
    expect(pluginSection).toMatch(/main session/);
  });
  it("warns that the root .mcp.json fails as a project server inside the plugin repo", () => {
    expect(pluginSection).toMatch(/\.mcp\.json/);
    expect(pluginSection).toContain("${CLAUDE_PLUGIN_ROOT}");
  });
});

describe("Node floor", () => {
  it("is the same range in package.json, the plugin README and the root README", () => {
    const pkg = JSON.parse(readFileSync(resolve(repo, "package.json"), "utf8"));
    expect(pkg.engines.node).toBe(NODE_RANGE);
    expect(readme).toContain(NODE_RANGE);
    expect(rootReadme).toContain(NODE_RANGE);
  });
});

describe("tools/e2e-headless.mjs", () => {
  it("drops CLAUDECODE and every CLAUDE_CODE_ variable from the child env", () => {
    expect(e2e).toMatch(/CLAUDECODE/);
    expect(e2e).toMatch(/CLAUDE_CODE_/);
    expect(e2e).toMatch(/delete env\[/);
  });
  it("does not tell the session to claim the job", () => {
    expect(e2e).not.toMatch(/claim the job/);
    expect(e2e).toMatch(/queue_job/);
  });
  it("lists --check and --via-page in its usage, and --check passes without claude", () => {
    expect(e2e).toMatch(/USAGE = "[^"]*--via-page[^"]*--check/);
    const ok = spawnSync(process.execPath, [resolve(repo, "tools/e2e-headless.mjs"), "--check"], { encoding: "utf8", env: { ...process.env, PATH: "" } });
    expect(ok).toMatchObject({ status: 0 });
    expect(ok.stdout).toMatch(/check ok/);
    const bad = spawnSync(process.execPath, [resolve(repo, "tools/e2e-headless.mjs"), "--bogus"], { encoding: "utf8" });
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/--via-page/);
  });
  it("--via-page queues through the page route with the key cookie and the Origin, then stops the page", () => {
    expect(e2e).toContain("/api/initiative/probe/jobs");
    expect(e2e).toContain("page-key");
    expect(e2e).toMatch(/origin: base/);
    expect(e2e).toContain("/snapshot?epic=");
    expect(e2e).toContain('pageCommand("stop")');
  });
});
