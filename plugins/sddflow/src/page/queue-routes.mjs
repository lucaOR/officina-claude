import { ActionError } from "../actions/error.mjs";
import { opt, parseInput, shape, str, } from "../actions/check.mjs";
import { validateJob } from "../state/jobs.mjs";
import { enqueue, jobStatus, listJobs, readJob, retry, watcherAlive } from "../state/queue.mjs";
import { listRuns } from "../state/records.mjs";
import { isOldFormat } from "../store/initiative.mjs";
import { EPIC_ID } from "../store/scope.mjs";
import { guarded, json, readJson, } from "./http.mjs";
import { resolveInitiativeDir } from "./initiative-dir.mjs";

const MAX_INPUT_BYTES = 8_192;

/** Any JSON value, as long as it serialises to at most 8 KiB: a job's input is a ticket or a Criterion, never a document. */
const input = (value, path) => {
  if (value === undefined) return undefined;
  const size = JSON.stringify(value)?.length ?? 0;
  if (size > MAX_INPUT_BYTES) throw new ActionError(`${path}: must be at most ${MAX_INPUT_BYTES} characters`);
  return value;
};

const jobBody = shape({
  action: str({ min: 1, max: 40 }),
  epic: opt(str({ pattern: [EPIC_ID, "not an epic id"] })),
  focus: opt(str({ max: 64, pattern: [/^[A-Za-z0-9._-]+$/, "letters, digits, dot, hyphen and underscore only"] })),
  input,
});

/**
 * The routes that queue work and show how it went. They write only through `enqueue` and `retry` (new job files in the
 * queue folder) and read run records; a run is never written from here, because only the plugin's own tools open and close runs.
 */
export function queueHandlers(deps) {
  const route = (fn) => guarded(deps.auth, fn);
  const now = () => (deps.now ?? Date.now)();

  return {
    /** Whether a Claude session is watching the queue. The check never removes a stale watcher file. */
    page: route(async () => json(200, { project: deps.project, watching: await watcherAlive(deps.state, now(), { keep: true }) })),

    /** Queues a job after the same checks start_run makes, so a job that could never run is refused here and no file is written. */
    enqueueJob: route(async (req, p) => {
      const body = parseInput(jobBody, await readJson(req));
      const initDir = await resolveInitiativeDir(deps.project, p.slug ?? "");
      if (await isOldFormat(initDir)) throw new ActionError("this initiative is in an old format that this version cannot open");
      const job = { action: body.action, initiative: p.slug, ...(body.epic !== undefined && { epic: body.epic }), ...(body.focus !== undefined && { focus: body.focus }), ...(body.input !== undefined && { input: body.input }) };
      await validateJob(deps.project, job);
      return json(201, { job: await enqueue(deps.state, job) });
    }),

    /** Every job, oldest first, with its status; a done job carries its result. */
    jobs: route(async () => json(200, await listJobs(deps.state))),

    /** The runs of one job, oldest first, with the proposals each agent made. */
    jobRuns: route(async (_req, p) => {
      const id = p.id ?? "";
      if ((await readJob(deps.state, id)) === null) throw new ActionError(`unknown job ${id}`, 404);
      const runs = (await listRuns(deps.state)).filter((r) => r.queueJob === id).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
      return json(200, runs.map((r) => ({ run: r.run, role: r.role, agent: r.agent, status: r.status, ...(r.note !== undefined && { note: r.note }), proposals: r.proposals })));
    }),

    /** Queues a copy of a failed or expired job. Nothing retries by itself. */
    retryJob: route(async (_req, p) => {
      const id = p.id ?? "";
      const s = await jobStatus(deps.state, id);
      if (s === null) throw new ActionError(`unknown job ${id}`, 404);
      if (s.status !== "failed" && s.status !== "expired") throw new ActionError(`job ${id} is ${s.status}: only a failed or expired job can be retried`, 409);
      return json(200, { job: await retry(deps.state, id) });
    }),
  };
}
