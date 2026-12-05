import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { WRITER_PREFIX } from "../../src/roles/names.mjs";

const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "..", "..", "hooks/hooks.json"), "utf8"));
const groups = config.hooks.PreToolUse;

describe("hooks/hooks.json", () => {
  it("has exactly the path, Bash, Read and Grep group and the writer-tool group", () => {
    expect(Object.keys(config.hooks)).toEqual(["PreToolUse"]);
    expect(groups.map((g) => g.matcher)).toEqual(["Write|Edit|MultiEdit|NotebookEdit|Bash|Read|Grep", `${WRITER_PREFIX}.*`]);
  });
  it("blocks on failure for the writer group only", () => {
    expect(groups[1].onFailure).toBe("block");
    expect(groups[0].onFailure).toBeUndefined();
  });
  it("runs guard.ts with node through args", () => {
    for (const g of groups) {
      expect(g.hooks).toEqual([{ type: "command", command: "node", args: ["${CLAUDE_PLUGIN_ROOT}/src/hook/guard.mjs"] }]);
    }
  });
});
