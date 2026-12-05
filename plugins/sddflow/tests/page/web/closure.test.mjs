import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "../../helpers/expect.mjs";
import { BROWSER_FOLDERS, browserClosure, specifiers } from "../../../tools/plain-node.mjs";

const repo = resolve(import.meta.dirname, "../../..");

describe("the browser's module graph", () => {
  const files = browserClosure("src/page/web/main.mjs", repo);

  it("reaches only files under src/page/web or src/core", () => {
    expect(files).toContain("src/page/web/main.mjs");
    expect(files).toContain("src/core/readiness.mjs");
    for (const f of files) expect(f.startsWith("src/page/web/") || f.startsWith("src/core/"), f).toBe(true);
  });

  it("imports no node: module and no package", () => {
    for (const f of files) for (const spec of specifiers(readFileSync(resolve(repo, f), "utf8"))) expect(spec.startsWith("./") || spec.startsWith("../"), `${f} imports ${spec}`).toBe(true);
  });

  it("writes every relative specifier with .mjs or .js and names a file that exists", () => {
    for (const f of files) {
      for (const spec of specifiers(readFileSync(resolve(repo, f), "utf8"))) {
        expect(/\.(?:mjs|js)$/.test(spec), `${f}: ${spec}`).toBe(true);
        expect(existsSync(resolve(repo, dirname(f), spec)), `${f}: ${spec}`).toBe(true);
      }
    }
  });

  it("covers every module of the browser folder that main.mjs needs, and none outside", () => {
    expect(BROWSER_FOLDERS).toEqual(["src/page/web"]);
    expect(files.filter((f) => f.startsWith("src/page/")).every((f) => f.startsWith("src/page/web/"))).toBe(true);
  });
});

describe("browserClosure on a scratch tree", () => {
  const withTree = (tree, run) => {
    const root = mkdtempSync(resolve(tmpdir(), "closure-"));
    try {
      for (const [path, text] of Object.entries(tree)) {
        mkdirSync(dirname(resolve(root, path)), { recursive: true });
        writeFileSync(resolve(root, path), text);
      }
      run(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("still sees an import after a regex literal that holds a quote", () => {
    withTree({
      "w/main.mjs": 'const q = /["\']/g;\nconst d = a / b; const r = x.replace(/\'/g, "");\nimport "./next.mjs";\n',
      "w/next.mjs": "export {};",
    }, (root) => expect(browserClosure("w/main.mjs", root)).toEqual(["w/main.mjs", "w/next.mjs"]));
  });

  it("sees an import after a URL string when an earlier regex holds a quote", () => {
    withTree({
      "w/main.mjs": 'const q = /"/;\nconst a = "a"; const v = "http://x"; import "./next.mjs";\n',
      "w/next.mjs": "export {};",
    }, (root) => expect(browserClosure("w/main.mjs", root)).toEqual(["w/main.mjs", "w/next.mjs"]));
  });

  it("follows a multi-line import and export * from", () => {
    withTree({
      "w/main.mjs": 'import {\n  A,\n  B,\n} from "./a.mjs";\nexport * from "./b.mjs";\n',
      "w/a.mjs": "export const A = 1; export const B = 2;",
      "w/b.mjs": 'import "../core/c.mjs";',
      "core/c.mjs": "export {};",
    }, (root) => expect(browserClosure("w/main.mjs", root)).toEqual(["core/c.mjs", "w/a.mjs", "w/b.mjs", "w/main.mjs"]));
  });

  it("does not take a division or a comment for a regex", () => {
    withTree({
      "w/main.mjs": 'const a = 4 / 2; // it\'s a "comment\nimport "./x.mjs"; const b = a / 2 / 1;\n',
      "w/x.mjs": "export {};",
    }, (root) => expect(browserClosure("w/main.mjs", root)).toEqual(["w/main.mjs", "w/x.mjs"]));
  });

  it("throws when a relative import names no file", () => {
    withTree({ "w/main.mjs": 'import "./gone.mjs";' }, (root) => expect(() => browserClosure("w/main.mjs", root)).toThrow(/gone/));
  });
});
