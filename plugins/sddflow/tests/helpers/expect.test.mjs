// Tests for the vitest-style expect helper. Every matcher has a passing case and a failing case that
// must throw assert.AssertionError, plus the .not, .resolves and .rejects forms. The inventory this
// covers was measured from the reference tests (sddflow-app at 9ab1686), not taken from the spec.
import assert from "node:assert";
import { mock, test as nodeTest } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, formatTitle } from "./expect.mjs";

const helperUrl = new URL("./expect.mjs", import.meta.url).href;
const AE = assert.AssertionError;
const bad = (fn) => assert.throws(fn, AE);
const badAsync = (p) => assert.rejects(p, AE);
const group = (name, fn) => nodeTest(name, fn);

group("toBe uses Object.is", () => {
  expect(1).toBe(1);
  expect(NaN).toBe(NaN);
  bad(() => expect(0).toBe(-0));
  bad(() => expect({}).toBe({}));
  expect({}).not.toBe({});
  bad(() => expect(1).not.toBe(1));
});

group("toEqual is recursive and ignores undefined properties", () => {
  expect({ a: 1, b: undefined }).toEqual({ a: 1 });
  expect({ a: 1 }).toEqual({ a: 1, b: undefined });
  expect({ a: [1, { b: 2 }] }).toEqual({ a: [1, { b: 2 }] });
  bad(() => expect({ a: 1 }).toEqual({ a: 2 }));
  bad(() => expect([1, undefined]).toEqual([1]));
  bad(() => expect(0).toEqual(-0));
  bad(() => expect({ a: 1 }).toEqual({ a: 1, b: 2 }));
  expect(new Date(5)).toEqual(new Date(5));
  bad(() => expect(new Date(5)).toEqual(new Date(6)));
  expect(new Map([["a", { b: 1 }]])).toEqual(new Map([["a", { b: 1 }]]));
  bad(() => expect(new Map([["a", 1]])).toEqual(new Map([["a", 2]])));
  expect(new Set([1, 2])).toEqual(new Set([2, 1]));
  bad(() => expect(new Set([1])).toEqual(new Set([2])));
  expect(new Error("x")).toEqual(new Error("x"));
  bad(() => expect(new Error("x")).toEqual(new Error("y")));
  expect([1]).not.toEqual([2]);
  bad(() => expect([1]).not.toEqual([1]));
  const a = { n: 1 };
  a.self = a;
  const b = { n: 1 };
  b.self = b;
  expect(a).toEqual(b);
});

group("asymmetric matchers apply at any depth", () => {
  expect(["x", 3]).toEqual([expect.any(String), expect.any(Number)]);
  bad(() => expect(["x", "3"]).toEqual([expect.any(String), expect.any(Number)]));
  expect({ a: { b: [new Date()] } }).toEqual({ a: { b: [expect.any(Date)] } });
  expect(1).toEqual(expect.any(Number));
  expect(true).toEqual(expect.any(Boolean));
  expect(() => 1).toEqual(expect.any(Function));
  expect({}).toEqual(expect.any(Object));
  bad(() => expect(null).toEqual(expect.any(Array)));
  expect([1, 2, 3]).toEqual(expect.arrayContaining([3, 1]));
  bad(() => expect([1, 2]).toEqual(expect.arrayContaining([3])));
  bad(() => expect("12").toEqual(expect.arrayContaining(["1"])));
  expect([{ a: 1 }]).toEqual(expect.arrayContaining([{ a: 1 }]));
  expect({ a: 1, b: 2 }).toEqual(expect.objectContaining({ a: 1 }));
  expect({ x: { a: 1, b: 2 } }).toEqual({ x: expect.objectContaining({ b: 2 }) });
  bad(() => expect({ a: 1 }).toEqual(expect.objectContaining({ a: 2 })));
  bad(() => expect({ a: 1 }).toEqual(expect.objectContaining({ b: undefined })));
  expect("hello").toEqual(expect.stringContaining("ell"));
  bad(() => expect("hello").toEqual(expect.stringContaining("xyz")));
  bad(() => expect(5).toEqual(expect.stringContaining("5")));
  expect("hello").toEqual(expect.stringMatching(/^h.l/));
  expect("hello").toEqual(expect.stringMatching("ell"));
  bad(() => expect("hello").toEqual(expect.stringMatching(/^z/)));
  assert.throws(() => expect.stringContaining(1), /not a string/);
  assert.throws(() => expect.any(), TypeError);
});

