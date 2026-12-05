import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { dumpTables, parseToml } from "./toml.mjs";

const file = (d) => join(d, "time.toml");
const bad = (why) => new Error(`time: time.toml is not valid (${why})`);
const EMPTY = () => ({ estimates: [], work: [], spans: [] });

function rows(data, key) {
  const v = data[key];
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw bad(`${key} is not a table list`);
  return v.map((r) => {
    if (typeof r !== "object" || r === null || Array.isArray(r)) throw bad(`${key} row`);
    return r;
  });
}
const str = (o, k, what) => {
  if (typeof o[k] !== "string") throw bad(`${what}.${k}`);
  return o[k];
};
const hrs = (o, what) => {
  const h = o.hours;
  if (typeof h !== "number" || !Number.isFinite(h) || h < 0) throw bad(`${what}.hours`);
  return h;
};

export async function loadTime(initDir) {
  let text;
  try {
    text = await readFile(file(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return EMPTY();
    throw err;
  }
  let data;
  try {
    data = parseToml(text);
  } catch {
    throw bad("unparsable");
  }
  const unknown = Object.keys(data).filter((k) => !["estimate", "work", "span"].includes(k));
  if (unknown.length > 0) throw bad(`unknown table ${unknown[0]}`);
  return {
    estimates: rows(data, "estimate").map((o) => {
      if ((o.by !== "user" && o.by !== "agent") || typeof o.accepted !== "boolean") throw bad("estimate.by/accepted");
      return {
        ticket: str(o, "ticket", "estimate"), hours: hrs(o, "estimate"), by: o.by, at: str(o, "at", "estimate"),
        reason: str(o, "reason", "estimate"), accepted: o.accepted,
      };
    }),
    work: rows(data, "work").map((o) => ({
      ticket: str(o, "ticket", "work"), date: str(o, "date", "work"), hours: hrs(o, "work"), note: str(o, "note", "work"),
    })),
    spans: rows(data, "span").map((o) => ({
      ticket: str(o, "ticket", "span"), started: str(o, "started", "span"), ended: str(o, "ended", "span"),
    })),
  };
}

async function save(initDir, t) {
  const text = [
    dumpTables("estimate", t.estimates.map((e) => ({
      ticket: e.ticket, hours: e.hours, by: e.by, at: e.at, reason: e.reason, accepted: e.accepted,
    }))),
    dumpTables("work", t.work.map((w) => ({ ticket: w.ticket, date: w.date, hours: w.hours, note: w.note }))),
    dumpTables("span", t.spans.map((s) => ({ ticket: s.ticket, started: s.started, ended: s.ended }))),
  ].join("\n");
  await atomicWrite(file(initDir), text);
}

const modify = (initDir, fn) =>
  withInitiativeLock(initDir, async () => {
    const t = await loadTime(initDir);
    fn(t);
    await save(initDir, t);
  });

const checkHours = (h, positive) => {
  if (typeof h !== "number" || !Number.isFinite(h) || h < 0 || (positive && h === 0)) {
    throw new Error(positive ? "hours must be a finite number above 0" : "hours must be a finite number, 0 or more");
  }
};

/** Agent entry point: always stored unaccepted. Only by="agent" is allowed. */
export function proposeEstimate(
  initDir,
  rev,
) {
  if (rev.by !== "agent") return Promise.reject(new Error('a proposal must have by "agent"'));
  try {
    checkHours(rev.hours, true);
  } catch (e) {
    return Promise.reject(e);
  }
  return modify(initDir, (t) => {
    t.estimates.push({
      ticket: rev.ticket, hours: rev.hours, by: "agent", at: new Date().toISOString(), reason: rev.reason ?? "", accepted: false,
    });
  });
}

/** User only. Accepts the latest unaccepted proposal for the ticket. */
export function acceptEstimate(initDir, ticket, at) {
  return modify(initDir, (t) => {
    for (let i = t.estimates.length - 1; i >= 0; i--) {
      const e = t.estimates[i];
      if (e.ticket === ticket && !e.accepted) {
        t.estimates[i] = { ...e, accepted: true, at };
        return;
      }
    }
    throw new Error(`no unaccepted estimate proposal for ${ticket}`);
  });
}

/** User only. Writes a new accepted revision by the user. */
export function setEstimate(initDir, ticket, hours, reason) {
  try {
    checkHours(hours, true);
  } catch (e) {
    return Promise.reject(e);
  }
  return modify(initDir, (t) => {
    t.estimates.push({ ticket, hours, by: "user", at: new Date().toISOString(), reason, accepted: true });
  });
}

/** User only. */
export function logWork(initDir, w) {
  try {
    checkHours(w.hours, false);
  } catch (e) {
    return Promise.reject(e);
  }
  return modify(initDir, (t) => {
    t.work.push({ ticket: w.ticket, date: w.date, hours: w.hours, note: w.note ?? "" });
  });
}

/** Drops every estimate, work row and span of a deleted ticket. */
export function removeTicketTime(initDir, ticket) {
  return modify(initDir, (t) => {
    t.estimates = t.estimates.filter((r) => r.ticket !== ticket);
    t.work = t.work.filter((r) => r.ticket !== ticket);
    t.spans = t.spans.filter((r) => r.ticket !== ticket);
  });
}

/** User only. Throws when the ticket already has an open span (`ended` is ""). */
export function startTask(initDir, ticket, at) {
  return modify(initDir, (t) => {
    if (t.spans.some((s) => s.ticket === ticket && s.ended === "")) throw new Error(`${ticket} is already started`);
    t.spans.push({ ticket, started: at, ended: "" });
  });
}

/** User only. Throws when the ticket has no open span. */
export function endTask(initDir, ticket, at) {
  return modify(initDir, (t) => {
    const s = t.spans.find((x) => x.ticket === ticket && x.ended === "");
    if (!s) throw new Error(`${ticket} has no open span`);
    s.ended = at;
  });
}
