import { describe, expect, it } from "../helpers/expect.mjs";
import { dumpTables, parseToml } from "../../src/store/toml.mjs";

// Golden strings produced by the plugin's tomlw.dumps.
const GOLDEN =
  '[[t]]\ntitle = "say \\"hi\\"\\nline2\\ttab é ✓"\nn-k = "x\\u0001\\u007f\\\\"\ndone = true\n"k y" = "a"\n\n[[t]]\ntitle = "b"\ndone = false\n"" = "e"\n';

describe("toml", () => {
  it("dumpTables output equals the plugin's tomlw output for strings with quotes, newlines and unicode", () => {
    const out = dumpTables("t", [
      { title: 'say "hi"\nline2\ttab é ✓', "n-k": "x\u0001\u007f\\", done: true, "k y": "a" },
      { title: "b", done: false, "": "e" },
    ]);
    expect(out).toBe(GOLDEN);
  });

  it("dumpTables of no rows matches the plugin", () => {
    expect(dumpTables("t", [])).toBe("t = []\n");
  });

  it("round-trips through parseToml", () => {
    const rows = [{ title: 'q"\n\\', n: 3, ok: true }];
    expect(parseToml(dumpTables("t", rows))).toEqual({ t: rows });
  });
});

describe("toml string arrays", () => {
  it("dumpTables writes a string array like the plugin and parseToml reads it back", () => {
    const out = dumpTables("t", [{ a: ["x", 'y"z'], b: [] }]);
    expect(out).toBe('[[t]]\na = ["x", "y\\"z"]\nb = []\n');
    expect(parseToml(out)).toEqual({ t: [{ a: ["x", 'y"z'], b: [] }] });
  });
});