group("toMatchObject checks a subset, arrays must have the same length", () => {
  expect({ a: 1, b: { c: 2, d: 3 } }).toMatchObject({ b: { c: 2 } });
  bad(() => expect({ a: 1, b: { c: 2 } }).toMatchObject({ b: { c: 3 } }));
  bad(() => expect({ a: 1 }).toMatchObject({ b: 1 }));
  bad(() => expect([1, 2]).toMatchObject([1]));
  expect([{ a: 1, b: 2 }]).toMatchObject([{ a: 1 }]);
  bad(() => expect([{ a: 1 }, { a: 2 }]).toMatchObject([{ a: 1 }]));
  expect({ a: [1, 2] }).toMatchObject({ a: [1, 2] });
  bad(() => expect({ a: [1, 2, 3] }).toMatchObject({ a: [1, 2] }));
  expect({ a: "x", n: 1 }).toMatchObject({ a: expect.any(String) });
  expect({ a: 1 }).not.toMatchObject({ a: 2 });
  bad(() => expect({ a: 1 }).not.toMatchObject({ a: 1 }));
  bad(() => expect(null).toMatchObject({ a: 1 }));
  bad(() => expect("str").toMatchObject({ length: 4 }));
  // An Error's message sits on the instance and its code on the prototype chain or the instance.
  expect(Object.assign(new Error("boom"), { status: 400 })).toMatchObject({ status: 400, message: "boom" });
  bad(() => expect(Object.assign(new Error("boom"), { status: 400 })).toMatchObject({ status: 500 }));
  expect(new Map([["a", 1]])).toMatchObject(new Map([["a", 1]]));
  bad(() => expect({ a: undefined }).toMatchObject({ a: 1 }));
});

group("toContain: arrays by ===, strings by substring, other iterables by element", () => {
  expect([1, 2, 3]).toContain(2);
  expect("abc").toContain("b");
  expect(new Set(["a"])).toContain("a");
  bad(() => expect([1, 2]).toContain(3));
  bad(() => expect("abc").toContain("z"));
  bad(() => expect([{ a: 1 }]).toContain({ a: 1 }));
  bad(() => expect([NaN]).toContain(NaN));
  bad(() => expect(new Set(["a"])).toContain("b"));
  expect([1]).not.toContain(2);
  bad(() => expect([1]).not.toContain(1));
  bad(() => expect("abc").not.toContain("a"));
  bad(() => expect(undefined).toContain("a"));
  bad(() => expect(undefined).not.toContain("a"));
});

group("toContainEqual compares elements deeply", () => {
  expect([{ a: 1 }, { b: 2 }]).toContainEqual({ b: 2 });
  expect([{ a: 1, c: undefined }]).toContainEqual({ a: 1 });
  bad(() => expect([{ a: 1 }]).toContainEqual({ a: 2 }));
  expect([{ a: 1 }]).not.toContainEqual({ a: 2 });
  bad(() => expect([{ a: 1 }]).not.toContainEqual({ a: 1 }));
});

group("toHaveLength reads length, or size for a Map or Set", () => {
  expect([1, 2]).toHaveLength(2);
  expect("abc").toHaveLength(3);
  expect(new Set([1])).toHaveLength(1);
  bad(() => expect([1]).toHaveLength(2));
  bad(() => expect({}).toHaveLength(0));
  bad(() => expect(null).toHaveLength(0));
  expect([1]).not.toHaveLength(2);
  bad(() => expect([1]).not.toHaveLength(1));
});

