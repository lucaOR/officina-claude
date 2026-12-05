import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { readMemlog } from "./memlog.mjs";
import { dumpTables, parseToml, } from "./toml.mjs";

const TYPES = ["story", "spike", "bug"];
const RISKS = ["low", "medium", "high"];
const ID = /^[A-Z]+[1-9][0-9]*$/;
const FIELDS = [
  "id", "title", "type", "description", "covers", "after", "verify",
  "hitl", "risk", "unknown", "companions",
];

const ticketsFile = (initDir) => join(initDir, "tickets", "tickets.toml");
const bad = (what) => new Error(`tickets: ${what}`);

/** Check keys and value types of one entry and fill the defaults. */
function typed(raw, fail) {
  for (const name of ["id", "title", "type"]) if (!(name in raw)) throw fail(name);
  const str = (name, dflt) => {
    const v = raw[name];
    if (v === undefined) return dflt;
    if (typeof v !== "string") throw fail(name);
    return v;
  };
  const seq = (name) => {
    const v = raw[name];
    if (v === undefined) return [];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) throw fail(name);
    return [...(v)];
  };
  if (raw.hitl !== undefined && typeof raw.hitl !== "boolean") throw fail("hitl");
  return {
    id: str("id", ""), title: str("title", ""), type: str("type", ""),
    description: str("description", ""), covers: seq("covers"), after: seq("after"),
    verify: str("verify", ""),
    hitl: raw.hitl === true, risk: str("risk", "low"), unknown: str("unknown", ""),
    companions: seq("companions"),
  };
}

