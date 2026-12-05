import { checkLevel } from "../actions/helpers.mjs";
import { ActionError } from "../actions/error.mjs";
import {
  clusteringBefore, linkCriteriaBefore, recheckLinksBefore, recheckTicketBefore, RUN_ACTIONS, splitBefore,
} from "../actions/runs.mjs";
import { listEpics } from "../store/epics.mjs";
import { listInitiatives } from "../store/initiative.mjs";
import { epicDir } from "../store/scope.mjs";

const levelOf = (name) => RUN_ACTIONS[name].level;

/** The actions a job may name: the slot actions of RUN_ACTIONS, plus the checker and the verifier, which run on an epic. */
export const JOB_ACTIONS = {
  runClustering: { level: levelOf("runClustering"), role: "clusterer", holds: RUN_ACTIONS.runClustering.holds },
  proposeSplit: { level: levelOf("proposeSplit"), role: "splitter", holds: RUN_ACTIONS.proposeSplit.holds },
  linkCriteria: { level: levelOf("linkCriteria"), role: "linker", holds: RUN_ACTIONS.linkCriteria.holds },
  recheckLinks: { level: levelOf("recheckLinks"), role: "linker", holds: RUN_ACTIONS.recheckLinks.holds },
  recheckTicket: { level: levelOf("recheckTicket"), role: "linker", holds: RUN_ACTIONS.recheckTicket.holds },
  runChecks: { level: "epic", role: "checker", holds: null },
  verify: { level: "epic", role: "verify", holds: null },
};

const BEFORE = {
  runClustering: clusteringBefore,
  proposeSplit: splitBefore,
  linkCriteria: linkCriteriaBefore,
  recheckLinks: recheckLinksBefore,
  recheckTicket: recheckTicketBefore,
};

/**
 * Refuses a job the action would refuse: an unknown action, initiative or epic, the wrong level, then the action's own
 * `*Before` checks (its plan is discarded). The page runs it when a job is queued and start_run runs it again.
 */
export async function validateJob(project, job) {
  if (!Object.hasOwn(JOB_ACTIONS, job.action)) throw new ActionError(`unknown action ${job.action}`);
  const def = JOB_ACTIONS[job.action];
  const init = (await listInitiatives(project)).find((i) => i.slug === job.initiative);
  if (!init) throw new ActionError(`unknown initiative ${job.initiative}`);
  let dir = init.dir;
  if (job.epic !== undefined) {
    if (!(await listEpics(init.dir)).some((e) => e.id === job.epic)) throw new ActionError(`unknown epic ${job.epic}`);
    dir = epicDir(init.dir, job.epic);
  }
  checkLevel(dir, job.action, def.level);
  await BEFORE[job.action]?.(dir, job.input);
}
