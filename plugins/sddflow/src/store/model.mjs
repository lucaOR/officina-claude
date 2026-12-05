import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { dumpTables, parseToml, } from "./toml.mjs";

const file = (d) => join(d, "model.toml");

const empty = () => ({
  codes: {}, links: [], refines: [], areas: [], reqs: [], confirmations: [], checks: [],
});

const invalid = () => ({
  ...empty(),
  checks: [{ id: "K1", kind: "conflict", text: "model.toml is not valid", refs: [], status: "open", closedReason: "" }],
});

const isStr = (v) => typeof v === "string";
const isStrs = (v) => Array.isArray(v) && v.every(isStr);

function rowsOf(data, name) {
  const v = data[name];
  return Array.isArray(v) ? v : [];
}

function need(ok, v) {
  if (!ok) throw new Error("shape");
  return v;
}

/** Rows that fail their shape are skipped and named in `problems` as "<table>[<index>]". */
function parseModel(text) {
  const data = parseToml(text);
  const m = empty();
  const problems = [];
  if (typeof data.format === "number") m.format = data.format;
  const each = (name, add) => {
    const v = data[name];
    if (v !== undefined && !Array.isArray(v)) problems.push(name);
    rowsOf(data, name).forEach((r, i) => {
      try {
        if (typeof r !== "object" || r === null || Array.isArray(r)) throw new Error("shape");
        add(r);
      } catch {
        problems.push(`${name}[${i}]`);
      }
    });
  };
  each("code", (r) => {
    need(isStr(r.id) && isStr(r.code), 0);
    m.codes[r.id] = r.code;
  });
  each("link", (r) => {
    m.links.push(need(isStr(r.ticket) && isStr(r.criterion), { ticket: r.ticket, criterion: r.criterion }));
  });
  each("refine", (r) => {
    m.refines.push(need(isStr(r.criterion) && isStr(r.initiative), { criterion: r.criterion, initiative: r.initiative }));
  });
  each("area", (r) => {
    m.areas.push(need(isStr(r.id) && isStr(r.name) && isStrs(r.criteria), { id: r.id, name: r.name, criteria: r.criteria }));
  });
  each("req", (r) => {
    m.reqs.push(need(
      isStr(r.id) && isStr(r.criterion) && isStr(r.text) && (r.relation === "implements" || r.relation === "contradicts"),
      { id: r.id, criterion: r.criterion, relation: r.relation, text: r.text },
    ));
  });
  each("confirmation", (r) => {
    m.confirmations.push(need(
      (r.kind === "initiative" || r.kind === "criterion" || r.kind === "ticket") && isStr(r.id) && isStr(r.digest) && isStr(r.at) &&
        (r.brief === undefined || isStr(r.brief)),
      {
        kind: r.kind, id: r.id, digest: r.digest, at: r.at,
        ...(r.brief === undefined ? {} : { brief: r.brief }),
      },
    ));
  });
  each("check", (r) => {
    m.checks.push(need(
      isStr(r.id) && (r.kind === "hole" || r.kind === "conflict" || r.kind === "not-enough") && isStr(r.text) &&
        isStrs(r.refs) && (r.status === "open" || r.status === "closed") && isStr(r.closedReason),
      { id: r.id, kind: r.kind, text: r.text, refs: r.refs, status: r.status, closedReason: r.closedReason },
    ));
  });
  each("checkrun", (r) => {
    m.checkRun = need(isStr(r.digest) && isStr(r.at), { digest: r.digest, at: r.at });
  });
  each("briefreview", (r) => {
    m.briefReview = need(isStr(r.digest) && isStr(r.at), { digest: r.digest, at: r.at });
  });
  return { model: m, problems };
}

async function read(initDir) {
  let text;
  try {
    text = await readFile(file(initDir), "utf8");
  } catch (err) {
    return (err).code === "ENOENT" ? { kind: "missing" } : { kind: "bad" };
  }
  try {
    return { kind: "ok", ...parseModel(text) };
  } catch {
    return { kind: "bad" };
  }
}

/**
 * Never throws: a missing file is an empty model, an unparseable or unreadable one is empty plus one
 * open conflict (K1). A bad row is skipped and reported as an open conflict B<n>; other rows load.
 */
export async function loadModel(initDir) {
  const r = await read(initDir);
  if (r.kind === "missing") return empty();
  if (r.kind === "bad") return invalid();
  r.problems.forEach((p, i) => {
    r.model.checks.push({
      id: `B${i + 1}`, kind: "conflict", text: `model.toml row ${p} is not valid and was skipped`,
      refs: [], status: "open", closedReason: "",
    });
  });
  return r.model;
}

