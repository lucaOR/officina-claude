// A vitest-style `expect` and test registry on top of node:test and node:assert.
//
// The ported sddflow tests keep their bodies, so this file reproduces vitest's semantics for every
// matcher, modifier and test-registration form those tests use, and nothing more. The equality
// rules (`equals`, `iterableEquality`, `subsetEquality`), the asymmetric matchers and the
// `it.each` title formatting are ported from vitest 5.1.2, whose equality and asymmetric-matcher
// code derives from Jest. `prettyFormat` is a reduced port of pretty-format (Jest), and `parsePath`
// ports the property-path parser of chai. A matcher that is looser than vitest's would let a
// ported test pass when it should fail, so when unsure this file copies the vitest rule instead of
// simplifying it.
//
// Not covered, because no ported test uses it: `vi`, snapshots, `toStrictEqual`, `expect.extend`,
// `expect.assertions`, the tagged-template form of `.each`, `it.only`/`todo`/`concurrent`.
//
// ---------------------------------------------------------------------------------------------
// Licence notices for the code ported above. Each is the MIT License.
//
// vitest (https://github.com/vitest-dev/vitest), as read from its LICENSE.md:
//
//   Copyright (c) 2021-Present VoidZero Inc. and Vitest contributors
//
// Jest (https://github.com/jestjs/jest), the origin of the equality, asymmetric-matcher and
// pretty-format code that vitest carries:
//
//   Copyright (c) Meta Platforms, Inc. and affiliates.
//
// chai (https://github.com/chaijs/chai), the origin of the property-path parser:
//
//   Copyright (c) 2017 Chai.js Assertion Library
//
// MIT License
//
//   Permission is hereby granted, free of charge, to any person obtaining a copy of this software
//   and associated documentation files (the "Software"), to deal in the Software without
//   restriction, including without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
//   Software is furnished to do so, subject to the following conditions:
//
//   The above copyright notice and this permission notice shall be included in all copies or
//   substantial portions of the Software.
//
//   THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
//   BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
//   NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
//   OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

import assert from "node:assert";
import { after, afterEach as nodeAfterEach, before, beforeEach as nodeBeforeEach, describe as nodeDescribe, it as nodeIt } from "node:test";
import { inspect as nodeInspect } from "node:util";

// ---------------------------------------------------------------- registration

function parseArguments(optionsOrFn, timeoutOrTest) {
  if (timeoutOrTest != null && typeof timeoutOrTest === "object") {
    throw new TypeError('Signature "test(name, fn, { ... })" is not supported. Pass the options as the second argument.');
  }
  let options = {};
  let fn;
  if (typeof timeoutOrTest === "number") options = { timeout: timeoutOrTest };
  else if (optionsOrFn !== null && typeof optionsOrFn === "object") options = optionsOrFn;
  if (typeof optionsOrFn === "function") {
    if (typeof timeoutOrTest === "function") throw new TypeError("Cannot use two functions as arguments. Please use the second argument for options.");
    fn = optionsOrFn;
  } else if (typeof timeoutOrTest === "function") fn = timeoutOrTest;
  return { options, fn };
}

// node:test inspects a callback's arity to decide whether it takes a `done` callback, and vitest
// bodies take no arguments, so every body is wrapped in a zero-arity function.
const hide = (fn) => (fn ? () => fn() : undefined);

function register(node, title, optionsOrFn, fnOrOptions, wrapBody, forceSkip = false) {
  const { options, fn } = parseArguments(optionsOrFn, fnOrOptions);
  if (wrapBody) {
    const skipped = forceSkip || skipDepth > 0;
    return nodeDescribe(title, options, hide(fn && wrapBody(fn, skipped)));
  }
  return node(title, options, hide(fn));
}

function formatName(name) {
  return typeof name === "string" ? name : typeof name === "function" ? name.name || "<anonymous>" : String(name);
}

function makeEach(pick, wrapBody) {
  return (cases) => (name, optionsOrFn, fnOrOptions) => {
    const node = pick();
    const template = formatName(name);
    const { options, fn } = parseArguments(optionsOrFn, fnOrOptions);
    const arrayOnly = cases.every(Array.isArray);
    cases.forEach((row, idx) => {
      const items = Array.isArray(row) ? row : [row];
      const title = formatTitle(template, items, idx);
      const body = fn && (arrayOnly ? () => fn(...items) : () => fn(row));
      if (wrapBody) return register(nodeDescribe, title, options, body, wrapBody);
      return node(title, options, body);
    });
  };
}

// vitest runs the body of a skipped describe and registers every inner test as skipped, whereas
// node:test never runs the body of a skipped suite, so the inner names would vanish from reports.
// While a skipped describe's body runs, `skipDepth` is above zero: every test registered then goes
// through `node.skip`, nested describes stay skipped, and hooks are not registered at all.
let skipDepth = 0;

