import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeAll, describe, expect, it } from "../helpers/expect.mjs";
import { decide } from "../../src/hook/policy.mjs";
import { readRun, writeRun } from "../../src/state/records.mjs";

const P = "mcp__plugin_sddflow_writer__";
const ID = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const NOW = 1_000_000;

let project;
let stateBase;
let state;
let ctx;

const rec = (n, over = {}) => ({
  run: ID(n), job: `job-${n}`, initDir: join(project, ".claude/sddflow/initiative-x"), dir: join(project, ".claude/sddflow/initiative-x"),
  project, role: "clusterer", agent: "sddflow:clusterer", level: "epic", status: "running",
  startedAt: new Date(NOW).toISOString(), touchedAt: new Date(NOW).toISOString(), proposals: [], counters: { findings: 0, checks: 0 }, ...over,
});

beforeAll(async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "hook-policy-")));
  project = join(root, "proj");
  stateBase = join(root, "state-base");
  state = join(stateBase, "k");
  mkdirSync(join(project, ".claude/sddflow/initiative-x"), { recursive: true });
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, ".claude/sddflow/initiative-x/model.toml"), "");
  symlinkSync(join(project, ".claude/sddflow"), join(project, "link"));
  mkdirSync(join(state, "runs"), { recursive: true });
  await writeRun(state, rec(1));
  await writeRun(state, rec(2, { role: "tickets", agent: "sddflow:tickets" }));
  await writeRun(state, rec(3, { status: "done" }));
  await writeRun(state, rec(4, { agent: "sddflow:clusterer" }));
  await writeRun(state, rec(5, { role: "checker", agent: "sddflow:checker", level: "epic" }));
  await writeRun(state, rec(6, { role: "persona:developer", agent: "sddflow:persona-developer", level: "initiative" }));
  await writeRun(state, rec(7, { role: "checker", agent: "sddflow:checker-initiative", level: "initiative" }));
  ctx = { project, env: {}, stateBase, home: "/home/u", readRun: (id) => readRun(state, id), nowMs: NOW + 1000, timeoutMs: 60_000 };
});

const path = (tool, file, cwd) =>
  ({ tool_name: tool, tool_input: tool === "NotebookEdit" ? { notebook_path: file } : { file_path: file }, cwd: cwd ?? project });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: project });
const denied = async (input, c = ctx) => ((await decide(input, c)) ?? { deny: "" }).deny.startsWith("sddflow: ");

describe("write paths", () => {
  it.each(["Write", "Edit", "MultiEdit", "NotebookEdit"])("%s on the initiative folder is denied, however it is spelled", async (tool) => {
    expect(await denied(path(tool, ".claude/sddflow/initiative-x/model.toml"))).toBe(true);
    expect(await denied(path(tool, join(project, ".claude/sddflow/initiative-x/model.toml")))).toBe(true);
    expect(await denied(path(tool, "link/initiative-x/model.toml"))).toBe(true);
    expect(await denied(path(tool, "./a/../.claude/sddflow/x"))).toBe(true);
    expect(await denied(path(tool, "link/initiative-x/new-file.toml"))).toBe(true);
  });
  it("denies a relative path when cwd is the initiative folder", async () => {
    expect(await denied(path("Write", "model.toml", join(project, ".claude/sddflow/initiative-x")))).toBe(true);
  });
  it("denies a write inside the state base", async () => {
    expect(await denied(path("Write", join(state, "runs/r.json")))).toBe(true);
    expect(await denied(path("Write", join(stateBase, "new/x")))).toBe(true);
  });
  it("denies a write through a symlinked state base", async () => {
    const via = join(project, "statelink");
    symlinkSync(stateBase, via);
    expect(await denied(path("Write", "statelink/k/x"))).toBe(true);
  });
  describe("when .claude is a symlink", () => {
    const setup = (kind) => {
      const r = realpathSync(mkdtempSync(join(tmpdir(), "hook-symlink-")));
      const proj = join(r, "proj");
      const outside = join(r, "outside");
      mkdirSync(proj, { recursive: true });
      if (kind === "claude") {
        mkdirSync(join(outside, "sddflow", "initiative-x"), { recursive: true });
        symlinkSync(outside, join(proj, ".claude"));
      } else {
        mkdirSync(join(outside, "initiative-x"), { recursive: true });
        mkdirSync(join(proj, ".claude"));
        symlinkSync(outside, join(proj, ".claude", "sddflow"));
      }
      return { proj, outside, c: { ...ctx, project: proj } };
    };
    it("denies .claude/sddflow/x when .claude points outside the project", async () => {
      const { proj, c } = setup("claude");
      expect(await denied(path("Write", ".claude/sddflow/x", proj), c)).toBe(true);
    });
    it("denies .claude/sddflow/x when .claude/sddflow points outside the project", async () => {
      const { proj, c } = setup("sddflow");
      expect(await denied(path("Write", ".claude/sddflow/x", proj), c)).toBe(true);
    });
    it("denies the symlink target reached by its real path", async () => {
      const a = setup("claude");
      expect(await denied(path("Write", join(a.outside, "sddflow", "initiative-x", "m.toml"), a.proj), a.c)).toBe(true);
      const b = setup("sddflow");
      expect(await denied(path("Write", join(b.outside, "initiative-x", "m.toml"), b.proj), b.c)).toBe(true);
    });
  });
  it("allows ordinary files", async () => {
    expect(await denied(path("Edit", "src/foo.ts"))).toBe(false);
    expect(await denied(path("Write", join(project, "src/new.ts")))).toBe(false);
    expect(await decide({ tool_name: "Write", tool_input: {} }, ctx)).toBeNull();
  });
  it("words the refusal as sddflow: <what> is refused: <why>", async () => {
    expect((await decide(path("Write", ".claude/sddflow/x"), ctx))?.deny).toMatch(/^sddflow: .+ is refused: .+/);
  });
});

