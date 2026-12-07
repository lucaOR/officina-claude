import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "./helpers/expect.mjs";
import { PLAIN_NODE_EXCLUDE, PLAIN_NODE_FOLDERS, isBare, listModules, specifiers } from "../tools/plain-node.mjs";

const repoRoot = resolve(import.meta.dirname, "..");

describe("specifiers", () => {
  it("finds static, re-export, side-effect, dynamic and require specifiers", () => {
    const source =
      'import a from "./a.mjs"; export * from "../b.mjs"; import "node:fs"; await import("left-pad"); require("yaml")';
    expect(specifiers(source)).toEqual(["./a.mjs", "../b.mjs", "node:fs", "left-pad", "yaml"]);
  });

  it("ignores imports inside comments", () => {
    expect(specifiers('// import x from "left-pad"')).toEqual([]);
    expect(specifiers("/* import y from 'yaml' */")).toEqual([]);
  });

  it("does not take // inside a string for a comment", () => {
    expect(specifiers('const u = "http://x"; import("left-pad")')).toEqual(["left-pad"]);
  });

  it("reads a regex after a keyword as a regex, so a quote inside it does not open a string", () => {
    expect(specifiers("const f = (x) => { return /'/.test(x); }; import(\"left-pad\")")).toEqual(["left-pad"]);
    expect(specifiers("const t = typeof /\"/; import(\"yaml\")")).toEqual(["yaml"]);
  });

  it("still reads a slash after a property named like a keyword as division", () => {
    expect(specifiers("const r = a.return / 2; import('yaml') // it's")).toEqual(["yaml"]);
  });

  it("reads a multi-line import list", () => {
    expect(specifiers('import type {\n  A,\n  B,\n} from "left-pad";')).toEqual(["left-pad"]);
  });
});

describe("isBare", () => {
  it("is true for packages and for built-ins without node:", () => {
    expect(isBare("left-pad")).toBe(true);
    expect(isBare("@scope/p")).toBe(true);
    expect(isBare("fs")).toBe(true);
  });

  it("is false for node: and relative specifiers", () => {
    expect(isBare("node:fs")).toBe(false);
    expect(isBare("./x.mjs")).toBe(false);
    expect(isBare("../y.js")).toBe(false);
  });
});

describe("plain-Node folders", () => {
  const modules = listModules(repoRoot);

  it("names src/roles", () => {
    expect(PLAIN_NODE_FOLDERS).toContain("src/roles");
    expect(modules).toContain("src/roles/roles.mjs");
  });

  it("throws when a top-level folder is missing", () => {
    const root = mkdtempSync(resolve(tmpdir(), "plain-node-"));
    try {
      for (const folder of PLAIN_NODE_FOLDERS.filter((f) => f !== "src/core")) mkdirSync(resolve(root, folder), { recursive: true });
      expect(() => listModules(root)).toThrow(/src[\\/]core/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("lists modules", () => {
    expect(modules).toContain("src/store/snapshot.mjs");
    expect(modules.length).toBeGreaterThan(0);
  });

  it("walks src/page but not the browser folder under it", () => {
    expect(PLAIN_NODE_FOLDERS).toContain("src/page");
    expect(PLAIN_NODE_EXCLUDE).toEqual(["src/page/web"]);
    expect(modules).toContain("src/page/handlers.mjs");
    expect(modules.filter((m) => m.startsWith("src/page/web/"))).toEqual([]);
  });

  it("skips an excluded folder however deep its files are, and only that one", () => {
    const root = mkdtempSync(resolve(tmpdir(), "plain-node-"));
    try {
      for (const folder of PLAIN_NODE_FOLDERS) mkdirSync(resolve(root, folder), { recursive: true });
      mkdirSync(resolve(root, "src/page/web/logic"), { recursive: true });
      mkdirSync(resolve(root, "src/page/other"), { recursive: true });
      writeFileSync(resolve(root, "src/page/a.mjs"), "export const a = 1;\n");
      writeFileSync(resolve(root, "src/page/other/b.mjs"), "export const b = 1;\n");
      writeFileSync(resolve(root, "src/page/web/logic/c.mjs"), "export const c = 1;\n");
      expect(listModules(root)).toEqual(["src/page/a.mjs", "src/page/other/b.mjs"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("no module in a plain-Node folder imports a bare package", () => {
    const offenders = modules.flatMap((file) =>
      specifiers(readFileSync(resolve(repoRoot, file), "utf8"))
        .filter(isBare)
        .map((spec) => `${file}: ${spec}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every relative import names an existing .mjs or .js file", () => {
    const problems = [];
    for (const file of modules) {
      const relative = specifiers(readFileSync(resolve(repoRoot, file), "utf8")).filter(
        (spec) => spec.startsWith("./") || spec.startsWith("../"),
      );
      for (const spec of relative) {
        if (!/\.(?:mjs|js)$/.test(spec) || !existsSync(resolve(repoRoot, dirname(file), spec))) {
          problems.push(`${file}: ${spec}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("loads every module on plain node from a copy with no node_modules", () => {
    const out = execFileSync(process.execPath, ["tools/smoke-plain-node.mjs"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(out).toMatch(/^smoke ok: \d+ modules/);
  });
});