function build(node, nodeSkip, wrapBody) {
  const pick = () => (skipDepth > 0 ? nodeSkip : node);
  const api = (title, optionsOrFn, fnOrOptions) => register(pick(), title, optionsOrFn, fnOrOptions, wrapBody);
  api.skip = (title, optionsOrFn, fnOrOptions) => register(nodeSkip, title, optionsOrFn, fnOrOptions, wrapBody, true);
  api.skipIf = (condition) => (condition ? api.skip : api);
  api.each = makeEach(pick, wrapBody);
  return api;
}

// Runs a describe body with `skipDepth` raised when the suite is skipped. The suite itself is
// registered as a normal one, so node runs the body, and its tests are the skipped ones.
const describeBody = (fn, skipped) => () => {
  if (!skipped) return fn();
  skipDepth += 1;
  try {
    return fn();
  } finally {
    skipDepth -= 1;
  }
};

export const it = build(nodeIt, nodeIt.skip);
export const test = it;
export const describe = build(nodeDescribe, nodeDescribe.skip, describeBody);

// A vitest hook may return a cleanup function, which runs after the test that the hook set up.
function hook(nodeBefore, nodeAfter) {
  return (fn) => {
    if (skipDepth > 0) return;
    const cleanups = [];
    nodeBefore(async () => {
      const cleanup = await fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    });
    nodeAfter(async () => {
      while (cleanups.length) await cleanups.pop()();
    });
  };
}
export const beforeEach = hook(nodeBeforeEach, nodeAfterEach);
export const afterEach = (fn) => {
  if (skipDepth === 0) nodeAfterEach(() => fn());
};
export const beforeAll = (fn) => {
  if (skipDepth === 0) before(() => fn());
};
export const afterAll = (fn) => {
  if (skipDepth === 0) after(() => fn());
};

// ---------------------------------------------------------------- title formatting

const formatRegExp = /%[sdjifoOc%]/g;

function isHighSurrogate(ch) {
  return ch >= "\ud800" && ch <= "\udbff";
}

// A small port of pretty-format as vitest configures it for titles (min, single quotes, unquoted
// keys, keys unsorted, no basic prototype name).
function prettyFormat(value, depth, seen) {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  switch (typeof value) {
    case "string": return `'${value}'`;
    case "number": return Object.is(value, -0) ? "-0" : String(value);
    case "bigint": return `${value}n`;
    case "boolean": return String(value);
    case "symbol": return value.toString();
    case "function": return `[Function ${value.name || "anonymous"}]`;
  }
  const tag = Object.prototype.toString.call(value);
  if (tag === "[object Date]") return Number.isNaN(+value) ? "Invalid Date" : value.toISOString();
  if (tag === "[object RegExp]") return RegExp.prototype.toString.call(value);
  if (value instanceof Error) return `[${Error.prototype.toString.call(value)}]`;
  if (seen.includes(value)) return "[Circular]";
  const isArray = Array.isArray(value);
  const isMap = tag === "[object Map]";
  const isSet = tag === "[object Set]";
  const name = isArray ? "Array" : isMap ? "Map" : isSet ? "Set" : value.constructor?.name ?? "Object";
  if (depth >= 10) return `[${name}]`;
  const next = [...seen, value];
  const items = [];
  let open = "{";
  let close = "}";
  if (isArray) {
    open = "[";
    close = "]";
    for (let i = 0; i < value.length; i += 1) items.push(prettyFormat(value[i], depth + 1, next));
  } else if (isMap) {
    for (const [k, v] of value) items.push(`${prettyFormat(k, depth + 1, next)} => ${prettyFormat(v, depth + 1, next)}`);
  } else if (isSet) {
    for (const v of value) items.push(prettyFormat(v, depth + 1, next));
  } else {
    for (const key of Object.keys(value)) items.push(`${key}: ${prettyFormat(value[key], depth + 1, next)}`);
  }
  const prefix = isArray ? (name === "Array" ? "" : `${name} `) : name === "Object" ? "" : `${name} `;
  const head = isMap || isSet ? `${name} ` : prefix;
  if (items.length === 0) return `${head}${open}${close}`;
  return `${head}${open} ${items.join(", ")} ${close}`;
}

function titleInspect(value, truncate) {
  const formatted = prettyFormat(value, 0, []);
  if (formatted.length <= truncate) return formatted;
  if (typeof value === "string") {
    let end = truncate - 1;
    if (end > 0 && isHighSurrogate(formatted[end - 1])) end -= 1;
    return `'${formatted.slice(1, end)}…'`;
  }
  // vitest shrinks containers by binary search on width; this port keeps the container's head only.
  return formatted;
}

const TITLE_TRUNCATE = 40;

