import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { buildRegistry } from "../../src/mcp/registry.mjs";
import { makeProject } from "../mcp/fixture.mjs";

const repo = resolve(import.meta.dirname, "../..");
const text = readFileSync(resolve(repo, "skills/sddflow/SKILL.md"), "utf8");
const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text);
const front = m?.[1] ?? "";
const body = m?.[2] ?? "";

/** The text of one `## ` section, up to the next one. */
const section = (title) => {
  const at = body.indexOf(`## ${title}`);
  if (at < 0) return "";
  const rest = body.slice(at + 3);
  const next = rest.search(/\n## /);
  return next < 0 ? rest : rest.slice(0, next);
};

describe("skills/sddflow/SKILL.md", () => {
  it("has the name sddflow and a description that says when to use it", () => {
    expect(front).toMatch(/^name: sddflow$/m);
    expect(front).toMatch(/^description: .*router/m);
  });

  it("names the run protocol, the watcher, the paths and the permission rule", () => {
    for (const s of ["start_run", "end_run", "get_context", "watch.mjs", "${CLAUDE_PLUGIN_ROOT}", "${CLAUDE_PROJECT_DIR}", "mcp__plugin_sddflow_writer__*", "Reply in at most 5 lines"]) {
      expect(body, s).toContain(s);
    }
  });

  it("has every section the brief lists", () => {
    for (const t of ["Setup", "Answering", "Dispatch protocol", "Text the owner dictates", "Follow-ups", "Watching the queue", "Limits"]) {
      expect(section(t), t).not.toBe("");
    }
  });

  it("names no script under skills/sddflow/scripts that does not exist", () => {
    const have = readdirSync(resolve(repo, "skills/sddflow/scripts"));
    const named = [...text.matchAll(/scripts\/([\w.-]+)/g)].map((x) => x[1]);
    expect(named.length).toBeGreaterThan(0);
    for (const f of named) expect(have, f).toContain(f);
    for (const f of text.match(/[\w-]+\.mjs/g) ?? []) expect(existsSync(resolve(repo, "skills/sddflow/scripts", f)), f).toBe(true);
  });

  it("never tells the session to sign off, confirm or open a page, and says no sign-off tool exists", () => {
    const outside = body.replace(section("Limits"), "");
    expect(outside).not.toMatch(/\b(sign[- ]?offs?|confirm|open the page)\b/i);
    expect(section("Limits")).toMatch(/no sign-off tool/i);
  });

  it("starts the page server in Setup, ends the watcher on stopped, and never reads page-key", () => {
    expect(section("Setup")).toContain('page.mjs" start');
    expect(section("Setup")).toMatch(/start the page server/i);
    expect(text).not.toMatch(/npm start/);
    const w = section("Watching the queue");
    expect(w).toContain('{"stopped":true}');
    expect(w).toContain('{"idle":true}');
    expect(w).toContain("--with-page");
    expect(w).toMatch(/only when the owner asks/);
    expect(section("Limits")).toMatch(/never read `page-key`/);
  });

  it("starts a new run for every follow-up and sends the new run id", () => {
    const f = section("Follow-ups");
    expect(f).toContain("start_run");
    expect(f).toContain("end_run");
    expect(f).toMatch(/run id/);
  });

  it("says Write, not Edit, for a settings.local.json that does not exist", () => {
    expect(section("Setup")).toMatch(/`Write`/);
    expect(text).not.toMatch(/`Edit`|Edit tool/);
  });

  it("ends one run per entry of runs, names the prefix and keeps focus away from actions", () => {
    const d = section("Dispatch protocol");
    expect(d).toMatch(/`end_run`[^\n]*once per entry of `runs`|once per entry of `runs`[^\n]*`end_run`/);
    expect(d).toMatch(/`sddflow:`/);
    expect(d).not.toMatch(/`focus`[^\n]*`action`|`action`[^\n]*`focus`/);
  });

  it("states that areas, splits and links always use action", () => {
    expect(body).toMatch(/grouping areas, splitting a Criterion and linking a ticket always use `action`/i);
  });

  it("covers approved_ids, review with its text, and input", () => {
    const s = section("Specs and Brief reviews");
    for (const t of ["approved_ids", "`review`", "`text`", "`input`", "propose_spec"]) expect(s, t).toContain(t);
  });

  it("mentions only tool names and arguments the writer has, or the allowed built-ins", async () => {
    const { ctx } = await makeProject();
    const registry = buildRegistry(ctx);
    const known = new Set(["subagent_type"]);
    for (const t of registry) {
      known.add(t.name);
      for (const p of Object.keys((t.inputSchema).properties ?? {})) known.add(p);
    }
    // Write is named only for creating a settings.local.json that does not exist yet; Edit cannot create a file.
    const builtins = new Set(["Agent", "SendMessage", "Bash", "Write"]);
    const tokens = [...text.matchAll(/`([^`\n]+)`/g)].map((x) => x[1]);
    for (const tok of tokens) {
      if (/^[a-z]+(_[a-z]+)+$/.test(tok) || /^[a-z]+[A-Z]\w*$/.test(tok)) expect(known.has(tok), tok).toBe(true);
      else if (/^[A-Z][A-Za-z]+$/.test(tok)) expect(builtins.has(tok), tok).toBe(true);
    }
  });
});
