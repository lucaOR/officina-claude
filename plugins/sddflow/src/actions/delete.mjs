import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { labeller } from "../core/labels.mjs";
import { ticketKey } from "../core/ids.mjs";
import { stopWork } from "../state/stop.mjs";
import { archivePath, archiveStamp, moveToArchive, slugOf } from "../store/archive.mjs";
import { deletedEpicText, listEpics } from "../store/epics.mjs";
import { atomicWrite, withInitiativeLock } from "../store/fsx.mjs";
import { forgetLastLooked, readLastLooked } from "../store/lastlooked.mjs";
import { appendMemlog, readMemlog } from "../store/memlog.mjs";
import { mutateModel } from "../store/model.mjs";
import { epicDir, scopeOf, withScopeLock } from "../store/scope.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { deletedTicketText, removeTicket } from "../store/tickets.mjs";
import { removeTicketTime } from "../store/time.mjs";
import { parseInput, shape } from "./check.mjs";
import { ActionError } from "./error.mjs";
import { ticketId } from "./fields.mjs";
import { needTicket } from "./helpers.mjs";

/*
 * The deletes only the owner can ask for, from the page. Each puts what it deletes into <state>/archive/ instead of removing it,
 * after the runs and jobs that belong to it have been stopped (a ticket's data goes into a copy and its rows are removed).
 * None is an agent tool.
 */

const noInput = shape({});

/** Appends the retired-id note unless the memlog already holds one for `kind id`, so a retried delete writes it once. */
async function retireId(dir, kind, id, text, nowMs) {
  const prefix = `deleted ${kind} ${id} (`;
  if ((await readMemlog(dir)).some((e) => e.type === "note" && e.text.startsWith(prefix))) return;
  await appendMemlog(dir, { type: "note", date: new Date(nowMs).toISOString().slice(0, 10), source: "page", supersedes: null, text });
}

/** Runs `fn` while holding the lock of each listed epic, nested one after another. */
function withEpicLocks(initDir, ids, fn) {
  const [first, ...rest] = ids;
  if (first === undefined) return fn();
  return withInitiativeLock(epicDir(initDir, first), () => withEpicLocks(initDir, rest, fn));
}

/**
 * The shared sequence: stop the work, take the locks, move the folder, stop the work again (a job can be queued while the
 * move runs). `exists` is checked before and inside the locks, and a lock that cannot be taken because the folder is gone
 * is the same refusal, so two deletes at once leave one archive entry and one clear error.
 */
async function archiveThing({ ctx, target, thing, exists, missing, locked, move }) {
  const nowMs = ctx.now();
  if (!(await exists())) throw missing();
  const first = await stopWork(ctx.state, target, thing, nowMs);
  try {
    await locked(async () => {
      if (!(await exists())) throw missing();
      await move(nowMs);
    });
  } catch (e) {
    if (e?.code === "ENOENT" && !(await exists())) throw missing();
    throw e;
  }
  const second = await stopWork(ctx.state, target, thing, nowMs);
  return { stopped: first.stopped + second.stopped, removed: first.removed + second.removed };
}

/** Archives the initiative folder under `<state>/archive/initiatives/<slug>-<stamp>`; its runs stop and its jobs go. */
export async function deleteInitiative(initDir, input, ctx) {
  parseInput(noInput, input);
  const slug = slugOf(initDir);
  return archiveThing({
    ctx,
    target: { initiative: slug, initDir },
    thing: `initiative ${slug}`,
    exists: async () => existsSync(initDir),
    missing: () => new ActionError(`unknown initiative ${slug}`),
    locked: (fn) => withInitiativeLock(initDir, async () => withEpicLocks(initDir, (await listEpics(initDir)).map((e) => e.id), fn)),
    move: (nowMs) => moveToArchive(initDir, archivePath(ctx.state, "initiatives", `${slug}-${archiveStamp(nowMs)}`), ctx.rename),
  });
}

/**
 * Archives one epic folder under `<state>/archive/epics/<slug>-<epic>-<stamp>`. The retired-id note goes into the initiative
 * memlog first, so a failed move can never leave the id reissuable. Nothing at initiative level names an epic, so no
 * reference needs cleaning.
 */
export async function deleteEpic(dir, input, ctx) {
  parseInput(noInput, input);
  const { initDir, epic } = scopeOf(dir);
  const slug = slugOf(initDir);
  const titleOf = async () => (await listEpics(initDir)).find((e) => e.id === epic)?.title;
  return archiveThing({
    ctx,
    target: { initiative: slug, initDir, epic },
    thing: `epic ${epic}`,
    exists: async () => (await titleOf()) !== undefined,
    missing: () => new ActionError(`unknown epic ${epic}`),
    locked: (fn) => withScopeLock(dir, fn),
    move: async (nowMs) => {
      await retireId(initDir, "epic", epic, deletedEpicText(epic, await titleOf()), nowMs);
      await moveToArchive(dir, archivePath(ctx.state, "epics", `${slug}-${epic}-${archiveStamp(nowMs)}`), ctx.rename);
    },
  });
}