function formatOne(placeholder, value) {
  if (placeholder === "%%") return "%";
  switch (placeholder) {
    case "%s": {
      if (typeof value === "bigint") return `${value}n`;
      if (typeof value === "number" && value === 0 && 1 / value < 0) return "-0";
      if (typeof value === "object" && value !== null) {
        if (typeof value.toString === "function" && value.toString !== Object.prototype.toString) return value.toString();
        return titleInspect(value, TITLE_TRUNCATE);
      }
      return String(value);
    }
    case "%d":
      if (typeof value === "bigint") return `${value}n`;
      if (typeof value === "symbol") return "NaN";
      return Number(value).toString();
    case "%i":
      if (typeof value === "bigint") return `${value}n`;
      return Number.parseInt(String(value)).toString();
    case "%f": return Number.parseFloat(String(value)).toString();
    case "%o":
    case "%O": return titleInspect(value, TITLE_TRUNCATE);
    case "%c": return "";
    case "%j":
      try {
        return JSON.stringify(value);
      } catch (err) {
        if (/circular structure|cyclic structures|cyclic object/.test(err.message)) return "[Circular]";
        throw err;
      }
    default: return placeholder;
  }
}

function objectAttr(source, path, defaultValue) {
  const paths = path.replace(/\[(\d+)\]/g, ".$1").split(".");
  let result = source;
  for (const p of paths) {
    result = new Object(result)[p];
    if (result === undefined) return defaultValue;
  }
  return result;
}

