import { describe, expect, it } from "../helpers/expect.mjs";
import { bool, dflt, isOptional, list, nullable, num, oneOf, opt, parseInput, refine, schemaOf, shape, str } from "../../src/actions/check.mjs";
import { ActionError } from "../../src/actions/helpers.mjs";

function refusal(fn) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ActionError);
    expect((e).status).toBe(400);
    return e;
  }
  throw new Error("expected a refusal");
}

describe("shape", () => {
  it.each([null, [], "x", 3, undefined, true])("refuses a body that is not an object: %j", (body) => {
    expect(refusal(() => parseInput(shape({}), body)).message).toMatch(/^input: /);
  });
  it("refuses a body that is not a plain object", () => {
    refusal(() => parseInput(shape({}), new Date()));
    refusal(() => parseInput(shape({}), new Map()));
  });
  it("refuses __proto__ and constructor as own keys and never copies them", () => {
    const s = shape({ a: opt(num()) });
    expect(refusal(() => parseInput(s, JSON.parse('{"__proto__":1}'))).message).toMatch(/unrecognized key/);
    expect(refusal(() => parseInput(s, { constructor: 1 })).message).toMatch(/unrecognized key/);
    const ok = parseInput(s, JSON.parse('{"a":1}'));
    expect(ok).toEqual({ a: 1 });
    expect(Object.getPrototypeOf(ok)).toBe(Object.prototype);
  });
  it("refuses an unknown key and names it", () => {
    expect(refusal(() => parseInput(shape({ a: str() }), { a: "x", b: 1 })).message).toBe("b: unrecognized key");
  });
  it("reads a missing key as undefined and ignores inherited properties", () => {
    const s = shape({ a: dflt(str(), "d"), b: opt(str()) });
    expect(parseInput(s, {})).toEqual({ a: "d" });
    const inherited = Object.create({ a: "from proto" });
    // not a plain object: refused rather than read through the prototype
    refusal(() => parseInput(s, inherited));
  });
  it("accepts a null-prototype object and prefixes nested paths", () => {
    const s = shape({ inner: shape({ n: num() }) });
    expect(parseInput(shape({ a: str() }), Object.assign(Object.create(null), { a: "x" }))).toEqual({ a: "x" });
    expect(refusal(() => parseInput(s, { inner: { n: "2" } })).message).toMatch(/^inner\.n: /);
  });
});

describe("shape with strip", () => {
  const s = shape({ a: str(), n: opt(num()) }, { strip: true });
  it("drops an unknown key instead of refusing it", () => {
    expect(parseInput(s, { a: "x", extra: 1 })).toEqual({ a: "x" });
  });
  it("drops an own __proto__ or constructor key and never copies it", () => {
    for (const json of ['{"a":"x","__proto__":{"polluted":1}}', '{"a":"x","constructor":1}']) {
      const out = parseInput(s, JSON.parse(json));
      expect(Object.keys(out)).toEqual(["a"]);
      expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
      expect(out.polluted).toBeUndefined();
    }
  });
  it("still refuses a wrong-typed known key, a missing one and a non-object", () => {
    expect(refusal(() => parseInput(s, { a: 1 })).message).toMatch(/^a: /);
    expect(refusal(() => parseInput(s, { a: "x", n: "2" })).message).toMatch(/^n: /);
    expect(refusal(() => parseInput(s, {})).message).toMatch(/^a: /);
    expect(refusal(() => parseInput(s, [])).message).toMatch(/^input: /);
  });
  it("strips at every nesting level that asks for it", () => {
    const nested = shape({ rows: list(shape({ k: str() }, { strip: true })) }, { strip: true });
    expect(parseInput(nested, { rows: [{ k: "v", z: 1 }], y: 2 })).toEqual({ rows: [{ k: "v" }] });
  });
});

describe("num", () => {
  it.each(["2", NaN, Infinity, -Infinity, null, undefined])("refuses %j", (v) => {
    refusal(() => parseInput(num(), v));
  });
  it("honors positive, min and int", () => {
    expect(parseInput(num({ positive: true }), 0.5)).toBe(0.5);
    refusal(() => parseInput(num({ positive: true }), 0));
    expect(parseInput(num({ min: 0 }), 0)).toBe(0);
    refusal(() => parseInput(num({ min: 0 }), -1));
    expect(parseInput(num({ int: true }), 3)).toBe(3);
    refusal(() => parseInput(num({ int: true }), 1.5));
  });
  it("int refuses unsafe integers", () => {
    refusal(() => parseInput(num({ int: true }), 1e300));
    refusal(() => parseInput(num({ int: true }), 2 ** 53));
    expect(parseInput(num({ int: true }), 2 ** 53 - 1)).toBe(2 ** 53 - 1);
  });
});

describe("bool", () => {
  it("accepts booleans only", () => {
    expect(parseInput(bool(), false)).toBe(false);
    expect(parseInput(bool(), true)).toBe(true);
    for (const v of ["true", 1, 0, null, undefined]) refusal(() => parseInput(bool(), v));
  });
});

describe("oneOf", () => {
  const c = oneOf(["story", "spike"]);
  it("accepts a listed value", () => {
    expect(parseInput(c, "spike")).toBe("spike");
  });
  it("refuses anything else, including inherited names", () => {
    for (const v of ["bug", "", 1, null, undefined, "toString"]) refusal(() => parseInput(c, v));
  });
});