group("toMatch takes a RegExp or a substring and needs a string", () => {
  expect("abc").toMatch(/b/);
  expect("abc", "ctx").toMatch(/b/);
  expect("abc").toMatch("bc");
  bad(() => expect("abc").toMatch(/z/));
  bad(() => expect("abc").toMatch("z"));
  expect("abc").not.toMatch(/z/);
  bad(() => expect("abc").not.toMatch(/b/));
  assert.throws(() => expect(1).toMatch(/1/), TypeError);
  assert.throws(() => expect(1).not.toMatch(/1/), TypeError);
  const g = /b/g;
  expect("abc").toMatch(g);
  expect("abc").toMatch(g);
});

group("toBeNull, toBeUndefined and toBeDefined", () => {
  expect(null).toBeNull();
  bad(() => expect(undefined).toBeNull());
  bad(() => expect(0).toBeNull());
  expect(1).not.toBeNull();
  bad(() => expect(null).not.toBeNull());
  expect(undefined).toBeUndefined();
  bad(() => expect(null).toBeUndefined());
  expect(null).not.toBeUndefined();
  expect(null).toBeDefined();
  expect(0).toBeDefined();
  bad(() => expect(undefined).toBeDefined());
  expect(undefined).not.toBeDefined();
  bad(() => expect(1).not.toBeDefined());
});

group("number comparisons", () => {
  expect(2).toBeGreaterThan(1);
  bad(() => expect(1).toBeGreaterThan(1));
  expect(1).toBeGreaterThanOrEqual(1);
  bad(() => expect(0).toBeGreaterThanOrEqual(1));
  expect(1).toBeLessThan(2);
  bad(() => expect(2).toBeLessThan(2));
  expect(2).toBeLessThanOrEqual(2);
  bad(() => expect(3).toBeLessThanOrEqual(2));
  expect(2n).toBeGreaterThan(1n);
  bad(() => expect(NaN).toBeGreaterThan(0));
  bad(() => expect(NaN).toBeLessThanOrEqual(0));
  expect(1).not.toBeGreaterThan(1);
  bad(() => expect(2).not.toBeGreaterThan(1));
  assert.throws(() => expect("2").toBeGreaterThan(1), TypeError);
  assert.throws(() => expect(2).toBeLessThan("3"), TypeError);
});

group("toBeCloseTo defaults to two digits", () => {
  expect(0.1 + 0.2).toBeCloseTo(0.3);
  expect(21).toBeCloseTo(21, 5);
  expect(4.481).toBeCloseTo(4.48, 2);
  bad(() => expect(0.3).toBeCloseTo(0.31));
  bad(() => expect(4.4).toBeCloseTo(4.48, 2));
  bad(() => expect(1.00001).toBeCloseTo(1, 5));
  expect(Infinity).toBeCloseTo(Infinity);
  bad(() => expect(Infinity).toBeCloseTo(-Infinity));
  bad(() => expect(NaN).toBeCloseTo(NaN));
  expect(1).not.toBeCloseTo(2);
  bad(() => expect(1).not.toBeCloseTo(1));
});

group("toBeInstanceOf and toBeTypeOf", () => {
  expect(new RangeError("x")).toBeInstanceOf(Error);
  bad(() => expect({}).toBeInstanceOf(Error));
  expect({}).not.toBeInstanceOf(Error);
  bad(() => expect(new Error()).not.toBeInstanceOf(Error));
  bad(() => expect({}).toBeInstanceOf({}));
  expect("x").toBeTypeOf("string");
  expect(() => 1).toBeTypeOf("function");
  bad(() => expect(1).toBeTypeOf("string"));
  expect(null).toBeTypeOf("object");
  expect(1).not.toBeTypeOf("string");
  bad(() => expect("x").not.toBeTypeOf("string"));
});