const ticketIn = shape({ ticket: ticketId });

/**
 * Deletes one ticket of an epic and every reference to it. Under the epic lock, after the row is checked again, a copy of the row and of what named it goes to
 * `<state>/archive/tickets/<slug>-<epic>-<id>-<stamp>/ticket.json`, then: the retired-id note, the model links,
 * confirmation and open checks, the time rows, the plan, the lastlooked digest and, last, the row (other rows lose it from
 * `after`). The note goes before the row, so a failure part-way can never leave the id reissuable, and the row goes last,
 * so a retry finds the ticket and finishes. A retry keeps the first archive copy and the first note.
 */
export async function deleteTicket(dir, input, ctx) {
  const { ticket: id } = parseInput(ticketIn, input);
  const { initDir, epic } = scopeOf(dir);
  const s = await loadSnapshot(dir);
  needTicket(s, id);
  const label = labeller(s)(id);
  if (s.items.some((i) => i.id === id)) throw new ActionError(`${label} is an imported point, not a ticket you can delete here`);
  const nowMs = ctx.now();
  const slug = slugOf(initDir);
  const stop = await stopWork(ctx.state, { initiative: slug, initDir, epic, ticket: id }, `ticket ${label}`, nowMs);
  const planPath = join(dir, "tickets", `${id}.plan.md`);
  const inLock = () => withScopeLock(dir, async () => {
    // Read again under the lock: a second delete of the same ticket finds the row gone and writes nothing.
    const now = await loadSnapshot(dir);
    needTicket(now, id);
    const row = now.tickets.find((t) => t.id === id);
    const copy = {
      ticket: row,
      plan: existsSync(planPath) ? await readFile(planPath, "utf8") : null,
      time: {
        estimates: now.time.estimates.filter((r) => r.ticket === id), work: now.time.work.filter((r) => r.ticket === id),
        spans: now.time.spans.filter((r) => r.ticket === id),
      },
      links: now.model.links.filter((l) => l.ticket === id),
      confirmations: now.model.confirmations.filter((c) => c.kind === "ticket" && c.id === id),
      checks: now.model.checks.filter((c) => c.status === "open" && c.refs.includes(id)),
      after: now.tickets.filter((t) => t.after.includes(id)).map((t) => t.id),
      lastLooked: (await readLastLooked(dir))?.[ticketKey(id)] ?? null,
    };
    // A retry finds the copy of the first attempt and keeps it, so one ticket never has two archive entries.
    const kept = archivePath(ctx.state, "tickets", "");
    const prefix = `${slug}-${epic}-${id}-`;
    const earlier = (await readdir(kept).catch(() => [])).filter((n) => n.startsWith(prefix) && existsSync(join(kept, n, "ticket.json")));
    if (earlier.length === 0) {
      const folder = archivePath(ctx.state, "tickets", `${prefix}${archiveStamp(nowMs)}`);
      await mkdir(folder, { recursive: true });
      await atomicWrite(join(folder, "ticket.json"), `${JSON.stringify(copy, null, 2)}\n`);
    }
    await retireId(dir, "ticket", id, deletedTicketText(id, row.title), nowMs);
    await mutateModel(dir, (m) => {
      m.links = m.links.filter((l) => l.ticket !== id);
      m.confirmations = m.confirmations.filter((c) => !(c.kind === "ticket" && c.id === id));
      for (const c of m.checks) {
        if (c.status === "open" && c.refs.includes(id)) {
          c.status = "closed";
          c.closedReason = `${label} deleted`;
        }
      }
    });
    await removeTicketTime(dir, id);
    await rm(planPath, { force: true });
    await forgetLastLooked(dir, ticketKey(id));
    // The row goes last: a failure above leaves it in place, so a retry finds the ticket and finishes the sweep.
    await removeTicket(dir, id);
  });
  try {
    await inLock();
  } catch (e) {
    // The epic went away between the first read and the lock: the same refusal archiveThing gives.
    if (e?.code === "ENOENT" && !existsSync(dir)) throw new ActionError(`unknown epic ${epic}`);
    throw e;
  }
  return stop;
}

/** The page's delete actions: the initiative one runs on the initiative folder, the other two on an epic folder. */
export const DELETE_ACTIONS = {
  deleteInitiative: { run: deleteInitiative, level: "initiative" },
  deleteEpic: { run: deleteEpic, level: "epic" },
  deleteTicket: { run: deleteTicket, level: "epic" },
};

/** The input check of each delete the page renders a control for. */
export const DELETE_INPUT_CHECKS = { deleteInitiative: noInput, deleteEpic: noInput, deleteTicket: ticketIn };
