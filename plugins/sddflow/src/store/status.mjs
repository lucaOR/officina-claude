import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { loadTickets } from "./tickets.mjs";

export const STATUSES = [
  "draft", "ready-for-dev", "in-progress", "in-review", "built", "done", "blocked", "dropped",
];

const HEADER = "<!-- written only by sddflow -->";
const PREFIX = "status: ";

const planPath = (initDir, id) => join(initDir, "tickets", `${id}.plan.md`);
const corrupt = (id) => new Error(`plan: ${id} has a corrupt plan file`);

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (err) {
    if ((err).code === "ENOENT") return false;
    throw err;
  }
}

/** Returns the status and the rest of the file after line 2's text (kept verbatim on rewrite). */
async function readPlan(path, id) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await readFile(path));
  } catch {
    throw corrupt(id);
  }
  const i0 = text.indexOf("\n");
  if (i0 === -1 || text.slice(0, i0) !== HEADER) throw corrupt(id);
  const i1 = text.indexOf("\n", i0 + 1);
  const line1 = i1 === -1 ? text.slice(i0 + 1) : text.slice(i0 + 1, i1);
  if (!line1.startsWith(PREFIX)) throw corrupt(id);
  const value = line1.slice(PREFIX.length);
  if (!(STATUSES).includes(value)) throw corrupt(id);
  return { status: value, rest: i1 === -1 ? "" : text.slice(i1) };
}

async function known(initDir, id) {
  const t = (await loadTickets(initDir)).find((x) => x.id === id);
  if (!t) throw new Error("unknown id");
  return t;
}

export async function getStatus(initDir, id) {
  await known(initDir, id);
  const path = planPath(initDir, id);
  if (!(await exists(path))) return "draft";
  return (await readPlan(path, id)).status;
}

export function markStatus(
  initDir,
  id,
  status,
  actor,
) {
  return withInitiativeLock(initDir, async () => {
    const t = await known(initDir, id);
    if (!(STATUSES).includes(status)) {
      throw new Error(`status must be one of ${STATUSES.join(", ")}`);
    }
    if (actor === "agent" && (status === "done" || status === "dropped")) {
      throw new Error(`only the user can mark a ticket ${status}`);
    }
    const path = planPath(initDir, id);
    const has = await exists(path);
    if (status === "done" && !has) throw new Error(`plan: ${id} has no plan file, so it cannot be done`);
    if ((status === "ready-for-dev" || status === "in-progress") && t.unknown) {
      throw new Error(`unknown: ${id} has an open unknown, resolve it before ${status}`);
    }
    if (status === "draft" && !has) return;
    const rest = has ? (await readPlan(path, id)).rest : "";
    await mkdir(join(initDir, "tickets"), { recursive: true });
    await atomicWrite(path, `${HEADER}\n${PREFIX}${status}${rest}`);
  });
}

/**
 * Append "Decision: <date>: <text>" to a ticket's plan, status header untouched. Refuses a ticket
 * with no plan file (nothing is created) and an in-progress one (its plan is never edited).
 */
export function appendPlanDecision(initDir, id, date, text) {
  return withInitiativeLock(initDir, async () => {
    await known(initDir, id);
    const path = planPath(initDir, id);
    if (!(await exists(path))) throw new Error(`plan: ${id} has no plan file, so nothing was written`);
    const { status, rest } = await readPlan(path, id);
    if (status === "in-progress") {
      throw new Error(
        `${id} is in-progress and its plan is never edited; record the decision in the memlog only`,
      );
    }
    const body = rest.endsWith("\n") ? rest : `${rest}\n`;
    await atomicWrite(path, `${HEADER}\n${PREFIX}${status}${body}Decision: ${date}: ${text}\n`);
    return `tickets/${id}.plan.md`;
  });
}

/**
 * Create a minimal plan file (draft header) when the ticket has none, so a ticket imported without
 * one can be completed. The format is the one markStatus writes, which the plugin's CLI reads.
 */
export function ensurePlan(initDir, id) {
  return withInitiativeLock(initDir, async () => {
    await known(initDir, id);
    const path = planPath(initDir, id);
    if (await exists(path)) return;
    await mkdir(join(initDir, "tickets"), { recursive: true });
    await atomicWrite(path, `${HEADER}\n${PREFIX}draft\n`);
  });
}