// vitest's formatTitle: each `%x` placeholder takes exactly one row item, so extra row items never
// show in the title, and `$prop` reads a property of the first item when that is a plain object.
export function formatTitle(template, items, idx) {
  if (template.includes("%#") || template.includes("%$")) {
    template = template.replace(/%%/g, "__vitest_escaped_%__").replace(/%#/g, `${idx}`).replace(/%\$/g, `${idx + 1}`).replace(/__vitest_escaped_%__/g, "%%");
  }
  const count = template.split("%").length - 1;
  const first = items[0];
  const isObjectItem = first != null && typeof first === "object" && !Array.isArray(first);
  const formatAttribute = (s) => s.replace(/\$([$\p{ID_Continue}.]+)/gu, (_, key) => {
    const isArrayKey = /^\d+$/.test(key);
    if (!isObjectItem && !isArrayKey) return `$${key}`;
    const arrayElement = isArrayKey ? objectAttr(items, key) : undefined;
    const value = isObjectItem ? objectAttr(first, key, arrayElement) : arrayElement;
    if (typeof value === "string") return value.length <= TITLE_TRUNCATE ? value : `${value.slice(0, TITLE_TRUNCATE - 1)}…`;
    return titleInspect(value, TITLE_TRUNCATE);
  });
  let output = "";
  let i = 0;
  let last = 0;
  for (const m of template.matchAll(formatRegExp)) {
    if (last < m.index) output += formatAttribute(template.slice(last, m.index));
    if (i < count) output += formatOne(m[0], items[i++]);
    else output += m[0];
    last = m.index + m[0].length;
  }
  if (last < template.length) output += formatAttribute(template.slice(last));
  return output;
}

// ---------------------------------------------------------------- equality (ported from vitest)

const isA = (typeName, value) => Object.prototype.toString.apply(value) === `[object ${typeName}]`;

function isAsymmetric(obj) {
  return !!obj && typeof obj === "object" && "asymmetricMatch" in obj && isA("Function", obj.asymmetricMatch);
}

function asymmetricMatch(a, b, testers) {
  const asymA = isAsymmetric(a);
  const asymB = isAsymmetric(b);
  if (asymA && asymB) return undefined;
  // Asymmetric matchers define their own subset semantics.
  const rest = testers.filter((t) => !isSubsetTester(t));
  if (asymA) return a.asymmetricMatch(b, rest);
  if (asymB) return b.asymmetricMatch(a, rest);
  return undefined;
}

function isError(value) {
  if (typeof Error.isError === "function") return Error.isError(value);
  switch (Object.prototype.toString.call(value)) {
    case "[object Error]":
    case "[object Exception]":
    case "[object DOMException]": return true;
    default: return value instanceof Error;
  }
}

const hasKey = (obj, key) => Object.hasOwn(obj, key);
const hasDefinedKey = (obj, key) => hasKey(obj, key) && obj[key] !== undefined;

function keysOf(obj, hk) {
  const out = [];
  for (const key in obj) if (hk(obj, key)) out.push(key);
  for (const sym of Object.getOwnPropertySymbols(obj)) if (Object.getOwnPropertyDescriptor(obj, sym).enumerable) out.push(sym);
  return out;
}

function equals(a, b, testers = []) {
  return eq(a, b, [], [], testers, hasDefinedKey);
}

function eq(a, b, aStack, bStack, testers, hk) {
  const asym = asymmetricMatch(a, b, testers);
  if (asym !== undefined) return asym;
  for (const tester of testers) {
    const r = tester.call({ equals }, a, b, testers);
    if (r !== undefined) return r;
  }
  if (typeof URL === "function" && a instanceof URL && b instanceof URL) return a.href === b.href;
  if (Object.is(a, b)) return true;
  if (a === null || b === null) return a === b;
  const className = Object.prototype.toString.call(a);
  if (className !== Object.prototype.toString.call(b)) return false;
  switch (className) {
    case "[object Boolean]":
    case "[object String]":
    case "[object Number]":
      if (typeof a !== typeof b) return false;
      if (typeof a !== "object" && typeof b !== "object") return Object.is(a, b);
      return Object.is(a.valueOf(), b.valueOf());
    case "[object Date]": {
      const na = +a;
      const nb = +b;
      return na === nb || (Number.isNaN(na) && Number.isNaN(nb));
    }
    case "[object RegExp]": return a.source === b.source && a.flags === b.flags;
  }
  if (typeof a !== "object" || typeof b !== "object") return false;
  let length = aStack.length;
  while (length--) {
    if (aStack[length] === a) return bStack[length] === b;
    if (bStack[length] === b) return false;
  }
  aStack.push(a);
  bStack.push(b);
  if (className === "[object Array]" && a.length !== b.length) return false;
  if (isError(a) && isError(b)) {
    try {
      return isErrorEqual(a, b, aStack, bStack, testers, hk);
    } finally {
      aStack.pop();
      bStack.pop();
    }
  }
  const aKeys = keysOf(a, hk);
  let size = aKeys.length;
  if (keysOf(b, hk).length !== size) return false;
  let result = true;
  while (size--) {
    const key = aKeys[size];
    result = hk(b, key) && eq(a[key], b[key], aStack, bStack, testers, hk);
    if (!result) return false;
  }
  aStack.pop();
  bStack.pop();
  return result;
}

function isErrorEqual(a, b, aStack, bStack, testers, hk) {
  let result = Object.prototype.toString.call(a) === Object.prototype.toString.call(b) && a.name === b.name && a.message === b.message;
  if (typeof b.cause !== "undefined") result &&= eq(a.cause, b.cause, aStack, bStack, testers, hk);
  if (a instanceof AggregateError && b instanceof AggregateError) result &&= eq(a.errors, b.errors, aStack, bStack, testers, hk);
  result &&= eq({ ...a }, { ...b }, aStack, bStack, testers, hk);
  return result;
}

function iterableEquality(a, b, testers = [], aStack = [], bStack = []) {
  const hasIter = (o) => !!(o != null && o[Symbol.iterator]);
  if (typeof a !== "object" || typeof b !== "object" || Array.isArray(a) || Array.isArray(b) || !hasIter(a) || !hasIter(b)) return undefined;
  if (a.constructor !== b.constructor) return false;
  let length = aStack.length;
  while (length--) if (aStack[length] === a) return bStack[length] === b;
  aStack.push(a);
  bStack.push(b);
  const withStack = (x, y) => iterableEquality(x, y, [...testers], [...aStack], [...bStack]);
  const inner = [...testers.filter((t) => t !== iterableEquality), withStack];
  if (a.size !== undefined) {
    if (a.size !== b.size) return false;
    if (isA("Set", a)) {
      let allFound = true;
      for (const av of a) {
        if (b.has(av)) continue;
        let has = false;
        for (const bv of b) if (equals(av, bv, inner) === true) has = true;
        if (!has) {
          allFound = false;
          break;
        }
      }
      aStack.pop();
      bStack.pop();
      return allFound;
    }
    if (isA("Map", a)) {
      let allFound = true;
      for (const ae of a) {
        if (b.has(ae[0]) && equals(ae[1], b.get(ae[0]), inner)) continue;
        let has = false;
        for (const be of b) {
          if (equals(ae[0], be[0], inner) === true && equals(ae[1], be[1], inner) === true) has = true;
        }
        if (!has) {
          allFound = false;
          break;
        }
      }
      aStack.pop();
      bStack.pop();
      return allFound;
    }
  }
  if (ArrayBuffer.isView(a) && ArrayBuffer.isView(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i]) && !equals(a[i], b[i], inner)) return false;
    aStack.pop();
    bStack.pop();
    return true;
  }
  const bIter = b[Symbol.iterator]();
  for (const av of a) {
    const nb = bIter.next();
    if (nb.done || !equals(av, nb.value, inner)) return false;
  }
  if (!bIter.next().done) return false;
  if (!equals(Object.entries(a), Object.entries(b), inner)) return false;
  aStack.pop();
  bStack.pop();
  return true;
}

