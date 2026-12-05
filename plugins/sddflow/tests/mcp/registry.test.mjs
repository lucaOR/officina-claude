import { describe, expect, it } from "../helpers/expect.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";
import { buildRegistry, toolDefs } from "../../src/mcp/registry.mjs";
import { CONTROL_TOOLS, READ_TOOLS, ROLE_TOOLS, TEXT_TOOLS, toolClass } from "../../src/roles/names.mjs";
import { makeProject } from "./fixture.mjs";

const FORBIDDEN = /^(confirm|mark|accept|close|remove|link|unlink|start|end|log)[A-Z]|^(rule|defer|setUnknown|writeSpec|acceptSplit)$/;

describe("buildRegistry", async () => {
  const { ctx } = await makeProject();
  const registry = buildRegistry(ctx);
  const names = registry.map((t) => t.name);

  it("registers every name once, with the class names.ts gives it", () => {
    expect(new Set(names).size).toBe(names.length);
    for (const t of registry) expect(toolClass(t.name), t.name).toBe(t.class);
  });
  it("registers every read and text tool", () => {
    for (const n of [...READ_TOOLS, ...TEXT_TOOLS]) expect(names, n).toContain(n);
    for (const n of ["editBrief", "addBriefNote", "renameInitiative"]) expect(names).toContain(n);
  });
  it("registers every control and role tool exactly once, with the class names.ts gives it", () => {
    for (const n of new Set([...CONTROL_TOOLS, ...Object.values(ROLE_TOOLS).flat()])) {
      expect(names.filter((x) => x === n), n).toHaveLength(1);
      expect(registry.find((t) => t.name === n)?.class, n).toBe(toolClass(n));
    }
  });
  it("registers no sign-off or view action, and nothing that looks like one", () => {
    const banned = new Set([...Object.keys(SIGNOFF_ACTIONS), ...Object.keys(VIEW_ACTIONS)]);
    for (const n of names) {
      expect(banned.has(n), n).toBe(false);
      expect(FORBIDDEN.test(n), n).toBe(false);
    }
    expect(names).not.toContain("confirmCriterion");
  });
  it("gives every tool a JSON object schema and a description", () => {
    for (const t of registry) {
      expect(t.inputSchema.type, t.name).toBe("object");
      expect(t.description.length, t.name).toBeGreaterThan(0);
    }
  });
  it("toolDefs strips the class", () => {
    for (const d of toolDefs(registry)) expect(Object.keys(d).sort()).toEqual(["call", "description", "inputSchema", "name"]);
  });
});
