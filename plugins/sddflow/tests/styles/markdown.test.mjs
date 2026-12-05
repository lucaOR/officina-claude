import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";

const css = readFileSync(join(import.meta.dirname, "../../src/page/web/styles/markdown.css"), "utf8");
/** The declarations of the first rule whose selector list contains this exact selector. */
function declarations(selector) {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(",").map((x) => x.trim()).includes(selector)) return m[2];
  }
  return undefined;
}

describe("markdown.css", () => {
  it("removes the paragraph gap inside a list item", () => {
    expect(declarations(".md li > p:first-child")).toMatch(/margin-top:\s*0/);
  });
  it("sizes fenced code like the display's prose, not smaller", () => {
    expect(declarations(".md pre code")).toMatch(/font-size:\s*inherit/);
  });
});