group("toHaveProperty takes a key, a dotted path, an index path or an array", () => {
  expect({ a: 1 }).toHaveProperty("a");
  expect({ a: undefined }).toHaveProperty("a");
  expect({ a: { b: [10, { c: 3 }] } }).toHaveProperty("a.b[1].c", 3);
  expect({ a: { b: 1 } }).toHaveProperty(["a", "b"], 1);
  expect({ "a.b": 1 }).toHaveProperty("a.b", 1);
  expect({ "--bg": 1 }).toHaveProperty("--bg");
  expect({ a: { b: 1 } }).toHaveProperty("a", { b: 1 });
  expect([1, 2]).toHaveProperty("length", 2);
  bad(() => expect({ a: 1 }).toHaveProperty("b"));
  bad(() => expect({ a: 1 }).toHaveProperty("a", 2));
  bad(() => expect({ a: { b: 1 } }).toHaveProperty("a.c"));
  bad(() => expect({ a: null }).toHaveProperty("a.b"));
  bad(() => expect({ a: 1 }).toHaveProperty("b", undefined));
  expect({ a: 1 }).not.toHaveProperty("b");
  expect({ a: 1 }).not.toHaveProperty("a", 2);
  bad(() => expect({ a: 1 }).not.toHaveProperty("a"));
  assert.throws(() => expect(null).toHaveProperty("a"), TypeError);
});

group("toThrow accepts nothing, a string, a RegExp, an Error class or an Error instance", () => {
  const boom = () => {
    throw new RangeError("disk full");
  };
  expect(boom).toThrow();
  expect(boom).toThrow("disk");
  expect(boom).toThrow(/^disk f/);
  expect(boom).toThrow(RangeError);
  expect(boom).toThrow(Error);
  expect(boom).toThrow(new RangeError("disk full"));
  expect(boom).toThrow(expect.objectContaining({ message: "disk full" }));
  bad(() => expect(() => 1).toThrow());
  bad(() => expect(boom).toThrow("nope"));
  bad(() => expect(boom).toThrow(/nope/));
  bad(() => expect(boom).toThrow(TypeError));
  bad(() => expect(boom).toThrow(new RangeError("other")));
  bad(() => expect(boom).toThrow(new Error("disk full")));
  expect(() => 1).not.toThrow();
  expect(boom).not.toThrow("nope");
  expect(boom).not.toThrow(TypeError);
  bad(() => expect(boom).not.toThrow());
  bad(() => expect(boom).not.toThrow("disk"));
  bad(() => expect(boom).not.toThrow(RangeError));
  bad(() => expect(boom).not.toThrow(new RangeError("disk full")));
  expect(() => {
    throw "plain string";
  }).toThrow("plain");
  bad(() => expect(42).toThrow());
});

group("toHaveBeenCalled, ...Times and ...With read a node:test mock", () => {
  const fn = mock.fn();
  expect(fn).not.toHaveBeenCalled();
  bad(() => expect(fn).toHaveBeenCalled());
  fn("a", { b: 1 });
  expect(fn).toHaveBeenCalled();
  bad(() => expect(fn).not.toHaveBeenCalled());
  expect(fn).toHaveBeenCalledTimes(1);
  bad(() => expect(fn).toHaveBeenCalledTimes(2));
  expect(fn).toHaveBeenCalledWith("a", { b: 1, c: undefined });
  bad(() => expect(fn).toHaveBeenCalledWith("a"));
  bad(() => expect(fn).toHaveBeenCalledWith("a", { b: 2 }));
  expect(fn).not.toHaveBeenCalledWith("z");
  expect(fn).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ b: 1 }));
  const obj = { m: () => 1 };
  const spy = mock.method(obj, "m");
  expect(spy).not.toHaveBeenCalled();
  obj.m();
  expect(obj.m).toHaveBeenCalled();
  assert.throws(() => expect(() => {}).toHaveBeenCalled(), TypeError);
  assert.throws(() => expect(() => {}).not.toHaveBeenCalled(), TypeError);
});