function hasPropertyInObject(object, key) {
  if (!object || typeof object !== "object" || object === Object.prototype) return false;
  return Object.hasOwn(object, key) || hasPropertyInObject(Object.getPrototypeOf(object), key);
}

const isObjectWithKeys = (a) =>
  a != null && typeof a === "object" && !isError(a) && !Array.isArray(a) && !(a instanceof Date) && !(a instanceof Set) && !(a instanceof Map);

const subsetTesters = new WeakSet();
const isSubsetTester = (t) => t === subsetEquality || subsetTesters.has(t);

function subsetEquality(object, subset, testers = []) {
  const filtered = testers.filter((t) => t !== subsetEquality);
  const withContext = (seen = new WeakMap()) => {
    const tester = (obj, sub) => {
      if (!isObjectWithKeys(sub)) return undefined;
      return Object.keys(sub).every((key) => {
        if (sub[key] != null && typeof sub[key] === "object") {
          if (seen.has(sub[key])) return equals(obj[key], sub[key], filtered);
          seen.set(sub[key], true);
        }
        const result = obj != null && hasPropertyInObject(obj, key) && equals(obj[key], sub[key], [...filtered, withContext(seen)]);
        seen.delete(sub[key]);
        return result;
      });
    };
    subsetTesters.add(tester);
    return tester;
  };
  return withContext()(object, subset);
}

const DEEP = [iterableEquality];

// ---------------------------------------------------------------- asymmetric matchers (ported)

class AsymmetricMatcher {
  $$typeof = Symbol.for("jest.asymmetricMatcher");
  constructor(sample, inverse = false) {
    this.sample = sample;
    this.inverse = inverse;
  }
}

class Any extends AsymmetricMatcher {
  constructor(sample) {
    if (typeof sample === "undefined") throw new TypeError("any() expects to be passed a constructor function.");
    super(sample);
  }
  asymmetricMatch(other) {
    const s = this.sample;
    if (s === String) return typeof other === "string" || other instanceof String;
    if (s === Number) return typeof other === "number" || other instanceof Number;
    if (s === Function) return typeof other === "function";
    if (s === Boolean) return typeof other === "boolean" || other instanceof Boolean;
    if (s === BigInt) return typeof other === "bigint" || other instanceof BigInt;
    if (s === Symbol) return typeof other === "symbol" || other instanceof Symbol;
    if (s === Object) return typeof other === "object";
    return other instanceof s;
  }
  toString() {
    return `Any<${this.sample.name || "anonymous"}>`;
  }
}

class StringContaining extends AsymmetricMatcher {
  constructor(sample) {
    if (!isA("String", sample)) throw new Error("Expected is not a string");
    super(sample);
  }
  asymmetricMatch(other) {
    return isA("String", other) && other.includes(this.sample);
  }
  toString() {
    return "StringContaining";
  }
}

class StringMatching extends AsymmetricMatcher {
  constructor(sample) {
    if (!isA("String", sample) && !isA("RegExp", sample)) throw new Error("Expected is not a String or a RegExp");
    super(new RegExp(sample));
  }
  asymmetricMatch(other) {
    return isA("String", other) && this.sample.test(other);
  }
  toString() {
    return "StringMatching";
  }
}

class ArrayContaining extends AsymmetricMatcher {
  asymmetricMatch(other, testers) {
    if (!Array.isArray(this.sample)) throw new TypeError(`You must provide an array to ArrayContaining, not '${typeof this.sample}'.`);
    return this.sample.length === 0 || (Array.isArray(other) && this.sample.every((item) => other.some((another) => equals(item, another, testers))));
  }
  toString() {
    return "ArrayContaining";
  }
}

class ObjectContaining extends AsymmetricMatcher {
  hasProperty(obj, property) {
    if (!obj) return false;
    if (Object.hasOwn(obj, property)) return true;
    return this.hasProperty(Object.getPrototypeOf(obj), property);
  }
  asymmetricMatch(other, testers) {
    if (typeof this.sample !== "object") throw new TypeError(`You must provide an object to ObjectContaining, not '${typeof this.sample}'.`);
    const props = [...Object.keys(this.sample), ...Object.getOwnPropertySymbols(this.sample).filter((s) => Object.getOwnPropertyDescriptor(this.sample, s)?.enumerable)];
    for (const property of props) {
      if (!this.hasProperty(other, property)) return false;
      if (!equals(this.sample[property], other[property], testers)) return false;
    }
    return true;
  }
  toString() {
    return "ObjectContaining";
  }
}

// ---------------------------------------------------------------- matchers

const show = (v) => nodeInspect(v, { depth: 4, breakLength: 100 });

function assertTypes(value, name, types) {
  const kind = typeof value;
  if (!types.includes(kind)) throw new TypeError(`${name} value must be ${types.join(" or ")}, received "${kind}"`);
}

