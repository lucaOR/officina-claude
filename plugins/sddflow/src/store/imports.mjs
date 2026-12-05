import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { appendMemlog, readMemlog } from "./memlog.mjs";
import { dumpTables, parseToml } from "./toml.mjs";
import { addTicketAs, loadTickets } from "./tickets.mjs";

const KINDS = ["point", "criterion"];
const SOURCE_STATUSES = ["open", "in-progress", "done"];
const STATES = ["imported-unverified", "confirmed", "contradicted", "unknowable"];
// The nine keys imports.toml stores, in the plugin's order. `ruling` is derived, never stored.
const FIELDS = ["id", "kind", "text", "status", "date", "source", "commit", "state", "evidence"];
const ID = /^[PC][1-9][0-9]*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const PREFIX = { point: "P", criterion: "C" };
const TRACKER_PREFIX = /^\s*(?:AC|C|P)-?\p{Nd}+\s*[:.\-)]\s*/u;
export const MANUAL_SOURCE = "manual";
export const MANUAL_COMMIT = "0000000"; // sentinel, not a real commit
const DECISION = /^Decision: ([^\s:]+): ([\s\S]*)$/;
const ISSUED = /^(?:added|imported|removed) ([PC][1-9][0-9]*)\b/;

const file = (initDir) => join(initDir, "imports.toml");
const bad = () => new Error("imports: imports.toml is not valid");

/** Drop a leading tracker id such as "AC-17: "; keep text that is only a prefix. */
export function stripPrefix(text) {
  return text.replace(TRACKER_PREFIX, "") || text;
}

