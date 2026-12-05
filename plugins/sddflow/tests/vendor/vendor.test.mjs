import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "../helpers/expect.mjs";
import { parse, stringify } from "../../src/vendor/smol-toml/index.js";
import { copyList } from "../../tools/vendor-deps.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "../..");

describe("vendored smol-toml", () => {
  it("ships the license text", () => {
    expect(readFileSync(join(root, "src/vendor/smol-toml/LICENSE"), "utf8")).toContain(
      "Redistribution and use in source and binary forms",
    );
    expect(readFileSync(join(root, "src/vendor/smol-toml/VERSION"), "utf8").trim()).toBe("smol-toml 1.9.1 BSD-3-Clause");
  });

  it("the vendored smol-toml round-trips", () => {
    const input = { a: "x", b: [1, 2] };
    expect(parse(stringify(input))).toEqual(input);
  });

  it.skipIf(!existsSync(join(root, "node_modules/smol-toml")))("is byte-equal to the installed package", () => {
    const list = copyList();
    // LICENSE and the .js files; the copy ships no .d.ts.
    expect(list.length).toBeGreaterThan(9);
    expect(list.filter(({ to }) => to.endsWith(".d.ts"))).toEqual([]);
    for (const { from, to } of list) {
      expect(readFileSync(to).equals(readFileSync(from)), to).toBe(true);
    }
  });
});