describe("list", () => {
  it("refuses a non-list and wrong-typed items", () => {
    refusal(() => parseInput(list(str()), [1]));
    refusal(() => parseInput(list(str()), "C1"));
    refusal(() => parseInput(list(str()), { length: 0 }));
  });
  it("honors min and max", () => {
    const c = list(str(), { min: 1, max: 2 });
    refusal(() => parseInput(c, []));
    expect(parseInput(c, ["a", "b"])).toEqual(["a", "b"]);
    refusal(() => parseInput(c, ["a", "b", "c"]));
  });
  it("names the failing index in the path", () => {
    expect(refusal(() => parseInput(shape({ ids: list(str()) }), { ids: ["a", 2] })).message).toMatch(/^ids\.1: /);
  });
});

describe("str", () => {
  it("trims first and returns the trimmed value", () => {
    expect(parseInput(str({ trim: true, min: 1 }), "  a ")).toBe("a");
    refusal(() => parseInput(str({ trim: true, min: 1 }), "   "));
  });
  it("does not trim without the option", () => {
    expect(parseInput(str(), "  a ")).toBe("  a ");
  });
  it("refuses a non-string", () => {
    for (const v of [1, null, undefined, ["a"]]) refusal(() => parseInput(str(), v));
  });
  it("counts UTF-16 units for min and max", () => {
    expect(parseInput(str({ max: 2 }), "\u{1F600}")).toBe("\u{1F600}");
    refusal(() => parseInput(str({ max: 1 }), "\u{1F600}"));
  });
  it("refuses a multi-line string with oneLine", () => {
    refusal(() => parseInput(str({ oneLine: true }), "a\nb"));
    refusal(() => parseInput(str({ oneLine: true }), "a\rb"));
    expect(parseInput(str({ oneLine: true }), "ab")).toBe("ab");
  });
  it("uses the pattern message", () => {
    expect(refusal(() => parseInput(str({ pattern: [/^a$/, "not an a"] }), "b")).message).toBe("input: not an a");
  });
});

describe("opt, dflt and refine", () => {
  it("dflt fills undefined only", () => {
    expect(parseInput(dflt(str(), ""), undefined)).toBe("");
    expect(parseInput(dflt(str(), "x"), "y")).toBe("y");
    refusal(() => parseInput(dflt(str(), ""), 3));
    refusal(() => parseInput(dflt(str(), ""), null));
  });
  it("dflt gives each parse its own copy of an array default", () => {
    const c = dflt(list(str()), []);
    const a = parseInput(c, undefined);
    a.push("x");
    expect(parseInput(c, undefined)).toEqual([]);
    expect(parseInput(c, undefined)).not.toBe(parseInput(c, undefined));
  });
  it("opt passes undefined and refuses a wrong type", () => {
    expect(parseInput(opt(str()), undefined)).toBeUndefined();
    refusal(() => parseInput(opt(str()), 3));
    refusal(() => parseInput(opt(str()), null));
  });
  it("refine puts its message in the error", () => {
    const c = refine(num(), (n) => n % 2 === 0, "must be even");
    expect(parseInput(c, 4)).toBe(4);
    expect(refusal(() => parseInput(c, 3)).message).toBe("input: must be even");
  });
});

describe("error form", () => {
  it("is '<path>: <why>' with status 400", () => {
    const line = refine(str({ trim: true, min: 1 }), (s) => !/\n/.test(s), "title must be a single line");
    const e = refusal(() => parseInput(shape({ title: line }), { title: "a\nb" }));
    expect(e.message).toBe("title: title must be a single line");
    expect(e.status).toBe(400);
    expect(e.name).toBe("ActionError");
  });
});

describe("schemaOf and isOptional", () => {
  it("describes str, num, oneOf, list and nullable", () => {
    expect(schemaOf(str({ min: 1, max: 5 }))).toEqual({ type: "string", minLength: 1, maxLength: 5 });
    expect(schemaOf(str({ pattern: [/^A\d$/, "no"] }))).toEqual({ type: "string", pattern: "^A\\d$" });
    expect(schemaOf(num({ positive: true, int: true }))).toMatchObject({ type: "integer", exclusiveMinimum: 0 });
    expect(schemaOf(num({ min: 0 }))).toEqual({ type: "number", minimum: 0 });
    expect(schemaOf(bool())).toEqual({ type: "boolean" });
    expect(schemaOf(oneOf(["a", "b"]))).toMatchObject({ enum: ["a", "b"] });
    expect(schemaOf(list(str(), { max: 3 }))).toMatchObject({ type: "array", items: { type: "string" }, maxItems: 3 });
    expect(schemaOf(nullable(str()))).toMatchObject({ anyOf: expect.arrayContaining([{ type: "null" }]) });
  });
  it("nullable passes null and refuses a wrong type", () => {
    expect(parseInput(nullable(str()), null)).toBeNull();
    refusal(() => parseInput(nullable(str()), 1));
  });
  it("shape lists required keys and closes the object unless it strips", () => {
    const fields = { a: str(), b: opt(str()), c: dflt(num(), 1) };
    expect(schemaOf(shape(fields))).toMatchObject({ type: "object", required: ["a"], additionalProperties: false, properties: { c: { type: "number", default: 1 } } });
    expect(schemaOf(shape(fields, { strip: true }))).toMatchObject({ additionalProperties: true });
  });
  it("opt and dflt are optional, others are not, and refine keeps the inner schema", () => {
    expect(isOptional(opt(str()))).toBe(true);
    expect(isOptional(dflt(str(), "x"))).toBe(true);
    expect(isOptional(str())).toBe(false);
    expect(schemaOf(refine(str({ max: 4 }), () => true, "m"))).toEqual({ type: "string", maxLength: 4 });
    expect(isOptional(refine(opt(str()), () => true, "m"))).toBe(true);
  });
  it("a hand-written check has no schema", () => {
    expect(schemaOf((v) => v)).toBeUndefined();
  });
});