group("a message goes in front of the failure text", () => {
  assert.throws(() => expect(1, "my context").toBe(2), /^AssertionError.*my context: expected 1 to be 2/s);
  assert.throws(() => expect([1], "my context").not.toContain(1), /my context/);
  expect("abc", "ctx").toMatch(/b/);
});

group(".resolves unwraps a fulfilled promise", async () => {
  await expect(Promise.resolve(1)).resolves.toBe(1);
  await expect(Promise.resolve({ a: 1, b: 2 })).resolves.toMatchObject({ a: 1 });
  await expect(Promise.resolve(undefined)).resolves.toBeUndefined();
  await expect(Promise.resolve(1)).resolves.toBeDefined();
  await expect(Promise.resolve(2)).resolves.not.toBe(1);
  await expect(Promise.resolve([1])).resolves.toEqual([1]);
  await badAsync(expect(Promise.resolve(1)).resolves.toBe(2));
  await badAsync(expect(Promise.resolve(1)).resolves.not.toBe(1));
  await badAsync(expect(Promise.reject(new Error("x"))).resolves.toBe(1));
  await assert.rejects(() => Promise.resolve().then(() => expect(1).resolves.toBe(1)), TypeError);
  await expect(Promise.resolve(1)).resolves.not.toThrow();
  await badAsync(expect(Promise.resolve(1)).resolves.toThrow());
});

group(".rejects unwraps a rejection and applies the same rules to its reason", async () => {
  await expect(Promise.reject(new Error("disk full"))).rejects.toThrow("disk full");
  await expect(Promise.reject(new Error("disk full"))).rejects.toThrow(/disk/);
  await expect(Promise.reject(new TypeError("x"))).rejects.toThrow(TypeError);
  await expect(Promise.reject(new Error("x"))).rejects.toThrow(new Error("x"));
  await expect(Promise.reject(new Error("x"))).rejects.toThrow();
  await expect(Promise.reject(Object.assign(new Error("x"), { status: 400 }))).rejects.toMatchObject({ status: 400 });
  await expect(Promise.reject(new RangeError("x"))).rejects.toBeInstanceOf(RangeError);
  await expect(Promise.reject(new Error("x"))).rejects.not.toBe(1);
  await expect(Promise.reject(new Error("x"))).rejects.not.toThrow("y");
  await expect(() => Promise.reject(new Error("lazy"))).rejects.toThrow("lazy");
  await assert.rejects(expect(Promise.resolve(1)).rejects.toThrow(), AE);
  await badAsync(expect(Promise.reject(new Error("a"))).rejects.toThrow("b"));
  await badAsync(expect(Promise.reject(new Error("a"))).rejects.toThrow(TypeError));
  await badAsync(expect(Promise.reject(new Error("a"))).rejects.not.toThrow("a"));
  await badAsync(expect(Promise.reject(new Error("a"))).rejects.toMatchObject({ status: 1 }));
  await badAsync(expect(Promise.reject(new Error("a"))).rejects.toBeInstanceOf(TypeError));
  await badAsync(expect(Promise.resolve(1)).rejects.toBe(1));
  await badAsync(expect(Promise.resolve(1)).rejects.not.toBe(2));
});

// ---------------------------------------------------------------- registration and titles

// A custom reporter gives exact test names. The built-in junit reporter escapes quotes twice.
const REPORTER = `export default async function* (source) {
  for await (const e of source) {
    if (e.type === "test:pass" || e.type === "test:fail") {
      yield JSON.stringify({ name: e.data.name, skipped: Boolean(e.data.skip), failed: e.type === "test:fail", nesting: e.data.nesting }) + "\\n";
    }
  }
}`;