function serialize(m) {
  const t = (name, rows) => (rows.length === 0 ? "" : dumpTables(name, rows));
  return [
    m.format === undefined ? "" : `format = ${m.format}\n`,
    t("code", Object.entries(m.codes).map(([id, code]) => ({ id, code }))),
    t("link", m.links.map((x) => ({ ticket: x.ticket, criterion: x.criterion }))),
    t("refine", m.refines.map((x) => ({ criterion: x.criterion, initiative: x.initiative }))),
    t("area", m.areas.map((x) => ({ id: x.id, name: x.name, criteria: x.criteria }))),
    t("req", m.reqs.map((x) => ({ id: x.id, criterion: x.criterion, relation: x.relation, text: x.text }))),
    t("confirmation", m.confirmations.map((x) => ({ kind: x.kind, id: x.id, digest: x.digest, at: x.at, ...(x.brief === undefined ? {} : { brief: x.brief }) }))),
    t("check", m.checks.map((x) => ({ id: x.id, kind: x.kind, text: x.text, refs: x.refs, status: x.status, closedReason: x.closedReason }))),
    m.checkRun ? t("checkrun", [{ digest: m.checkRun.digest, at: m.checkRun.at }]) : "",
    m.briefReview ? t("briefreview", [{ digest: m.briefReview.digest, at: m.briefReview.at }]) : "",
  ].filter((x) => x !== "").join("\n");
}

/**
 * Load, mutate and save under the initiative lock. References are not checked here, because
 * the ids live in other stores; the caller passes the loaded model to validateModel.
 */
export function mutateModel(initDir, fn) {
  return withInitiativeLock(initDir, async () => {
    const r = await read(initDir);
    if (r.kind === "bad") throw new Error("model: model.toml is not valid; fix or remove it before changing the model");
    if (r.kind === "ok" && r.problems.length > 0) {
      throw new Error(`model: model.toml has rows that are not valid (${r.problems.join(", ")}); fix or remove them before changing the model`);
    }
    const m = r.kind === "ok" ? r.model : empty();
    fn(m);
    await atomicWrite(file(initDir), serialize(m));
    return m;
  });
}

/**
 * One open finding per row that names a Criterion or ticket not in `ids`. A hand edit never breaks loading.
 * `ids.initiative` is the initiative's Criteria; only when it is given is a refine row's initiative id checked.
 */
export function validateModel(m, ids) {
  const crit = new Set(ids.criteria);
  const tick = new Set(ids.tickets);
  const out = [];
  const c = (id) => (crit.has(id) ? [] : [id]);
  const t = (id) => (tick.has(id) ? [] : [id]);
  const row = (where, unknownRefs) => {
    if (unknownRefs.length === 0) return;
    out.push({
      id: `V${out.length + 1}`, kind: "conflict", text: `${where} names unknown ${unknownRefs.join(", ")}`,
      refs: unknownRefs, status: "open", closedReason: "",
    });
  };
  for (const l of m.links) row(`link ${l.ticket} -> ${l.criterion}`, [...t(l.ticket), ...c(l.criterion)]);
  const init = ids.initiative ? new Set(ids.initiative) : null;
  for (const r of m.refines) row(`refine ${r.criterion} -> ${r.initiative}`, [...c(r.criterion), ...(init && !init.has(r.initiative) ? [r.initiative] : [])]);
  for (const a of m.areas) row(`area ${a.id}`, a.criteria.flatMap(c));
  for (const r of m.reqs) row(`req ${r.id}`, c(r.criterion));
  for (const f of m.confirmations) {
    if (f.kind === "criterion") row(`confirmation ${f.id}`, c(f.id));
    else if (f.kind === "ticket") row(`confirmation ${f.id}`, t(f.id));
  }
  return out;
}

/**
 * Record that a checker run finished. `digest` is what the run vouches for (`checkDigest` over what it read at its start),
 * so a Criterion added or edited mid-run leaves the marker stale.
 */
export async function recordCheckRun(dir, at, digest) {
  await mutateModel(dir, (m) => {
    m.checkRun = { digest, at };
  });
}

/** Record that the clarifier read the Brief as it was when `digest` was taken. */
export async function recordBriefReview(initDir, digest, at = new Date().toISOString()) {
  await mutateModel(initDir, (m) => {
    m.briefReview = { digest, at };
  });
}