describe("Bash", () => {
  it.each([
    "cat .claude/sddflow/x",
    'cat ".claude"/sddflow/x',
    "cat .cla\\ude/sddflow/x",
    "cat .claude//sddflow/x",
    "curl -X POST http://127.0.0.1:1/api/initiative/x/actions/confirmCriterion",
    "cat page-key",
    "cat page.json",
    "cat (page-key)",
    "cat {page-key,x}",
    "cat x,page-key",
    "grep k a:page-key",
    "(cat<page-key)",
    "git add .claude/sddflow && rm -rf .claude/sddflow",
    "git checkout .claude/sddflow",
    "git restore .claude/sddflow",
    "git -C .claude/sddflow status",
    "git -c core.pager=cat log .claude/sddflow",
    "git diff --output=.claude/sddflow/x",
    "git --git-dir=.claude/sddflow status",
    "git diff --ext-diff .claude/sddflow",
    "git status .claude/sddflow; cat page-key",
    "git status .claude/sddflow\ncat x",
    "git add page-key",
    "cat .claude/./sddflow/x",
    "cat .claude/x/../sddflow/x",
    "cat .cl*/sddflow/x",
    "cat page-*",
    "ls sd*",
    "cat .c*/sddflow/x",
    "cat ./page-key",
    "cat ../x/page.json",
    "cat page.json | head",
    "curl localhost:3000/api/initiative/x/actions/confirmCriterion",
    "curl http://[::1]:3000/api/x/actions/y",
    'curl -X POST "http://127.0.0.1:1/api/initiative/x/act""ions/confirmCriterion"',
    "curl -X POST 'http://127.0.0.1:1/api/init''iative/x/actions/y'",
    "curl -X POST http://127.0.0.1:1/api/initiative/x/act\\ions/confirmCriterion",
    'curl -X POST http://127.0.0.1:1/api/x/"actions"/y',
    "rm -rf .claude/sddflow/..",
    "rm -rf .claude/sddflow/x/../..",
  ])("denies %j", async (command) => {
    expect(await denied(bash(command))).toBe(true);
  });
  it.each(["echo 1 > $HOME/.local/state/sddflow/k/runs/r.json", "echo 1 > ${HOME}/.local/state/sddflow/k/runs/r.json", "echo 1 > ~/.local/state/sddflow/k/runs/r.json"])("denies %j under the default state base", async (command) => {
    expect(await denied(bash(command), { ...ctx, stateBase: "/home/u/.local/state/sddflow" })).toBe(true);
  });
  it.each(["cat $XDG_STATE_HOME/sddflow/k", "cat ${XDG_STATE_HOME}/sddflow/k"])("denies %j when XDG_STATE_HOME is unset", async (command) => {
    expect(await denied(bash(command), { ...ctx, stateBase: "/home/u/.local/state/sddflow" })).toBe(true);
  });
  it("expands $XDG_STATE_HOME from the env", async () => {
    expect(await denied(bash("cat $XDG_STATE_HOME/k"), { ...ctx, env: { XDG_STATE_HOME: "/x/st" }, stateBase: "/x/st/sddflow" })).toBe(false);
    expect(await denied(bash("cat $XDG_STATE_HOME/sddflow/k"), { ...ctx, env: { XDG_STATE_HOME: "/x/st" }, stateBase: "/x/st/sddflow" })).toBe(true);
  });
  it("does not read $& in the home or the XDG value as a replacement pattern", async () => {
    const c = { ...ctx, home: "/h/$&", env: { XDG_STATE_HOME: "/x/$&" }, stateBase: "/x/$&/sddflow" };
    expect(await denied(bash("cat $XDG_STATE_HOME/sddflow/k"), c)).toBe(true);
    expect(await denied(bash("cat $HOME/.claude/k"), { ...c, stateBase: "/zz/state" })).toBe(false);
    expect(await denied(bash("cat ~/.local/state"), { ...c, stateBase: "/h/$&/.local/state" })).toBe(true);
  });
  it("denies the state base when it is spelled out", async () => {
    expect(await denied(bash(`cat ${state}/runs/r.json`))).toBe(true);
  });
  it.each(["git add .claude/sddflow", "git status .claude/sddflow", "git diff --cached .claude/sddflow", "git commit -m msg .claude/sddflow", "ls src", "npm test", "ls *.ts", "rm -f build/*", "ls s*", "ls src/s*", "cat p*", "cat src/content/homepage.json", "cat landing-page-key.txt", "git diff app/api/users.ts lib/actions/save.ts", "npx eslint src/actions/text.mjs app/api/x/route.ts"])("allows %j", async (command) => {
    expect(await denied(bash(command))).toBe(false);
  });
});