// chai's path parser, which vitest's toHaveProperty uses for dotted and bracketed paths.
function parsePath(path) {
  const str = path.replace(/([^\\])\[/g, "$1.[");
  const parts = str.match(/(\\\.|[^.]+?)+/g) ?? [];
  return parts.map((value) => {
    const m = /^\[(\d+)\]$/.exec(value);
    return m ? { i: Number.parseFloat(m[1]) } : { p: value.replace(/\\([.[\]])/g, "$1") };
  });
}

function pathInfo(obj, path) {
  const parsed = parsePath(path);
  const walk = (depth) => {
    let cur = obj;
    for (let i = 0; i < depth; i += 1) {
      if (cur === undefined || cur === null) return undefined;
      const part = parsed[i];
      cur = cur[part.p === undefined ? part.i : part.p];
    }
    return cur;
  };
  const last = parsed[parsed.length - 1];
  const parent = parsed.length > 1 ? walk(parsed.length - 1) : obj;
  const name = last.p === undefined ? last.i : last.p;
  const exists = parent !== undefined && parent !== null && name in Object(parent);
  return { exists, value: walk(parsed.length) };
}

function asMock(actual) {
  if (typeof actual !== "function" || !actual.mock || typeof actual.mock.callCount !== "function") {
    throw new TypeError(`${show(actual)} is not a node:test mock function`);
  }
  return actual.mock;
}

function messageOf(thrown) {
  return typeof thrown === "string" ? thrown : thrown?.message;
}

// Each matcher returns { pass, message, notMessage }, or throws TypeError for a misuse that vitest
// also reports as a TypeError (and which `.not` must not turn into a pass).
const matchers = {
  toBe: (actual, expected) => ({
    pass: Object.is(actual, expected),
    message: `expected ${show(actual)} to be ${show(expected)} // Object.is equality`,
    notMessage: `expected ${show(actual)} not to be ${show(expected)} // Object.is equality`,
  }),
  toEqual: (actual, expected) => ({
    pass: equals(actual, expected, DEEP),
    message: `expected ${show(actual)} to deeply equal ${show(expected)}`,
    notMessage: `expected ${show(actual)} to not deeply equal ${show(expected)}`,
  }),
  toMatchObject: (actual, expected) => ({
    pass: equals(actual, expected, [...DEEP, subsetEquality]),
    message: `expected ${show(actual)} to match object ${show(expected)}`,
    notMessage: `expected ${show(actual)} to not match object ${show(expected)}`,
  }),
  toContain: (actual, item) => {
    if (typeof actual === "string" && typeof item === "string") {
      return { pass: actual.includes(item), message: `expected ${show(actual)} to contain ${show(item)}`, notMessage: `expected ${show(actual)} not to contain ${show(item)}` };
    }
    if (actual === null || actual === undefined) {
      throw new assert.AssertionError({ message: "object tested must be an array, a map, an object, a set, a string, or a weakset, but undefined/null given", operator: "toContain" });
    }
    const list = Array.from(actual);
    return { pass: list.some((x) => x === item), message: `expected ${show(actual)} to include ${show(item)}`, notMessage: `expected ${show(actual)} not to include ${show(item)}` };
  },
  toContainEqual: (actual, expected) => {
    const index = Array.from(actual).findIndex((item) => equals(item, expected, DEEP));
    return { pass: index !== -1, message: `expected ${show(actual)} to deep equally contain ${show(expected)}`, notMessage: `expected ${show(actual)} to not deep equally contain ${show(expected)}` };
  },
  toHaveLength: (actual, length) => {
    if (actual === null || actual === undefined) throw new assert.AssertionError({ message: `expected ${show(actual)} to have a length`, operator: "toHaveLength" });
    const size = actual instanceof Map || actual instanceof Set ? actual.size : actual.length;
    if (typeof size !== "number") throw new assert.AssertionError({ message: `expected ${show(actual)} to have property 'length'`, operator: "toHaveLength" });
    return { pass: size === length, message: `expected ${show(actual)} to have length ${length} but got ${size}`, notMessage: `expected ${show(actual)} to not have length ${length}` };
  },
  toMatch: (actual, expected) => {
    if (typeof actual !== "string") throw new TypeError(`.toMatch() expects to receive a string, but got ${typeof actual}`);
    return {
      pass: typeof expected === "string" ? actual.includes(expected) : Boolean(actual.match(expected)),
      message: `expected ${show(actual)} to match ${show(expected)}`,
      notMessage: `expected ${show(actual)} not to match ${show(expected)}`,
    };
  },
  toBeNull: (actual) => ({ pass: actual === null, message: `expected ${show(actual)} to be null`, notMessage: `expected ${show(actual)} not to be null` }),
  toBeUndefined: (actual) => ({ pass: actual === undefined, message: `expected ${show(actual)} to be undefined`, notMessage: `expected ${show(actual)} not to be undefined` }),
  toBeDefined: (actual) => ({ pass: typeof actual !== "undefined", message: `expected ${show(actual)} to be defined`, notMessage: `expected ${show(actual)} to be undefined` }),
  toBeGreaterThan: (actual, expected) => {
    assertTypes(actual, "actual", ["number", "bigint"]);
    assertTypes(expected, "expected", ["number", "bigint"]);
    return { pass: actual > expected, message: `expected ${actual} to be greater than ${expected}`, notMessage: `expected ${actual} to be not greater than ${expected}` };
  },
  toBeGreaterThanOrEqual: (actual, expected) => {
    assertTypes(actual, "actual", ["number", "bigint"]);
    assertTypes(expected, "expected", ["number", "bigint"]);
    return { pass: actual >= expected, message: `expected ${actual} to be greater than or equal to ${expected}`, notMessage: `expected ${actual} to be not greater than or equal to ${expected}` };
  },
  toBeLessThan: (actual, expected) => {
    assertTypes(actual, "actual", ["number", "bigint"]);
    assertTypes(expected, "expected", ["number", "bigint"]);
    return { pass: actual < expected, message: `expected ${actual} to be less than ${expected}`, notMessage: `expected ${actual} to be not less than ${expected}` };
  },
  toBeLessThanOrEqual: (actual, expected) => {
    assertTypes(actual, "actual", ["number", "bigint"]);
    assertTypes(expected, "expected", ["number", "bigint"]);
    return { pass: actual <= expected, message: `expected ${actual} to be less than or equal to ${expected}`, notMessage: `expected ${actual} to be not less than or equal to ${expected}` };
  },
  toBeCloseTo: (actual, received, precision = 2) => {
    let pass = false;
    let expectedDiff = 0;
    let receivedDiff = 0;
    if (received === Number.POSITIVE_INFINITY && actual === Number.POSITIVE_INFINITY) pass = true;
    else if (received === Number.NEGATIVE_INFINITY && actual === Number.NEGATIVE_INFINITY) pass = true;
    else {
      expectedDiff = 10 ** -precision / 2;
      receivedDiff = Math.abs(actual - received);
      pass = receivedDiff < expectedDiff;
    }
    return {
      pass,
      message: `expected ${show(actual)} to be close to ${show(received)}, received difference is ${receivedDiff}, but expected ${expectedDiff}`,
      notMessage: `expected ${show(actual)} to not be close to ${show(received)}, received difference is ${receivedDiff}, but expected ${expectedDiff}`,
    };
  },
  toBeInstanceOf: (actual, cls) => {
    if (typeof cls !== "function") throw new assert.AssertionError({ message: `The instanceof assertion needs a constructor but ${typeof cls} was given.`, operator: "toBeInstanceOf" });
    return { pass: actual instanceof cls, message: `expected ${show(actual)} to be an instance of ${cls.name || "anonymous"}`, notMessage: `expected ${show(actual)} not to be an instance of ${cls.name || "anonymous"}` };
  },
  toBeTypeOf: (actual, expected) => ({
    pass: typeof actual === expected,
    message: `expected ${show(actual)} to be type of ${show(expected)}`,
    notMessage: `expected ${show(actual)} not to be type of ${show(expected)}`,
  }),
  toHaveProperty: (actual, ...args) => {
    if (Array.isArray(args[0])) args[0] = args[0].map((key) => String(key).replace(/([.[\]])/g, "\\$1")).join(".");
    if (actual == null) throw new TypeError(`.toHaveProperty() expects to receive a valid object, but got ${actual}`);
    const [name, expected] = args;
    const { value, exists } = Object.hasOwn(actual, name) ? { value: actual[name], exists: true } : pathInfo(actual, name);
    const pass = exists && (args.length === 1 || equals(expected, value, DEEP));
    const withValue = args.length === 1 ? "" : ` with value ${show(expected)}`;
    return { pass, message: `expected ${show(actual)} to have property "${name}"${withValue}`, notMessage: `expected ${show(actual)} to not have property "${name}"${withValue}` };
  },
  toThrow(actual, expected) {
    const ctx = this;
    let thrown = null;
    let threw = false;
    if (ctx.mode === "rejects") {
      thrown = actual;
      threw = true;
    } else if (ctx.mode === "resolves" && typeof actual !== "function") {
      return { pass: false, message: "expected promise to throw an error, but it didn't", notMessage: "" };
    } else {
      if (typeof actual !== "function") throw new assert.AssertionError({ message: `expected ${show(actual)} to be a function`, operator: "toThrow" });
      try {
        actual();
      } catch (err) {
        threw = true;
        thrown = err;
      }
    }
    if (typeof expected === "undefined") {
      return { pass: threw, message: "expected function to throw an error, but it didn't", notMessage: `expected function not to throw an error, but it threw ${show(thrown)}` };
    }
    if (typeof expected === "string" || expected instanceof RegExp) {
      const msg = messageOf(thrown);
      const matches = typeof expected === "string" ? typeof msg === "string" && msg.includes(expected) : typeof msg === "string" && expected.test(msg);
      return {
        pass: threw && matches,
        message: threw ? `expected error message ${show(msg)} to match ${show(expected)}` : "expected function to throw an error, but it didn't",
        notMessage: `expected function not to throw an error matching ${show(expected)}, but it threw ${show(msg)}`,
      };
    }
    if (typeof expected === "function") {
      const name = expected.name || expected.prototype?.constructor.name;
      return { pass: Boolean(threw && thrown && thrown instanceof expected), message: `expected error to be instance of ${name}`, notMessage: `expected error not to be instance of ${name}` };
    }
    if (isError(expected)) {
      return { pass: threw && equals(thrown, expected, DEEP), message: `expected a thrown error to be ${show(expected)}, got ${show(thrown)}`, notMessage: `expected a thrown error not to be ${show(expected)}` };
    }
    if (typeof expected === "object" && expected !== null && typeof expected.asymmetricMatch === "function") {
      return { pass: Boolean(threw && thrown && expected.asymmetricMatch(thrown, DEEP)), message: "expected error to match asymmetric matcher", notMessage: "expected error not to match asymmetric matcher" };
    }
    return { pass: threw && equals(thrown, expected, DEEP), message: `expected a thrown value to equal ${show(expected)}`, notMessage: `expected a thrown value not to equal ${show(expected)}` };
  },
  toHaveBeenCalled: (actual) => {
    const { calls } = asMock(actual);
    return { pass: calls.length > 0, message: "expected spy to be called at least once", notMessage: `expected spy to not be called at all, but actually been called ${calls.length} times` };
  },
  toHaveBeenCalledTimes: (actual, times) => {
    const n = asMock(actual).callCount();
    return { pass: n === times, message: `expected spy to be called ${times} times, but got ${n} times`, notMessage: `expected spy not to be called ${times} times` };
  },
  toHaveBeenCalledWith: (actual, ...args) => {
    const { calls } = asMock(actual);
    const pass = calls.some((call) => equals(call.arguments, args, DEEP));
    return { pass, message: `expected spy to be called with ${show(args)}, calls: ${show(calls.map((c) => c.arguments))}`, notMessage: `expected spy not to be called with ${show(args)}` };
  },
};

function fail(prefix, message, actual, expected, operator) {
  throw new assert.AssertionError({ message: prefix ? `${prefix}: ${message}` : message, actual, expected, operator });
}

function runMatcher(name, state, actual, args) {
  const result = matchers[name].call({ mode: state.mode }, actual, ...args);
  if (result.pass === state.negate) {
    fail(state.prefix, state.negate ? result.notMessage : result.message, actual, args[0], name);
  }
}

function settle(state, source) {
  let promise = source;
  if (state.mode === "rejects" && typeof promise === "function") promise = promise();
  if (!promise || typeof promise.then !== "function") {
    throw new TypeError(`You must provide a Promise to expect() when using .${state.mode}, not '${typeof source}'.`);
  }
  return promise.then(
    (value) => {
      if (state.mode === "rejects") fail(state.prefix, `promise resolved "${show(value)}" instead of rejecting`, value, undefined, "rejects");
      return value;
    },
    (reason) => {
      if (state.mode === "resolves") fail(state.prefix, `promise rejected "${show(reason)}" instead of resolving`, reason, undefined, "resolves");
      return reason;
    },
  );
}

function makeAssertion(source, state) {
  const api = {};
  for (const name of Object.keys(matchers)) {
    api[name] = (...args) => {
      if (state.mode) return settle(state, source).then((value) => runMatcher(name, state, value, args));
      return runMatcher(name, state, source, args);
    };
  }
  Object.defineProperty(api, "not", { get: () => makeAssertion(source, { ...state, negate: !state.negate }) });
  Object.defineProperty(api, "resolves", { get: () => makeAssertion(source, { ...state, mode: "resolves" }) });
  Object.defineProperty(api, "rejects", { get: () => makeAssertion(source, { ...state, mode: "rejects" }) });
  return api;
}

export function expect(actual, message) {
  return makeAssertion(actual, { negate: false, mode: null, prefix: message ?? "" });
}

expect.any = (cls) => new Any(cls);
expect.arrayContaining = (sample) => new ArrayContaining(sample);
expect.objectContaining = (sample) => new ObjectContaining(sample);
expect.stringContaining = (sample) => new StringContaining(sample);
expect.stringMatching = (sample) => new StringMatching(sample);
