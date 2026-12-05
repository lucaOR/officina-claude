import { resolve } from "node:path";
import { describe, expect, it } from "../../helpers/expect.mjs";
import { browserClosure } from "../../../tools/plain-node.mjs";
import { serveStatic } from "../../../src/page/static.mjs";

describe("the page's modules as the browser asks for them", () => {
  it("serves every module the page imports as JavaScript", async () => {
    const src = resolve(import.meta.dirname, "../../../src");
    const closure = browserClosure("src/page/web/main.mjs", resolve(src, ".."));
    expect(closure.length).toBeGreaterThan(1);
    for (const rel of closure) {
      const path = rel.startsWith("src/page/web/") ? `/web/${rel.slice("src/page/web/".length)}` : `/core/${rel.slice("src/core/".length)}`;
      const r = await serveStatic(path, src);
      expect(r?.status, rel).toBe(200);
      expect(r?.headers.get("content-type"), rel).toBe("text/javascript; charset=utf-8");
    }
  });
});
