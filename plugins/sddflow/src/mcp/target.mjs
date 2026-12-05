// Turns the arguments of a tool call into the folder it acts on. No path is ever built from input.
import { ActionError } from "../actions/error.mjs";
import { listEpics } from "../store/epics.mjs";
import { listInitiatives } from "../store/initiative.mjs";
import { EPIC_ID, epicDir } from "../store/scope.mjs";
import { isFresh, readRun, runTimeoutMs } from "../state/records.mjs";

/** The three properties every read and text tool may carry, as JSON Schema; `initiative` is listed as required by the text tools only. */
export const TARGET_PROPERTIES = {
  run: { type: "string", description: "A run id from start_run; the tool then acts on that run's folder. Give run, or initiative (with epic), never both." },
  initiative: { type: "string", description: "The slug of an initiative, as list_initiatives gives it." },
  epic: { type: "string", description: "An epic id such as E1, to act on that epic instead of the initiative." },
};

/** Refuses any key outside `allowed`, so a misspelt argument is never silently ignored. */
export function onlyKeys(args, allowed) {
  const extra = Object.keys(args).find((k) => !allowed.includes(k));
  if (extra !== undefined) throw new ActionError(`${extra}: unrecognized key`);
}

/** The open run `id` names, or an ActionError "run <id> is not open: <status>". */
export async function openRun(ctx, id) {
  if (typeof id !== "string") throw new ActionError("run: expected a string");
  const record = await readRun(ctx.state, id);
  if (record && isFresh(record, ctx.now(), runTimeoutMs(process.env))) return record;
  const status = record === null ? "not found" : record.status === "running" ? "expired" : record.status;
  throw new ActionError(`run ${id} is not open: ${status}`);
}

export async function resolveTarget(ctx, args) {
  const { run, initiative, epic } = args;
  if (run !== undefined) {
    if (initiative !== undefined || epic !== undefined) throw new ActionError("give run, or initiative and epic, not both");
    const record = await openRun(ctx, run);
    return { initDir: record.initDir, dir: record.dir, epic: record.epic, run: record };
  }
  if (typeof initiative !== "string") throw new ActionError("initiative: expected a slug (list_initiatives names them)");
  const found = (await listInitiatives(ctx.project)).find((i) => i.slug === initiative);
  if (!found) throw new ActionError(`unknown initiative: ${initiative}`);
  if (epic === undefined) return { initDir: found.dir, dir: found.dir };
  if (typeof epic !== "string" || !EPIC_ID.test(epic) || !(await listEpics(found.dir)).some((e) => e.id === epic)) {
    throw new ActionError(`unknown epic: ${String(epic)}`);
  }
  return { initDir: found.dir, dir: epicDir(found.dir, epic), epic };
}
