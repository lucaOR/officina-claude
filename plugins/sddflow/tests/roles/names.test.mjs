import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { buildReadTools, buildTools } from "../../src/roles/tools.mjs";
import { CONTROL_TOOLS, PROPOSAL_TOOLS, READ_TOOLS, ROLE_TOOLS, TEXT_TOOLS, WRITER_PREFIX, toolClass } from "../../src/roles/names.mjs";
import { TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../../src/actions/text.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";

const dir = async () => {
  const d = await mkdtemp(join(tmpdir(), "names-"));
  await writeFile(join(d, ".memlog.md"), "");
  return d;
};

describe("tool-name table", () => {
  it("ROLE_TOOLS lists exactly the tools buildTools builds, per role", async () => {
    const tools = buildTools({ initDir: await dir() });
    for (const role of Object.keys(tools)) {
      expect(new Set(tools[role].map((t) => t.name)), role).toEqual(new Set(ROLE_TOOLS[role]));
    }
    expect(Object.keys(ROLE_TOOLS).sort()).toEqual([...Object.keys(tools), "persona"].sort());
  });

  it("the persona list is the read tools", async () => {
    expect(buildReadTools(await dir()).map((t) => t.name)).toEqual(ROLE_TOOLS.persona);
  });

  it("TEXT_TOOLS is the TEXT_ACTIONS keys, the writer-only three and createInitiative", () => {
    expect(new Set(TEXT_TOOLS)).toEqual(new Set([...Object.keys(TEXT_ACTIONS), ...Object.keys(WRITER_ONLY_ACTIONS), "createInitiative"]));
    expect(TEXT_TOOLS).toEqual(expect.arrayContaining(["editBrief", "addBriefNote", "renameInitiative"]));
  });

  it("no name has two classes, and a role name that is also a read name is read", () => {
    const roleNames = new Set(Object.values(ROLE_TOOLS).flat());
    const classes = [new Set(READ_TOOLS), new Set(CONTROL_TOOLS), new Set(TEXT_TOOLS), roleNames];
    const all = [...READ_TOOLS, ...CONTROL_TOOLS, ...TEXT_TOOLS, ...roleNames];
    for (const n of new Set(all)) {
      const inClasses = classes.filter((c) => c.has(n));
      const allowed = inClasses.length === 1 || (inClasses.length === 2 && inClasses[0] === classes[0] && inClasses[1] === roleNames);
      expect(allowed, n).toBe(true);
      if (READ_TOOLS.includes(n)) expect(toolClass(n), n).toBe("read");
    }
    for (const n of PROPOSAL_TOOLS) expect(toolClass(n)).toBe("role");
    expect(toolClass("add_finding")).toBe("role");
    expect(toolClass("editBrief")).toBe("text");
    expect(toolClass("start_run")).toBe("control");
  });

  it("no sign-off or view action is a writer tool", () => {
    const offered = new Set([...TEXT_TOOLS, ...Object.values(ROLE_TOOLS).flat(), ...READ_TOOLS]);
    for (const k of [...Object.keys(SIGNOFF_ACTIONS), ...Object.keys(VIEW_ACTIONS)]) expect(offered.has(k), k).toBe(false);
  });

  it("an unknown name has no class, and the prefix is the plugin's writer server", () => {
    expect(toolClass("nope")).toBeNull();
    expect(WRITER_PREFIX).toBe("mcp__plugin_sddflow_writer__");
  });
});
