import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "../helpers/expect.mjs";
import { serveStatic } from "../../src/page/static.mjs";

const realSrc = resolve(import.meta.dirname, "../../src");
let root;
let outer;

beforeAll(() => {
  outer = realpathSync(mkdtempSync(join(tmpdir(), "static-")));
  root = join(outer, "src");
  mkdirSync(join(root, "page/web/sub"), { recursive: true });
  mkdirSync(join(root, "core"), { recursive: true });
  mkdirSync(join(root, "store"), { recursive: true });
  writeFileSync(join(root, "page/web/index.html"), "<p>hi</p>");
  writeFileSync(join(root, "page/web/a.css"), "a{}");
  writeFileSync(join(root, "page/web/f.woff2"), "w");
  writeFileSync(join(root, "page/web/sub/m.mjs"), "export const n = 1; // plain\n");
  writeFileSync(join(root, "page/web/notes.txt"), "x");
  writeFileSync(join(root, "core/c.mjs"), "export const c = (x) => x; // plain\n");
  writeFileSync(join(root, "core/c.js"), "x");
  writeFileSync(join(root, "store/fsx.mjs"), "secret");
  writeFileSync(join(outer, "package.json"), "{}");
  writeFileSync(join(outer, "secret.txt"), "s");
  symlinkSync(join(outer, "secret.txt"), join(root, "page/web/link.txt"));
  symlinkSync(join(outer, "secret.txt"), join(root, "page/web/link.css"));
  symlinkSync(root, join(root, "page/web/up"));
  symlinkSync(join(root, "store/fsx.mjs"), join(root, "core/viafsx.mjs"));
});
afterAll(() => rmSync(outer, { recursive: true, force: true }));

describe("serveStatic", () => {
  it("serves / and /index.html from page/web, with the CSP headers", async () => {
    for (const p of ["/", "/index.html"]) {
      const r = await serveStatic(p, root);
      expect(r?.status).toBe(200);
      expect(r?.headers.get("content-type")).toContain("text/html");
      expect(r?.headers.get("content-security-policy")).toBe("default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      expect(r?.headers.get("x-content-type-options")).toBe("nosniff");
      expect(r?.headers.get("cache-control")).toBe("no-store");
    }
  });

  it("serves css and woff2 with their types", async () => {
    expect((await serveStatic("/web/a.css", root))?.headers.get("content-type")).toContain("text/css");
    expect((await serveStatic("/web/f.woff2", root))?.headers.get("content-type")).toBe("font/woff2");
  });

  it("serves a .mjs file as text/javascript, byte for byte", async () => {
    for (const [p, file] of [["/web/sub/m.mjs", "page/web/sub/m.mjs"], ["/core/c.mjs", "core/c.mjs"]]) {
      const r = await serveStatic(p, root);
      expect(r?.status).toBe(200);
      expect(r?.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
      expect(Buffer.from((await r?.arrayBuffer()) ?? new ArrayBuffer(0))).toEqual(readFileSync(join(root, file)));
    }
  });

  it("serves the real src/core/labels.mjs", async () => {
    const r = await serveStatic("/core/labels.mjs", realSrc);
    expect(r?.status).toBe(200);
    const text = (await r?.text()) ?? "";
    expect(text).toContain("export");
    expect(text).toBe(readFileSync(join(realSrc, "core/labels.mjs"), "utf8"));
  });

  it("is 404 for a missing file, an unknown type, a non-.mjs core file and other prefixes", async () => {
    for (const p of ["/web/none.css", "/web/notes.txt", "/core/c.js", "/store/fsx.mjs", "/api/x", "/web/", "/web/sub", "/core/"]) {
      expect(await serveStatic(p, root), p).toBeNull();
    }
  });

  it("is 404 for every spelling of a path that leaves the two folders", async () => {
    for (const p of [
      "/web/../../package.json",
      "/web/../../../package.json",
      "/core/../store/fsx.mjs",
      "/core/%2e%2e/store/fsx.mjs",
      "/web/%2e%2e/%2e%2e/package.json",
      "/web/..%2f..%2fpackage.json",
      "/web/..%2F..%2F..%2Fpackage.json",
      "/core/..%2fstore%2ffsx.ts",
      "/core/..%2fstore%2ffsx.mjs",
      "/web/..\\..\\package.json",
      "/web/%5c..%5c..%5cpackage.json",
      "/web/a.css\0.png",
      "/web/a.css%00",
      "/web/sub//m.mjs",
      "/web/./a.css",
      "/web/%",
    ]) {
      expect(await serveStatic(p, root), JSON.stringify(p)).toBeNull();
    }
  });

  it("is 404 for a symlink out of the folder, a link back up the tree and a core link to another source folder", async () => {
    for (const p of ["/web/link.txt", "/web/link.css", "/web/up/store/fsx.mjs", "/core/viafsx.mjs"]) {
      expect(await serveStatic(p, root), p).toBeNull();
    }
  });
});