function runFixture(source) {
  // A child started from inside a node:test run inherits NODE_TEST_CONTEXT and then reports in the parent's format.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const dir = mkdtempSync(join(tmpdir(), "expect-fixture-"));
  try {
    const file = join(dir, "fixture.test.mjs");
    const reporter = join(dir, "reporter.mjs");
    writeFileSync(reporter, REPORTER);
    writeFileSync(file, `import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from ${JSON.stringify(helperUrl)};\n${source}`);
    const r = spawnSync(process.execPath, ["--test", `--test-reporter=${pathToFileURL(reporter).href}`, file], { encoding: "utf8", env });
    const cases = r.stdout.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)).filter((c) => c.nesting > 0 || !/fixture\.test\.mjs$/.test(c.name));
    return { cases, status: r.status, out: r.stdout + r.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const names = (source) => runFixture(source).cases.map((c) => c.name);

group("it.each spreads an array row and names the test with %s", () => {
  const r = runFixture(`it.each([[1, 2]])("%s plus %s", (a, b) => { expect(a + b).toBe(3); });`);
  assert.deepEqual(r.cases.map((c) => c.name), ["1 plus 2"]);
  assert.equal(r.status, 0);
});

group("it.each with %j names a string row with quotes", () => {
  assert.deepEqual(names(`it.each(["a"])("%j", () => {});`), ['"a"']);
});

group("it.each passes a non-array row whole, and a mixed table passes every row whole", () => {
  const r = runFixture(`it.each(["x", "y"])("%s", (v) => { expect(typeof v).toBe("string"); });
    it.each([[1], 2])("mixed %s", (v) => { expect(v === 2 || Array.isArray(v)).toBe(true); });
    it.each([[[]], ["x"]])("nested %j", (v) => { expect(v === "x" || Array.isArray(v)).toBe(true); });`);
  assert.deepEqual(r.cases.map((c) => c.name), ["x", "y", "mixed 1", "mixed 2", "nested []", "nested \"x\""]);
  assert.equal(r.status, 0);
});

group("a failing body in an each row fails that test", () => {
  const r = runFixture(`it.each([[1, 2]])("%s vs %s", (a, b) => { expect(a).toBe(b); });`);
  assert.notEqual(r.status, 0);
  assert.equal(r.cases[0].failed, true);
});

group("it, describe, skip, skipIf, options and hooks register as in vitest", () => {
  const r = runFixture(`
    const log = [];
    describe("outer", () => {
      beforeAll(() => { log.push("beforeAll"); });
      afterAll(() => { log.push("afterAll"); });
      beforeEach(() => { log.push("beforeEach"); });
      afterEach(() => { log.push("afterEach"); });
      it("runs", async () => { await new Promise((r) => setTimeout(r, 1)); expect(log.slice(0, 2)).toEqual(["beforeAll", "beforeEach"]); });
      it("takes options first", { timeout: 5000 }, () => { expect(1).toBe(1); });
      it("takes a timeout last", () => { expect(1).toBe(1); }, 5000);
      it.skip("is skipped", () => { throw new Error("must not run"); });
      it.skip("is skipped with options", { timeout: 60_000 }, async () => { throw new Error("must not run"); });
      it.skipIf(true)("is skipped by condition", () => { throw new Error("must not run"); });
      it.skipIf(false)("is not skipped by condition", () => { expect(1).toBe(1); });
    });
    describe.skipIf(true)("skipped suite", () => { it("inner", () => { throw new Error("must not run"); }); });
    describe.skipIf(false)("kept suite", () => { it("inner kept", () => {}); });
    describe("after", () => { it("sees the cleanup order", () => { expect(log).toContain("afterAll"); }); });
  `);
  assert.equal(r.status, 0, r.out);
  const by = Object.fromEntries(r.cases.map((c) => [c.name, c]));
  for (const n of ["runs", "takes options first", "takes a timeout last", "is not skipped by condition", "inner kept", "sees the cleanup order"]) {
    assert.ok(by[n] && !by[n].skipped && !by[n].failed, n);
  }
  for (const n of ["is skipped", "is skipped with options", "is skipped by condition", "inner"]) assert.ok(by[n]?.skipped, n);
});

group("describe.skip and describe.skipIf(true) run the body and report every inner test as skipped (junit)", () => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const dir = mkdtempSync(join(tmpdir(), "expect-junit-"));
  try {
    const file = join(dir, "fixture.test.mjs");
    writeFileSync(file, `import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll } from ${JSON.stringify(helperUrl)};
      import { writeFileSync } from "node:fs";
      const log = [];
      process.on("exit", () => writeFileSync(${JSON.stringify(join(dir, "log.json"))}, JSON.stringify(log)));
      describe.skip("skipped plain", () => {
        beforeAll(() => { log.push("beforeAll"); });
        afterAll(() => { log.push("afterAll"); });
        beforeEach(() => { log.push("beforeEach"); });
        afterEach(() => { log.push("afterEach"); });
        it("plain inner", () => { log.push("ran"); });
        it.each([[1], [2]])("each row %s", () => { log.push("ran"); });
        describe("nested suite", () => {
          it("nested inner", () => { log.push("ran"); });
          it.skipIf(false)("nested not skipIf", () => { log.push("ran"); });
          describe.each([["a"]])("nested each %s", () => { it("deep inner", () => { log.push("ran"); }); });
        });
      });
      describe.skipIf(true)("skipped by condition", () => {
        beforeEach(() => { log.push("beforeEach"); });
        it("condition inner", () => { log.push("ran"); });
      });
      describe("live", () => { it("live inner", () => { log.push("live"); }); });
    `);
    const r = spawnSync(process.execPath, ["--test", "--test-reporter=junit", file], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const skipped = new Set();
    const passed = new Set();
    for (const m of r.stdout.matchAll(/<testcase name="([^"]*)"[^>]*?(\/>|>([\s\S]*?)<\/testcase>)/g)) {
      (m[3] && m[3].includes("<skipped") ? skipped : passed).add(m[1]);
    }
    for (const n of ["plain inner", "each row 1", "each row 2", "nested inner", "nested not skipIf", "deep inner", "condition inner"]) {
      assert.ok(skipped.has(n), `${n} must be reported as skipped:\n${r.stdout}`);
    }
    assert.ok(passed.has("live inner"), "an unskipped describe still runs");
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "log.json"), "utf8")), ["live"]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

