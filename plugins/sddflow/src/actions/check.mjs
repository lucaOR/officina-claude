import { ActionError } from "./error.mjs";

/** Validates one value and returns it typed; throws an ActionError (400) "<path>: <why>" on the first problem. */

/** A JSON Schema fragment, as the writer's `tools/list` advertises an action's input. */

// Each combinator records the schema of the check it returns here, so one source gives both the validation and what the model is told.
const META = new WeakMap();

/** Records `schema` (and whether a missing value is fine) for `c` and returns `c`. */
function tag(c, schema, optional = false) {
  META.set(c, { schema, optional });
  return c;
}

/** The JSON Schema of a check built with the combinators below; undefined for a hand-written check. */
export function schemaOf(c) {
  return META.get(c)?.schema;
}

/** True when a missing value is accepted (`opt` and `dflt`), so the key is not listed as required. */
export function isOptional(c) {
  return META.get(c)?.optional ?? false;
}

const fail = (path, why) => {
  throw new ActionError(`${path}: ${why}`);
};

export function parseInput(check, input) {
  return check(input, "input");
}

export function str(o = {}) {
  const schema = { type: "string" };
  if (o.min !== undefined) schema.minLength = o.min;
  if (o.max !== undefined) schema.maxLength = o.max;
  if (o.pattern) schema.pattern = o.pattern[0].source;
  return tag((value, path) => {
    if (typeof value !== "string") return fail(path, "expected a string");
    const s = o.trim ? value.trim() : value;
    if (o.min !== undefined && s.length < o.min) return fail(path, o.min === 1 ? "must not be empty" : `must be at least ${o.min} characters`);
    if (o.max !== undefined && s.length > o.max) return fail(path, `must be at most ${o.max} characters`);
    if (o.pattern && !o.pattern[0].test(s)) return fail(path, o.pattern[1]);
    if (o.oneLine && /[\r\n]/.test(s)) return fail(path, "must be a single line");
    return s;
  }, schema);
}

export function num(o = {}) {
  const schema = { type: o.int ? "integer" : "number" };
  if (o.positive) schema.exclusiveMinimum = 0;
  if (o.min !== undefined) schema.minimum = o.min;
  return tag((value, path) => {
    if (typeof value !== "number" || !Number.isFinite(value)) return fail(path, "expected a finite number");
    if (o.int && !Number.isSafeInteger(value)) return fail(path, "must be an integer");
    if (o.positive && !(value > 0)) return fail(path, "must be positive");
    if (o.min !== undefined && value < o.min) return fail(path, `must be at least ${o.min}`);
    return value;
  }, schema);
}

export function bool() {
  return tag((value, path) => (typeof value === "boolean" ? value : fail(path, "expected true or false")), { type: "boolean" });
}

export function oneOf(vs) {
  return tag((value, path) => (vs).includes(value) ? (value) : fail(path, `must be one of ${vs.join(", ")}`), { type: "string", enum: [...vs] });
}

export function list(item, o = {}) {
  const inner = schemaOf(item);
  const schema = { type: "array", ...(inner ? { items: inner } : {}) };
  if (o.min !== undefined) schema.minItems = o.min;
  if (o.max !== undefined) schema.maxItems = o.max;
  return tag((value, path) => {
    if (!Array.isArray(value)) return fail(path, "expected a list");
    if (o.min !== undefined && value.length < o.min) return fail(path, `must have at least ${o.min} items`);
    if (o.max !== undefined && value.length > o.max) return fail(path, `must have at most ${o.max} items`);
    return value.map((v, i) => item(v, `${path}.${i}`));
  }, schema);
}

export function opt(c) {
  return tag((value, path) => (value === undefined ? undefined : c(value, path)), schemaOf(c), true);
}

/** `null` passes as it is; any other value goes to `c`. */
export function nullable(c) {
  const inner = schemaOf(c);
  return tag((value, path) => (value === null ? null : c(value, path)), inner ? { anyOf: [inner, { type: "null" }] } : undefined);
}

export function dflt(c, d) {
  // An object or array default is copied per parse, so a caller that changes its result never changes the default.
  const inner = schemaOf(c);
  return tag((value, path) => (value === undefined ? (typeof d === "object" && d !== null ? structuredClone(d) : d) : c(value, path)), inner ? { ...inner, default: d } : undefined, true);
}

export function refine(c, ok, message) {
  return tag((value, path) => {
    const v = c(value, path);
    return ok(v) ? v : fail(path, message);
  }, schemaOf(c), isOptional(c));
}

/**
 * An object with the named keys, a missing key reads as undefined. By default it is strict: any other own key is refused.
 * With `strip` an unknown own key is ignored instead and never copied into the result, which is how a reply from an agent
 * is read (it may carry extra keys); a known key of the wrong type is still refused.
 */
export function shape(s, o = {}) {
  const properties = {};
  for (const key of Object.keys(s)) properties[key] = schemaOf(s[key]) ?? {};
  const required = Object.keys(s).filter((key) => !isOptional(s[key]));
  const schema = { type: "object", properties, ...(required.length > 0 ? { required } : {}), additionalProperties: o.strip === true };
  return tag((value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return fail(path, "expected an object");
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return fail(path, "expected an object");
    if (!o.strip) for (const key of Object.keys(value)) {
      if (!Object.hasOwn(s, key)) return fail(path === "input" ? key : `${path}.${key}`, "unrecognized key");
    }
    const out = {};
    for (const key of Object.keys(s)) {
      const v = Object.hasOwn(value, key) ? (value)[key] : undefined;
      const r = s[key](v, path === "input" ? key : `${path}.${key}`);
      if (r !== undefined) out[key] = r;
    }
    return out;
  }, schema);
}
