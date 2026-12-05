import { clusteringBefore, linkCriteriaBefore, recheckLinksBefore, recheckTicketBefore, RUN_ACTIONS, splitBefore } from "../../src/actions/runs.mjs";
import { checkLevel, } from "../../src/actions/helpers.mjs";
import { ActionError } from "../../src/actions/error.mjs";
import { SIGNOFF_ACTIONS, VIEW_ACTIONS } from "../../src/actions/signoff.mjs";
import { TEXT_ACTIONS } from "../../src/actions/text.mjs";

/** The sign-off, view and text tables as one map; the run actions have their own table. */
const ENTRIES = { ...SIGNOFF_ACTIONS, ...VIEW_ACTIONS, ...TEXT_ACTIONS };

/** What the tests that used the old server facade need: where each action runs, the names, and the slot text of the run actions. */
export const LEVEL = Object.fromEntries([
  ...Object.entries(ENTRIES).map(([n, e]) => [n, e.level]),
  ...Object.entries(RUN_ACTIONS).map(([n, a]) => [n, a.level]),
]);
export const SLOT_ACTIONS = new Map(Object.entries(RUN_ACTIONS).map(([n, a]) => [n, a.holds]));
export const ACTION_NAMES = [...Object.keys(ENTRIES), ...SLOT_ACTIONS.keys()];

/** The check a run action makes before it would start an agent; no agent runs in a test. */
const BEFORE = {
  runClustering: clusteringBefore, proposeSplit: splitBefore, linkCriteria: linkCriteriaBefore, recheckLinks: recheckLinksBefore, recheckTicket: recheckTicketBefore,
};

/**
 * The page's dispatch for a test of one action: level check, then the entry, which checks its own input. A run action stops after its check
 * (it would start an agent); the page never offers it.
 */
export async function runAction(initDir, name, body) {
  if (Object.hasOwn(LEVEL, name)) checkLevel(initDir, name, LEVEL[name]);
  if (Object.hasOwn(BEFORE, name)) return await BEFORE[name](initDir, body);
  const entry = Object.hasOwn(ENTRIES, name) ? ENTRIES[name] : undefined;
  if (!entry) throw new ActionError(`unknown action ${name}`);
  return await entry.run(initDir, body);
}