async function readStored(initDir) {
  let text;
  try {
    text = await readFile(file(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return [];
    throw err;
  }
  let data;
  try {
    data = parseToml(text);
  } catch {
    throw bad();
  }
  if (Object.keys(data).length === 0) return [];
  const entries = data.item;
  if (Object.keys(data).length !== 1 || !Array.isArray(entries)) throw bad();
  const seen = new Set();
  return entries.map((e) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw bad();
    const row = e;
    const keys = Object.keys(row);
    if (keys.length !== FIELDS.length || !FIELDS.every((k) => typeof row[k] === "string")) throw bad();
    const r = row;
    if (
      !ID.test(r.id) || seen.has(r.id) || !KINDS.includes(r.kind) ||
      !SOURCE_STATUSES.includes(r.status) || !STATES.includes(r.state)
    ) throw bad();
    seen.add(r.id);
    return {
      id: r.id, kind: r.kind, text: r.text, status: r.status,
      date: r.date, source: r.source, commit: r.commit, state: r.state, evidence: r.evidence,
    };
  });
}

async function writeStored(initDir, items) {
  await mkdir(initDir, { recursive: true });
  const rows = items.map((i) => Object.fromEntries(FIELDS.map((k) => [k, i[k]])));
  await atomicWrite(file(initDir), dumpTables("item", rows));
}

/** Items as stored, without the memlog-derived ruling (verify uses this so a bad memlog cannot block it). */
export async function readItems(initDir) {
  return (await readStored(initDir)).map((i) => ({ ...i, ruling: "" }));
}

/** Latest "Decision: <id>: <text>" per id; a later entry replaces an earlier one. */
export async function rulings(initDir) {
  const out = new Map();
  for (const e of await readMemlog(initDir)) {
    if (e.type === "decision") {
      const m = DECISION.exec(e.text);
      if (m) out.set(m[1], m[2]);
    } else if (e.type === "note") {
      const m = /^Deferred: ([^\s:]+)$/.exec(e.text);
      if (m) out.delete(m[1]); // a later deferral replaces an earlier ruling
    }
  }
  return out;
}

export async function loadItems(initDir) {
  const items = await readItems(initDir);
  if (items.length === 0) return items;
  const given = await rulings(initDir);
  return items.map((i) => ({ ...i, ruling: i.kind === "criterion" && i.state !== "imported-unverified" ? (given.get(i.id) ?? "") : "" }));
}

/** Read-modify-write of imports.toml under the initiative lock. */
export function rewriteItems(initDir, fn) {
  return withInitiativeLock(initDir, async () => {
    await writeStored(initDir, fn(await readItems(initDir)));
  });
}

function validDate(d) {
  if (!DATE.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/**
 * Write order as in the plugin: the ticket (points only), imports.toml, then the memlog note.
 * It is not transactional; the whole sequence holds the initiative lock so ids cannot collide.
 */
export function addItem(initDir, i) {
  if (!KINDS.includes(i.kind)) return Promise.reject(new Error("kind must be point or criterion"));
  if (typeof i.text !== "string" || !i.text) return Promise.reject(new Error("text must not be empty"));
  if (!SOURCE_STATUSES.includes(i.status)) return Promise.reject(new Error("status must be open, in-progress or done"));
  if (typeof i.date !== "string" || !validDate(i.date)) return Promise.reject(new Error("date must be a real date written YYYY-MM-DD"));
  if (typeof i.source !== "string" || !i.source) return Promise.reject(new Error("source must not be empty"));
  if (typeof i.commit !== "string" || !COMMIT.test(i.commit)) return Promise.reject(new Error("commit must be 7 to 40 lowercase hex digits"));
  return withInitiativeLock(initDir, async () => {
    const text = i.keepPrefix ? i.text : stripPrefix(i.text);
    const items = await readItems(initDir);
    const prefix = PREFIX[i.kind];
    const used = items.filter((x) => x.id.startsWith(prefix)).map((x) => Number(x.id.slice(1)));
    // An id the memlog names as added, imported or removed is retired even when imports.toml no longer
    // lists it, so a removed item's id is never issued again.
    for (const e of await readMemlog(initDir)) {
      const m = e.type === "note" ? ISSUED.exec(e.text) : null;
      if (m && (m[1]).startsWith(prefix)) used.push(Number((m[1]).slice(1)));
    }
    if (i.kind === "point") {
      for (const t of await loadTickets(initDir)) {
        if (/^P[0-9]+$/.test(t.id)) used.push(Number(t.id.slice(1)));
      }
    }
    const id = `${prefix}${Math.max(0, ...used) + 1}`;
    if (i.kind === "point") {
      await addTicketAs(initDir, id, {
        title: text.split("\n", 1)[0]?.slice(0, 80) || "imported point",
        type: "story", description: text,
        verify: "imported: check against the code", unknown: "imported, unverified",
      });
    }
    const item = {
      id, kind: i.kind, text, status: i.status, date: i.date, source: i.source,
      commit: i.commit, state: "imported-unverified", evidence: "", ruling: "",
    };
    await writeStored(initDir, [...items, item]);
    // A hand-added item (source "manual") has no commit: the app stores the sentinel 0000000 only because
    // imports.toml requires a hex commit, so the memlog must not claim it was imported from that commit.
    await appendMemlog(initDir, {
      type: "note", date: i.date, source: i.source, supersedes: null,
      text: i.source === MANUAL_SOURCE
        ? `added ${id} (${i.kind}) by hand, dated ${i.date}`
        : `imported ${id} (${i.kind}, was ${i.status}, dated ${i.date}) from commit ${i.commit}`,
    });
    return item;
  });
}

/** Change only the text of one stored item, under the initiative lock; every other key stays as written. */
export function editItemText(initDir, id, text) {
  if (typeof text !== "string" || !text) return Promise.reject(new Error("text must not be empty"));
  return rewriteItems(initDir, (items) => {
    if (!items.some((i) => i.id === id)) throw new Error(`no such item ${id}`);
    return items.map((i) => (i.id === id ? { ...i, text: stripPrefix(text) } : i));
  });
}

/** Delete one stored item, then log the removal; both under the initiative lock. Returns the removed item. */
export function removeItem(initDir, id, date) {
  return withInitiativeLock(initDir, async () => {
    const items = await readItems(initDir);
    const gone = items.find((i) => i.id === id);
    if (!gone) throw new Error(`no such item ${id}`);
    await writeStored(initDir, items.filter((i) => i.id !== id));
    await appendMemlog(initDir, {
      type: "note", date, source: MANUAL_SOURCE, supersedes: null,
      text: `removed ${id} (${gone.kind}) by hand, dated ${date}`,
    });
    return gone;
  });
}
