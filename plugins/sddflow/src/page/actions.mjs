import { ActionError } from "../actions/error.mjs";
import { checkLevel, } from "../actions/helpers.mjs";
import { DELETE_ACTIONS } from "../actions/delete.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../actions/signoff.mjs";

/**
 * The route table for POST /api/initiative/:slug/actions/:name: what only the person decides (sign-offs and deletes) and what the page
 * remembers about what was seen. The text actions and the run actions are not here: the writer and the queue own them, so
 * the page cannot be used to write text or start an agent. A null prototype keeps `__proto__` and `constructor` out.
 */
export const PAGE_ACTIONS = Object.freeze(Object.assign(Object.create(null), SIGNOFF_ACTIONS, VIEW_ACTIONS, DELETE_ACTIONS));

/** Runs one page action in the initiative or epic folder: level check, then the entry, which checks its own body. */
export async function runPageAction(initDir, name, body, ctx) {
  const entry = PAGE_ACTIONS[name];
  if (entry === undefined) throw new ActionError(`unknown action ${name}`, 404);
  checkLevel(initDir, name, entry.level);
  return await entry.run(initDir, body, ctx);
}
