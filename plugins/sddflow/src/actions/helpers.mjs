import { assignCodes } from "../core/codes.mjs";
import { criteriaOf, unknownCriteria } from "../core/model.mjs";
import { addItem, MANUAL_COMMIT, MANUAL_SOURCE, removeItem, } from "../store/imports.mjs";
import { EpicError } from "../store/epics.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { mutateModel } from "../store/model.mjs";
import { scopeOf, withScopeLock } from "../store/scope.mjs";
import { ActionError } from "./error.mjs";

export { ActionError };

/** Where an action runs: on the initiative, on an epic, or on either. */
/** `input` is the check the action parses its body with; the writer turns it into the tool's JSON Schema. */

export const now = () => new Date().toISOString();

/** Refuses an action that runs at the other level than the folder it was given. */
export function checkLevel(initDir, name, level) {
  if (level !== "both" && level !== scopeOf(initDir).level) {
    throw new ActionError(level === "epic" ? `${name} runs on an epic, not on the initiative` : `${name} runs on the initiative, not on an epic`);
  }
}

export function needCriteria(s, ids) {
  const missing = unknownCriteria(s, ids);
  if (missing.length > 0) throw new ActionError(`unknown Criterion ${missing.join(", ")}`);
}
/** At an epic: every id must be an initiative Criterion (the epic snapshot carries them in `up`). */
export function needInitiativeCriteria(s, ids) {
  const known = new Set((s.up?.items ?? []).map((i) => i.id));
  const missing = ids.find((c) => !known.has(c));
  if (missing) throw new ActionError(`unknown initiative Criterion ${missing}`);
}
/** Replace the refine rows of one epic Criterion by one row per distinct initiative id. */
export async function setRefineRows(dir, criterion, refines) {
  await mutateModel(dir, (m) => {
    m.refines = [...m.refines.filter((r) => r.criterion !== criterion), ...[...new Set(refines)].map((initiative) => ({ criterion, initiative }))];
  });
}
/**
 * Add a hand-written or imported Criterion to an epic together with its refine rows, so none is left without refines:
 * the item goes in first, and when the refine write fails the item is taken out again before the error is rethrown.
 */
export async function addRefiningItem(dir, item, refines) {
  const added = await addItem(dir, item);
  try {
    await setRefineRows(dir, added.id, refines);
  } catch (err) {
    await removeItem(dir, added.id, item.date).catch(() => undefined);
    throw err;
  }
  return added;
}
export function needTicket(s, t) {
  if (!s.tickets.some((x) => x.id === t)) throw new ActionError(`unknown ticket ${t}`);
}

/**
 * One model write: load the snapshot to check the named ids, then change the model under the lock.
 * The first write persists the Criterion codes, which loadSnapshot only assigns in memory. A model.toml
 * that is invalid or has bad rows makes mutateModel throw, and that error is not swallowed.
 */
export async function writeModel(initDir, check, fn) {
  await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    check(s);
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteriaOf(s), m.codes);
      fn(m, s);
    });
  });
}

/** The store's refusals of what the caller gave (blank title, unknown epic) are 400s; filesystem and lock failures propagate as they are. */
export async function wrapEpicErrors(fn) {
  try {
    return await fn();
  } catch (err) {
    throw err instanceof EpicError ? new ActionError(err.message) : err;
  }
}

/**
 * Add a Criterion to the items store after validation: with `refines` (an epic) the item and its refine rows go in
 * together, otherwise the item alone. The caller holds nothing; this takes the lock and checks the initiative ids.
 */
export async function addCriterionItem(dir, text, refines) {
  const item = { kind: "criterion", text, status: "open", date: now().slice(0, 10), source: MANUAL_SOURCE, commit: MANUAL_COMMIT };
  return await withScopeLock(dir, async () => {
    if (refines === undefined) return await addItem(dir, item);
    needInitiativeCriteria(await loadSnapshot(dir), refines);
    return await addRefiningItem(dir, item, refines);
  });
}