group("a hook that returns a function gets it run after the test", () => {
  const r = runFixture(`
    const log = [];
    describe("s", () => {
      beforeEach(() => { log.push("set"); return () => { log.push("cleanup"); }; });
      it("one", () => { expect(log).toEqual(["set"]); });
      it("two", () => { expect(log).toEqual(["set", "cleanup", "set"]); });
    });`);
  assert.equal(r.status, 0, r.out);
});

group("it rejects the removed (title, fn, options) form", () => {
  const r = runFixture(`try { it("x", () => {}, { timeout: 1 }); } catch (e) { it("threw", () => { expect(e).toBeInstanceOf(TypeError); }); }`);
  assert.deepEqual(r.cases.map((c) => c.name), ["threw"]);
});

// Titles below were copied from vitest.json (the real vitest 5.1.2 run of the reference tests).
group("formatTitle gives the names vitest recorded", () => {
  const t = formatTitle;
  assert.equal(t("refuses a body that is not an object: %j", [null], 0), "refuses a body that is not an object: null");
  assert.equal(t("refuses a body that is not an object: %j", [undefined], 0), "refuses a body that is not an object: undefined");
  assert.equal(t("refuses a body that is not an object: %j", ["x"], 0), 'refuses a body that is not an object: "x"');
  assert.equal(t("refuses a body that is not an object: %j", [[]], 0), "refuses a body that is not an object: []");
  assert.equal(t("refuses %j", [NaN], 0), "refuses null");
  assert.equal(t("refuses %j", [Infinity], 0), "refuses null");
  assert.equal(t("refuses %j", ["2"], 0), 'refuses "2"');
  assert.equal(t("%s refuses %s with a 400, never a TypeError", ["confirmInitiative", "null", null, {}], 0), "confirmInitiative refuses null with a 400, never a TypeError");
  assert.equal(t("%s refuses %s with a 400, never a TypeError", ["mark", '"x"', "x", {}], 0), 'mark refuses "x" with a 400, never a TypeError');
  assert.equal(t("denies %j", ["cat .claude/sddflow/x"], 0), 'denies "cat .claude/sddflow/x"');
  assert.equal(t("denies %j", ['cat ".claude"/sddflow/x'], 0), 'denies "cat \\".claude\\"/sddflow/x"');
  assert.equal(t("denies %j", ["cat .cla\\ude/sddflow/x"], 0), 'denies "cat .cla\\\\ude/sddflow/x"');
  assert.equal(t("denies %j", ["git status .claude/sddflow\ncat x"], 0), 'denies "git status .claude/sddflow\\ncat x"');
  assert.equal(t("denies %j under the default state base", ["echo 1 > $HOME/x"], 0), 'denies "echo 1 > $HOME/x" under the default state base');
  assert.equal(t("%s on the initiative folder is denied, however it is spelled", ["Write"], 0), "Write on the initiative folder is denied, however it is spelled");
  assert.equal(t("gives notfound for %s", ["#/demo/epics/../x"], 0), "gives notfound for #/demo/epics/../x");
  assert.equal(t("refuses %s with a 400 and writes nothing", ["an epic", { type: "epic" }], 0), "refuses an epic with a 400 and writes nothing");
  assert.equal(t("%s refuses null, [], a string and a number with a 400 ActionError", ["mark"], 0), "mark refuses null, [], a string and a number with a 400 ActionError");
  assert.equal(t("rejects non-object arguments %j with isError", [[]], 0), "rejects non-object arguments [] with isError");
});