export async function loadTickets(initDir) {
  let text;
  try {
    text = await readFile(ticketsFile(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return [];
    throw err;
  }
  let data;
  try {
    data = parseToml(text);
  } catch {
    throw bad("tickets.toml is not valid");
  }
  if (Object.keys(data).length === 0) return [];
  const entries = data.ticket;
  if (Object.keys(data).length !== 1 || !Array.isArray(entries)) throw bad("tickets.toml is not valid");
  return entries.map((e) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw bad("tickets.toml is not valid");
    const row = e;
    if (!Object.keys(row).every((k) => FIELDS.includes(k))) throw bad("tickets.toml is not valid");
    return typed(row, () => bad("tickets.toml is not valid"));
  });
}

function dumpRow(t) {
  const full = {
    id: t.id, title: t.title, type: t.type, description: t.description,
    covers: t.covers ?? [], after: t.after ?? [],
    verify: t.verify, hitl: t.hitl ?? false, risk: t.risk ?? "low",
    unknown: t.unknown, companions: t.companions ?? [],
  };
  const dflt = {
    description: "", covers: [], after: [], verify: "", hitl: false,
    risk: "low", unknown: "", companions: [],
  };
  const out = {};
  for (const name of FIELDS) {
    const v = full[name];
    const d = dflt[name];
    if (d !== undefined && JSON.stringify(v) === JSON.stringify(d)) continue;
    out[name] = v;
  }
  return out;
}

async function save(initDir, items) {
  await mkdir(join(initDir, "tickets"), { recursive: true });
  await atomicWrite(ticketsFile(initDir), dumpTables("ticket", items.map(dumpRow)));
}

function validate(entry, existing) {
  const t = entry;
  if (!TYPES.includes(t.type)) throw new Error(`type must be one of ${TYPES.join(", ")}`);
  if (!t.title || t.title.includes("\n")) throw new Error("title must be one non-empty line");
  if (!RISKS.includes(t.risk ?? "low")) throw new Error(`risk must be one of ${RISKS.join(", ")}`);
  if (!t.verify) throw new Error("verify is required");
  const after = t.after ?? [];
  if (new Set(after).size !== after.length || after.some((a) => !existing.some((x) => x.id === a))) {
    throw new Error("after must list distinct existing ticket ids");
  }
  const covers = t.covers ?? [];
  if (new Set(covers).size !== covers.length) throw new Error("covers must list distinct requirement ids");
  if (t.unknown.includes("\n")) throw new Error("unknown must be a single line");
}

const DELETED_TICKET = /^deleted ticket (T[1-9][0-9]*)\b/;

/** The memlog note that retires a deleted ticket's id so addTicket never issues it again. */
export function deletedTicketText(id, title) {
  return `deleted ticket ${id} (${title}) by the owner`;
}

/** Next free id: T<n>, one above the highest in use or named by a deleted-ticket note in the memlog. */
export async function nextTicketId(initDir, existing) {
  let max = 0;
  for (const t of existing) {
    const m = /^T([1-9][0-9]*)$/.exec(t.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  for (const e of await readMemlog(initDir)) {
    const m = e.type === "note" ? DELETED_TICKET.exec(e.text) : null;
    if (m) max = Math.max(max, Number(m[1].slice(1)));
  }
  return `T${max + 1}`;
}

export function addTicket(initDir, t) {
  return withInitiativeLock(initDir, async () => {
    const current = await loadTickets(initDir);
    validate(t, current);
    const id = await nextTicketId(initDir, current);
    if (!ID.test(id)) throw new Error("id");
    await save(initDir, [...current, { ...t, id }]);
    return id;
  });
}

/** Add a row under an id the caller chose (the importer's P<n>); the id must be free. */
export function addTicketAs(initDir, id, t) {
  return withInitiativeLock(initDir, async () => {
    const current = await loadTickets(initDir);
    if (!ID.test(id) || current.some((x) => x.id === id)) throw new Error("id must be a free ticket id");
    validate(t, current);
    await save(initDir, [...current, { ...t, id }]);
  });
}

function modify(initDir, id, fn) {
  return withInitiativeLock(initDir, async () => {
    const current = await loadTickets(initDir);
    const target = current.find((t) => t.id === id);
    if (!target) throw new Error("unknown id");
    const next = fn(target, current);
    await save(initDir, current.map((t) => (t.id === id ? next : t)));
  });
}

/** Deletes a row and strips its id from every other row's `after` and `companions`, under the lock; throws `unknown id` when the row is missing. */
export function removeTicket(initDir, id) {
  return withInitiativeLock(initDir, async () => {
    const current = await loadTickets(initDir);
    if (!current.some((t) => t.id === id)) throw new Error("unknown id");
    await save(initDir, current.filter((t) => t.id !== id).map((t) => ({ ...t, after: t.after.filter((a) => a !== id), companions: t.companions.filter((c) => c !== id) })));
  });
}

export function dropTicket(initDir, id, reason) {
  return modify(initDir, id, (t) => {
    if (!reason || reason.includes("\n")) throw new Error("reason must be one non-empty line");
    const line = `Dropped: ${reason}`;
    return { ...t, description: t.description ? `${t.description}\n${line}` : line };
  });
}

/** The user's rewrite of a ticket's text fields; every other field of the row stays as stored. */
export function editTicket(initDir, id, fields) {
  return modify(initDir, id, (t, all) => {
    const next = { ...t, ...fields };
    validate(next, all);
    return next;
  });
}

export function setUnknown(initDir, id, unknown) {
  return modify(initDir, id, (t) => {
    if (unknown.includes("\n")) throw new Error("unknown must be a single line");
    return { ...t, unknown };
  });
}

/** Agent path: record an unknown on a ticket that has none; only the user changes or clears one. */
export function recordUnknown(initDir, id, unknown) {
  return modify(initDir, id, (t) => {
    const text = unknown.trim();
    if (!text) throw new Error("unknown must not be empty");
    if (/[\r\n]/.test(text)) throw new Error("unknown must be a single line");
    if (t.unknown) throw new Error("this ticket already has an unknown: only the user changes or clears it");
    return { ...t, unknown: text };
  });
}