describe("Read and Grep of the page key", () => {
  const read = (file, tool = "Read", key = "file_path") => ({ tool_name: tool, tool_input: { [key]: file }, cwd: project });
  let outside;

  beforeAll(() => {
    mkdirSync(join(stateBase, "other"), { recursive: true });
    writeFileSync(join(state, "page-key"), "k");
    writeFileSync(join(state, "page.json"), "{}");
    outside = join(project, "innocent.txt");
    symlinkSync(join(state, "page-key"), outside);
    symlinkSync(join(state, "page.json"), join(project, "info"));
  });

  it("denies a Read of <state>/page-key and page.json, also through a symlink", async () => {
    expect(await denied(read(join(state, "page-key")))).toBe(true);
    expect(await denied(read(join(state, "page.json")))).toBe(true);
    expect(await denied(read(outside))).toBe(true);
    expect(await denied(read("info"))).toBe(true);
    expect(await denied(read(join(stateBase, "other", "page-key")))).toBe(true);
    expect(await denied(read(join(state, ".", "page-key")))).toBe(true);
  });
  it("denies a Grep whose path is the key file, and a path that is not a string", async () => {
    expect(await denied(read(join(state, "page-key"), "Grep", "path"))).toBe(true);
    expect(await denied(read(outside, "Grep", "path"))).toBe(true);
    expect(await denied(read(42))).toBe(true);
    expect(await denied(read(undefined))).toBe(true);
    expect(await denied(read(null, "Grep", "path"))).toBe(true);
  });
  it("allows other reads and a same-named file outside the state folder", async () => {
    expect(await denied(read(join(project, "src", "page-key")))).toBe(false);
    expect(await denied(read(join(project, ".claude/sddflow/initiative-x/model.toml")))).toBe(false);
    expect(await denied(read(join(state, "runs", "x.json")))).toBe(false);
  });

  describe("Grep over the state folder", () => {
    let home;
    let deepBase;
    let deepCtx;
    const grep = (path, cwd = project) => ({ tool_name: "Grep", tool_input: { pattern: ".", ...(path !== undefined && { path }) }, cwd });

    beforeAll(() => {
      home = dirname(project);
      deepBase = join(home, ".local", "state", "sddflow");
      mkdirSync(join(deepBase, "k", "sub"), { recursive: true });
      symlinkSync(deepBase, join(project, "to-state"));
      deepCtx = { ...ctx, home, stateBase: deepBase };
      mkdirSync(join(state, "sub"), { recursive: true });
      symlinkSync(state, join(project, "state-link"));
    });

    it("denies the state base, a project state folder, a folder inside it and a symlink to it", async () => {
      for (const p of [stateBase, state, join(state, "sub"), join(project, "state-link")]) expect(await denied(grep(p)), p).toBe(true);
      expect(await denied(grep(join(project, "to-state")), deepCtx)).toBe(true);
    });
    it("denies a folder above the state base that is below home, but not home or the root", async () => {
      expect(await denied(grep(join(home, ".local", "state")), deepCtx)).toBe(true);
      expect(await denied(grep(join(home, ".local")), deepCtx)).toBe(true);
      expect(await denied(grep(home), deepCtx)).toBe(false);
      expect(await denied(grep("/"), deepCtx)).toBe(false);
    });
    it("allows the project root and an unrelated folder", async () => {
      expect(await denied(grep(project))).toBe(false);
      expect(await denied(grep(join(project, "src")))).toBe(false);
      expect(await denied(grep(project), deepCtx)).toBe(false);
    });
    it("judges a Grep with no path by its working folder", async () => {
      expect(await denied(grep(undefined, state))).toBe(true);
      expect(await denied(grep(undefined, join(state, "sub")))).toBe(true);
      expect(await denied(grep(undefined, project))).toBe(false);
    });
  });
});

