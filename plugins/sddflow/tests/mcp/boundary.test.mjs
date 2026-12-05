import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { importClosure } from "../../tools/plain-node.mjs";

const root = resolve(import.meta.dirname, "..", "..");

describe("the writer's module graph", () => {
  const server = importClosure(root, "src/mcp/server.mjs");

  it("reaches the text actions", () => {
    expect(server).toContain("src/actions/text.mjs");
    expect(server).toContain("src/actions/runs.mjs");
  });
  it("never reaches sign-offs or the page", () => {
    expect(server.filter((f) => f.endsWith("src/actions/signoff.mjs"))).toEqual([]);
    expect(server.filter((f) => /^src\/page\//.test(f))).toEqual([]);
  });
  it("keeps the queue and the watcher away from the actions", () => {
    for (const entry of ["src/state/queue.mjs", "src/state/watch.mjs"]) {
      expect(importClosure(root, entry).filter((f) => f.startsWith("src/actions/")), entry).toEqual([]);
    }
  });
});

describe("the write guard's module graph", () => {
  const guard = importClosure(root, "src/hook/guard.mjs");

  it("holds the policy and the state and role modules it reads", () => {
    for (const f of ["src/hook/policy.mjs", "src/state/paths.mjs", "src/state/records.mjs", "src/roles/names.mjs", "src/roles/roles.mjs"]) {
      expect(guard).toContain(f);
    }
  });
  it("reaches no store module but fsx and scope, and no actions or page", () => {
    expect(guard.filter((f) => f.startsWith("src/store/") && !["src/store/fsx.mjs", "src/store/scope.mjs"].includes(f))).toEqual([]);
    expect(guard.filter((f) => /^(src\/actions|src\/page)(\/|$)/.test(f))).toEqual([]);
  });
});

describe("importClosure", () => {
  const tree = mkdtempSync(join(tmpdir(), "closure-"));
  mkdirSync(join(tree, "sub"));
  writeFileSync(join(tree, "a.mjs"), 'import { T } from "./sub/b.mjs";\nimport { readFile } from "node:fs";\nexport const a = 1;\n');
  writeFileSync(join(tree, "sub", "b.mjs"), 'export { U } from "../c.mjs";\nimport { a } from "../a.mjs";\n');
  writeFileSync(join(tree, "c.mjs"), "export const U = 1;\n");
  writeFileSync(join(tree, "d.mjs"), 'import "./missing.mjs";\n');

  it("follows imports and re-exports, ends on a cycle, and skips node:", () => {
    expect(importClosure(tree, "a.mjs")).toEqual(["a.mjs", "c.mjs", "sub/b.mjs"]);
  });
  it("throws on a relative specifier that is not a file", () => {
    expect(() => importClosure(tree, "d.mjs")).toThrow("missing.mjs");
  });
});
