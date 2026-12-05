import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { AGENTS, agentFor, REVIEW_INPUT, roleLevelRefusal, roleOfAgent } from "../../src/roles/roles.mjs";
import { PERSONAS } from "../../src/roles/personas.mjs";

const promptsDir = resolve(import.meta.dirname, "../../src/agent/prompts");

describe("roleLevelRefusal", () => {
  it("keeps the messages the actions use", () => {
    expect(roleLevelRefusal("verify", "initiative")).toBe("verify runs on an epic, not on the initiative");
    expect(roleLevelRefusal("splitter", "epic")).toBe("splitter runs on the initiative, not on an epic");
    expect(roleLevelRefusal("persona:developer", "epic")).toBe("Developer runs on the initiative, not on an epic");
    expect(roleLevelRefusal("checker", "epic")).toBeNull();
    expect(roleLevelRefusal("checker", "initiative")).toBeNull();
  });
});

describe("AGENTS", () => {
  it("has sixteen entries with unique names", () => {
    expect(AGENTS).toHaveLength(16);
    expect(new Set(AGENTS.map((a) => a.name)).size).toBe(16);
  });

  it("names the checker by level and the personas by id", () => {
    expect(agentFor("checker", "initiative")).toBe("checker-initiative");
    expect(agentFor("checker", "epic")).toBe("checker");
    expect(agentFor("splitter", "initiative")).toBe("splitter");
    expect(agentFor("persona:system-architect", "initiative")).toBe("persona-system-architect");
    expect(AGENTS.filter((a) => a.role.startsWith("persona:"))).toHaveLength(PERSONAS.length);
  });

  it("maps an agent name back to its role and level, with or without the plugin prefix", () => {
    expect(roleOfAgent("sddflow:checker-initiative")).toEqual({ role: "checker", level: "initiative" });
    expect(roleOfAgent("checker")).toEqual({ role: "checker", level: "epic" });
    expect(roleOfAgent("sddflow:tickets")).toEqual({ role: "tickets", level: "epic" });
    expect(roleOfAgent("Explore")).toBeNull();
    expect(roleOfAgent("other:checker")).toBeNull();
  });

  it("round-trips every entry through agentFor and roleOfAgent", () => {
    for (const a of AGENTS) {
      const r = roleOfAgent(a.name);
      expect(r.role).toBe(a.role);
      const level = a.level === "both" ? "epic" : a.level;
      expect(agentFor(a.role, level)).toBe(a.name);
    }
  });

  it("has a prompt file per agent and one sentence ending with the dispatch line", () => {
    for (const a of AGENTS) {
      expect(existsSync(resolve(promptsDir, `${a.name}.md`)), a.name).toBe(true);
      expect(a.description.endsWith(" Dispatched by the sddflow skill."), a.name).toBe(true);
    }
  });
});

describe("REVIEW_INPUT", () => {
  it("is the standing review instruction", () => {
    expect(REVIEW_INPUT).toMatch(/^Review the whole Brief/);
  });
});