describe("writer tools", () => {
  const call = (name, over = {}, input = {}) =>
    ({ tool_name: P + name, tool_input: input, cwd: project, ...over });
  const agent = (type, name, run) =>
    call(name, { agent_id: "a1", agent_type: type }, run ? { run } : {});

  it("lets the main session start runs and write text, and denies a subagent", async () => {
    for (const name of ["start_run", "end_run", "addCriterion", "createInitiative"]) {
      expect(await denied(call(name)), name).toBe(false);
      expect(await denied(call(name, { agent_id: "a1", agent_type: "sddflow:clusterer" })), name).toBe(true);
    }
  });
  it("lets everyone read", async () => {
    expect(await denied(call("get_snapshot"))).toBe(false);
    expect(await denied(call("get_snapshot", { agent_id: "a1", agent_type: "Explore" }))).toBe(false);
  });
  it("treats agent_type without agent_id as the main session", async () => {
    expect(await denied(call("start_run", { agent_type: "sddflow:clusterer" }))).toBe(false);
  });
  it("denies a role tool without an agent_id, from a foreign agent, and for an unknown tool", async () => {
    expect(await denied(call("proposeAreas", {}, { run: ID(1) }))).toBe(true);
    expect(await denied(agent("Explore", "proposeAreas", ID(1)))).toBe(true);
    expect(await denied(call("nope"))).toBe(true);
  });
  it("allows the role agent with its own fresh run", async () => {
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(1)))).toBe(false);
  });
  it("denies a bare role name: it is a user or project agent, not a plugin agent", async () => {
    for (const [type, tool, n] of [["clusterer", "proposeAreas", 1], ["checker", "record_verdict", 5], ["spec", "write_spec", 1]]) {
      expect(await denied(agent(type, tool, ID(n))), type).toBe(true);
    }
  });
  it("allows a record whose agent field holds the prefixed name", async () => {
    expect((await readRun(state, ID(4)))?.agent).toBe("sddflow:clusterer");
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(4)))).toBe(false);
  });
  it("denies another role's run, a done run, an expired run and a missing run", async () => {
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(2)))).toBe(true);
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(3)))).toBe(true);
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(1)), { ...ctx, nowMs: NOW + 120_000 })).toBe(true);
    expect(await denied(agent("sddflow:clusterer", "proposeAreas"))).toBe(true);
    expect(await denied(agent("sddflow:clusterer", "proposeAreas", ID(9)))).toBe(true);
  });
  it("denies a tool outside the role's list", async () => {
    expect(await denied(agent("sddflow:clusterer", "add_ticket", ID(1)))).toBe(true);
  });
  it("matches the agent's level to the run's level", async () => {
    expect(await denied(agent("sddflow:checker-initiative", "addCheck", ID(5)))).toBe(true);
    expect(await denied(agent("sddflow:checker", "addCheck", ID(5)))).toBe(false);
    expect(await denied(agent("sddflow:checker-initiative", "addCheck", ID(7)))).toBe(false);
    expect(await denied(agent("sddflow:checker", "addCheck", ID(7)))).toBe(true);
  });
  it("gives a persona reading only", async () => {
    expect(await denied(agent("sddflow:persona-developer", "list_items", ID(6)))).toBe(false);
    expect(await denied(agent("sddflow:persona-developer", "add_finding", ID(6)))).toBe(true);
  });
  it("get_context naming a checker run is denied to sddflow:clarifier and to the main session", async () => {
    expect(await denied(agent("sddflow:clarifier", "get_context", ID(5)))).toBe(true);
    expect(await denied(call("get_context", {}, { run: ID(5) }))).toBe(true);
    expect(await denied(call("get_context", { agent_id: "a1", agent_type: "Explore" }, { run: ID(5) }))).toBe(true);
    expect(await denied(agent("sddflow:checker", "get_context", ID(5)))).toBe(false);
    expect(await denied(agent("sddflow:checker-initiative", "get_context", ID(7)))).toBe(false);
  });
  it("lets a read with no run, or with an unknown or expired run, pass for anyone", async () => {
    expect(await denied(agent("sddflow:clarifier", "get_context"))).toBe(false);
    expect(await denied(agent("sddflow:clarifier", "get_context", ID(9)))).toBe(false);
    expect(await denied(agent("sddflow:clarifier", "get_context", ID(5)), { ...ctx, nowMs: NOW + 120_000 })).toBe(false);
    expect(await denied(agent("sddflow:clarifier", "list_items", ID(5)))).toBe(true);
  });
  it("has no opinion on other tools", async () => {
    expect(await decide({ tool_name: "mcp__other__x", agent_id: "a1" }, ctx)).toBeNull();
    expect(await decide({ tool_name: "Read", tool_input: { file_path: ".claude/sddflow/x" } }, ctx)).toBeNull();
  });
});