group("formatTitle covers the other vitest forms", () => {
  const t = formatTitle;
  assert.equal(t("%s", [{ a: 1 }], 0), "{ a: 1 }");
  assert.equal(t("%s", [[1, 2]], 0), "1,2");
  assert.equal(t("%s", [null], 0), "null");
  assert.equal(t("%s", [-0], 0), "-0");
  assert.equal(t("%s", [10n], 0), "10n");
  assert.equal(t("%d|%i|%f", ["4.5", "4.5", "4.5"], 0), "4.5|4|4.5");
  assert.equal(t("%o", ["s"], 0), "'s'");
  assert.equal(t("%o", [{ a: "x", b: [1] }], 0), "{ a: 'x', b: [ 1 ] }");
  assert.equal(t("100%% of %s", ["a", "b"], 0), "100% of b");
  assert.equal(t("%s and %s", ["only"], 0), "only and undefined");
  assert.equal(t("%#:%$", ["a"], 2), "2:3");
  assert.equal(t("$name is $age", [{ name: "ann", age: 3 }], 0), "ann is 3");
  assert.equal(t("$a.b", [{ a: { b: { c: 1 } } }], 0), "{ c: 1 }");
  assert.equal(t("$0 and $1", ["x", "y"], 0), "x and y");
  assert.equal(t("keeps $HOME when the row is not an object", ["x"], 0), "keeps $HOME when the row is not an object");
  assert.equal(t("%s", ["x".repeat(60)], 0), "x".repeat(60));
  assert.equal(t("%o", ["x".repeat(60)], 0), `'${"x".repeat(38)}…'`);
});

// A fresh process that only imports the helper must register nothing and print nothing.
group("the helper imports without side effects", () => {
  const url = new URL("./expect.mjs", import.meta.url).href;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `import * as m from ${JSON.stringify(url)}; console.log(Object.keys(m).sort().join(","));`], { encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, "");
  const exported = r.stdout.trim().split(",");
  for (const n of ["describe", "it", "test", "beforeEach", "afterEach", "beforeAll", "afterAll", "expect"]) assert.ok(exported.includes(n), n);
});
