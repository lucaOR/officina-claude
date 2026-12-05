// start_run and end_run: runs, the per-initiative slot and the job queue meet the phase 1 `*Before` and `*After` actions here.
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { ActionError, checkLevel } from "../actions/helpers.mjs";
import {
  clusteringAfter, clusteringBefore, linkCriteriaAfter, linkCriteriaBefore, recheckLinksAfter, recheckLinksBefore, recheckTicketAfter,
  recheckTicketBefore, splitAfter, splitBefore,
} from "../actions/runs.mjs";
import { briefDigest } from "../core/readiness.mjs";
import { checkDigest, isCriterionItem, relatedOf } from "../core/model.mjs";
import { AGENTS, agentFor, REVIEW_INPUT, roleLevelRefusal } from "../roles/roles.mjs";
import { personaIdOf } from "../roles/personas.mjs";
import { appendMemlog } from "../store/memlog.mjs";
import { recordBriefReview, recordCheckRun } from "../store/model.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { expireStale } from "../state/expire.mjs";
import { JOB_ACTIONS } from "../state/jobs.mjs";
import { jobStatus, readJob, writeOutcome } from "../state/queue.mjs";
import { isFresh, listRuns, readRun, runTimeoutMs, updateRun, writeRun } from "../state/records.mjs";
import { acquireSlot, releaseSlot, SlotBusyError, touchSlot } from "../state/slot.mjs";
import { onlyKeys, resolveTarget } from "./target.mjs";
import { listInitiatives } from "../store/initiative.mjs";

const LOCKED_NOTE = "locked: the initiative is not confirmed, confirm it first";

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const msg = (e) => (e instanceof Error ? e.message : String(e));
const iso = (ms) => new Date(ms).toISOString();

/** What the `*Before` of an action says to run: one request per run, the plan its `*After` needs, or an answer that skips the run. */
async function before(action, dir, input) {
  const one = (r, plan) => ({ requests: [r.focus === undefined ? { role: r.role } : { role: r.role, focus: r.focus }], plan });
  switch (action) {
    case "runClustering": return one((await clusteringBefore(dir, input)).request);
    case "proposeSplit": return one((await splitBefore(dir, input)).request);
    case "linkCriteria": {
      const s = await linkCriteriaBefore(dir, input);
      return "skip" in s ? { requests: [], skip: s.skip } : one(s.plan.request, s.plan);
    }
    case "recheckTicket": {
      const s = await recheckTicketBefore(dir, input);
      return "skip" in s ? { requests: [], skip: s.skip } : one(s.plan.request, s.plan);
    }
    case "recheckLinks": {
      const s = await recheckLinksBefore(dir, input);
      return "skip" in s ? { requests: [], skip: s.skip } : { requests: s.plan.requests.map((r) => ({ role: r.role, ...(r.focus !== undefined && { focus: r.focus }) })), plan: s.plan };
    }
    default: return { requests: [{ role: JOB_ACTIONS[action].role }] };
  }
}

const ARG_KEYS = ["queue_job", "action", "role", "initiative", "epic", "focus", "input", "approved_ids", "review"];

function parseArgs(args) {
  if (!isRecord(args)) throw new ActionError("arguments must be an object");
  onlyKeys(args, ARG_KEYS);
  const given = ["queue_job", "action", "role"].filter((k) => args[k] !== undefined);
  if (given.length !== 1) throw new ActionError("give exactly one of queue_job, action or role");
  const str = (k) => {
    const v = args[k];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || v === "") throw new ActionError(`${k}: expected a non-empty string`);
    return v;
  };
  const out = { review: false };
  const set = (k, v) => { if (v !== undefined) out[k] = v; };
  set("queueJob", str("queue_job"));
  set("action", str("action"));
  set("role", str("role"));
  set("initiative", str("initiative"));
  set("epic", str("epic"));
  set("focus", str("focus"));
  if (args.input !== undefined) out.input = args.input;
  if (args.approved_ids !== undefined) {
    if (!Array.isArray(args.approved_ids) || args.approved_ids.some((i) => typeof i !== "string")) throw new ActionError("approved_ids: expected a list of strings");
    out.approvedIds = args.approved_ids;
  }
  if (args.review !== undefined) {
    if (typeof args.review !== "boolean") throw new ActionError("review: expected true or false");
    out.review = args.review;
  }
  if (out.queueJob !== undefined) {
    const extra = ARG_KEYS.find((k) => k !== "queue_job" && args[k] !== undefined);
    if (extra !== undefined) throw new ActionError(`${extra} comes from the queued job: give queue_job alone`);
  }
  if (out.action !== undefined && out.focus !== undefined) throw new ActionError("focus comes from the action: do not give it");
  if (out.approvedIds !== undefined && out.role !== "spec") throw new ActionError("approved_ids belongs to the spec role");
  if (out.review && out.role !== "clarifier") throw new ActionError("review belongs to the clarifier role");
  return out;
}

function checkRole(role) {
  if (role.startsWith("persona:")) {
    if (personaIdOf(role) === null) throw new ActionError(`unknown persona ${role.slice("persona:".length)}`);
    return role;
  }
  if (!AGENTS.some((a) => a.role === role)) throw new ActionError(`unknown role ${role}`);
  return role;
}

async function initiativeSlug(ctx, given) {
  if (given !== undefined) return given;
  const all = await listInitiatives(ctx.project);
  if (all.length === 1) return all[0].slug;
  if (all.length === 0) throw new ActionError("this project has no initiatives");
  throw new ActionError(`initiative: name one of ${all.map((i) => i.slug).join(", ")}`);
}

export async function startRun(ctx, args) {
  const a = parseArgs(args);
  await expireStale(ctx.state, ctx.now(), runTimeoutMs(process.env));

  let action = a.action;
  let slug = a.initiative;
  let epic = a.epic;
  let focus = a.focus;
  let input = a.input;
  let queueJob;
  if (a.queueJob !== undefined) {
    const job = await readJob(ctx.state, a.queueJob);
    if (!job) throw new ActionError(`unknown job ${a.queueJob}`);
    const status = (await jobStatus(ctx.state, job.id))?.status;
    if (status !== "claimed") throw new ActionError(`job ${job.id} is ${status}, not claimed`);
    queueJob = job.id;
    ({ action, initiative: slug, epic, focus, input } = job);
  }

  let lostClaim = false;
  // From here a refusal ends a queue job as failed: the job was claimed and the request was well formed.
  const refuse = async (e) => {
    if (queueJob !== undefined && !lostClaim) await writeOutcome(ctx.state, queueJob, { status: "failed", note: msg(e) }, ctx.now()).catch(() => false);
    throw e;
  };
  let held = null;
  const written = [];
  try {
    const { initDir, dir, epic: epicId } = await resolveTarget(ctx, { initiative: await initiativeSlug(ctx, slug), ...(epic !== undefined && { epic }) });
    const level = epicId === undefined ? "initiative" : "epic";

    let requests;
    let plan;
    if (action !== undefined) {
      if (!Object.hasOwn(JOB_ACTIONS, action)) throw new ActionError(`unknown action ${action}`);
      checkLevel(dir, action, JOB_ACTIONS[action].level);
      const step = await before(action, dir, input);
      if ("skip" in step) {
        if (queueJob !== undefined) await writeOutcome(ctx.state, queueJob, { status: "done", result: step.skip }, ctx.now());
        return { skipped: true, result: step.skip };
      }
      ({ requests, plan } = step);
    } else {
      const role = checkRole(a.role);
      const refused = roleLevelRefusal(role, level);
      if (refused !== null) throw new ActionError(refused);
      requests = [focus === undefined ? { role } : { role, focus }];
    }

    // The markers vouch for the state at the start, so the digests are taken now.
    const first = requests[0].role;
    const digests = {};
    if (first === "checker" || (first === "clarifier" && a.review)) {
      const snap = await loadSnapshot(dir);
      if (first === "checker") digests.check = checkDigest(snap.items.filter(isCriterionItem), relatedOf(snap));
      else digests.brief = briefDigest(snap.brief);
    }

    const job = randomUUID();
    const holds = action === undefined ? null : JOB_ACTIONS[action].holds;
    try {
      await acquireSlot(ctx.state, initDir, job, holds, ctx.now());
    } catch (e) {
      if (e instanceof SlotBusyError) throw new ActionError(e.message);
      throw e;
    }
    held = { initDir, job };

    // The claim is checked again right before the records are written, so a claim released and re-taken meanwhile is not run twice.
    if (queueJob !== undefined && (await jobStatus(ctx.state, queueJob))?.status !== "claimed") {
      lostClaim = true;
      throw new ActionError(`job ${queueJob} is no longer claimed`);
    }
    const at = iso(ctx.now());
    const records = requests.map((r) => {
      const rec = {
        run: randomUUID(), job, initDir, dir, project: ctx.project, role: r.role, agent: `sddflow:${agentFor(r.role, level)}`, level,
        status: "running", startedAt: at, touchedAt: at, proposals: [], counters: { findings: 0, checks: 0 },
      };
      if (queueJob !== undefined) rec.queueJob = queueJob;
      if (epicId !== undefined) rec.epic = epicId;
      if (r.focus !== undefined) rec.focus = r.focus;
      if (action !== undefined) rec.action = action;
      if (plan !== undefined) rec.plan = plan;
      if (a.approvedIds !== undefined) rec.approvedIds = a.approvedIds;
      if (a.review) rec.review = true;
      if (Object.keys(digests).length > 0) rec.digests = digests;
      return rec;
    });
    for (const rec of records) {
      await writeRun(ctx.state, rec);
      written.push(rec.run);
    }
    for (const rec of records) {
      const pid = personaIdOf(rec.role);
      if (pid !== null) await appendMemlog(dir, { type: "event", text: `persona-opened ${pid}`, source: `run:${rec.run}`, date: at.slice(0, 10), supersedes: null });
    }
    return {
      job,
      runs: records.map((r) => ({ run: r.run, agent: agentFor(r.role, level), role: r.role, level, ...(r.epic !== undefined && { epic: r.epic }), ...(r.focus !== undefined && { focus: r.focus }) })),
      ...(a.review && { text: REVIEW_INPUT }),
    };
  } catch (e) {
    for (const id of written) await rm(join(ctx.state, "runs", `${id}.json`), { force: true }).catch(() => {});
    if (held !== null) await releaseSlot(ctx.state, held.initDir, held.job).catch(() => {});
    return await refuse(e);
  }
}

/** One close-out at a time per job in this process, so two members ending together cannot both see themselves as last. */
const closing = new Map();
function serial(key, fn) {
  const next = (closing.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = next.catch(() => {});
  closing.set(key, tail);
  void tail.then(() => { if (closing.get(key) === tail) closing.delete(key); });
  return next;
}

async function applyAfter(members) {
  const last = members[members.length - 1];
  const outcomeOf = (r) => (r.status === "done" ? { proposals: r.proposals } : { proposals: [], error: r.note ?? "the run failed" });
  const plan = last.plan;
  switch (last.action) {
    case "runClustering": return void (await clusteringAfter(last.dir, outcomeOf(last)));
    case "proposeSplit": return await splitAfter(last.dir, outcomeOf(last));
    case "linkCriteria": return await linkCriteriaAfter(last.dir, plan, outcomeOf(last));
    case "recheckTicket": return await recheckTicketAfter(last.dir, plan, outcomeOf(last));
    case "recheckLinks": return await recheckLinksAfter(last.dir, plan, Object.fromEntries(members.map((r) => [r.focus ?? "", outcomeOf(r)])));
    default: return undefined;
  }
}

async function finish(ctx, closed) {
  const members = (await listRuns(ctx.state)).filter((r) => r.job === closed.job).sort((x, y) => x.startedAt.localeCompare(y.startedAt) || x.run.localeCompare(y.run));
  if (members.some((r) => r.status === "running")) return;
  const slotOf = () => releaseSlot(ctx.state, closed.initDir, closed.job);
  const someDone = members.some((r) => r.status === "done");
  const apply = members.every((r) => r.status === "done") || (closed.action === "recheckLinks" && someDone);
  let outcome;
  if (!apply) {
    const why = members.find((r) => r.status !== "done" && r.note !== undefined)?.note ?? "the run failed";
    outcome = { status: "failed", note: why };
  } else {
    try {
      const result = await applyAfter(members);
      if (closed.role === "checker" && closed.digests?.check !== undefined) await recordCheckRun(closed.dir, iso(ctx.now()), closed.digests.check);
      if (closed.role === "clarifier" && closed.review === true && closed.digests?.brief !== undefined) await recordBriefReview(closed.initDir, closed.digests.brief, iso(ctx.now()));
      for (const m of members) await updateRun(ctx.state, m.run, (r) => { if (result !== undefined) r.result = result; });
      outcome = result === undefined ? { status: "done" } : { status: "done", result };
    } catch (e) {
      const note = msg(e);
      await updateRun(ctx.state, closed.run, (r) => { r.status = "failed"; r.note = note; }).catch(() => {});
      await slotOf();
      if (closed.queueJob !== undefined) await writeOutcome(ctx.state, closed.queueJob, { status: "failed", note }, ctx.now()).catch(() => false);
      throw new ActionError(note);
    }
  }
  await slotOf();
  if (closed.queueJob !== undefined) await writeOutcome(ctx.state, closed.queueJob, outcome, ctx.now());
}

/** A checker (at either level) and a clarifier Brief review end with a marker that vouches for what the agent read, so they must have called get_context. */
const needsContext = (r) => r.role === "checker" || (r.role === "clarifier" && r.review === true);

/** Roles whose proposals are applied by an action's `*After`; a role run has no such step. */
const APPLYING_ROLES = ["clusterer", "splitter", "linker"];

export async function endRun(ctx, args) {
  if (!isRecord(args)) throw new ActionError("arguments must be an object");
  onlyKeys(args, ["run", "status", "note"]);
  const { run, status, note } = args;
  if (typeof run !== "string") throw new ActionError("run: expected a string");
  if (status !== "done" && status !== "failed") throw new ActionError("status: expected done or failed");
  if (note !== undefined && typeof note !== "string") throw new ActionError("note: expected a string");
  const found = await readRun(ctx.state, run);
  if (!found) throw new ActionError(`run ${run} is not open: not found`);

  return await serial(found.job, async () => {
    const timeout = runTimeoutMs(process.env);
    let stale = false;
    const closed = await updateRun(ctx.state, run, (r) => {
      if (r.status !== "running") throw new ActionError(r.status === "expired" ? `run ${run} expired: nothing was applied` : `run ${run} is already ${r.status}`);
      r.endedAt = iso(ctx.now());
      if (!isFresh(r, ctx.now(), timeout)) {
        stale = true;
        r.status = "expired";
        r.note = `expired: no activity for ${Math.round(timeout / 60000)} minutes`;
        return;
      }
      r.touchedAt = r.endedAt;
      if (r.locked === true && status === "done") {
        r.status = "failed";
        r.note = LOCKED_NOTE;
      } else if (status === "done" && needsContext(r) && r.contextRead !== true) {
        r.status = "failed";
        r.note = `${r.role} never read its context; nothing recorded`;
      } else {
        r.status = status;
        if (note !== undefined) r.note = note;
      }
    });
    if (stale) {
      const peers = (await listRuns(ctx.state)).filter((r) => r.job === closed.job);
      if (!peers.some((r) => r.status === "running")) {
        // The last open run expired. recheckLinks still applies what its done peers proposed, counting this run as failed; any other job just frees the slot, and jobStatus derives expired from the runs.
        if (closed.action === "recheckLinks" && peers.some((r) => r.status === "done")) await finish(ctx, closed);
        else await releaseSlot(ctx.state, closed.initDir, closed.job);
      }
      throw new ActionError(`run ${run} expired: nothing was applied`);
    }
    await touchSlot(ctx.state, closed.initDir, closed.job, ctx.now());
    // Any end_run of a member is activity for the whole job, so a sibling still waiting for its dispatch does not run out its clock.
    for (const peer of (await listRuns(ctx.state)).filter((r) => r.job === closed.job && r.run !== closed.run && r.status === "running" && isFresh(r, ctx.now(), timeout))) {
      await updateRun(ctx.state, peer.run, (r) => { if (r.status === "running") r.touchedAt = iso(ctx.now()); }).catch(() => {});
    }
    await finish(ctx, closed);
    const where = closed.epic ?? basename(closed.initDir).replace(/^initiative-/, "");
    const detail = closed.status === "failed" ? `: ${closed.note ?? "no reason given"}`
      : closed.action === undefined && APPLYING_ROLES.includes(closed.role) ? ", but the run had no action, so nothing was applied" : "";
    return `${where} ${closed.role}: ${closed.status}${detail}`;
  });
}

const object = (properties, required = []) => ({
  type: "object", properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false,
});

export function controlTools(ctx) {
  return [
    {
      name: "start_run", class: "control",
      description: "Open the run or runs of one job and take the initiative's slot. Give exactly one of queue_job (a job the page queued, which alone fixes the rest), action (linkCriteria, recheckLinks, recheckTicket, runClustering, proposeSplit, runChecks, verify) or role. Answers the run ids and the agent to dispatch for each.",
      inputSchema: object({
        queue_job: { type: "string", description: "The id of a claimed queue job. Give nothing else with it." },
        action: { type: "string", description: "An action that runs an agent." },
        role: { type: "string", description: "A role such as clarifier, checker or persona:developer." },
        initiative: { type: "string", description: "The slug; omit it only when the project has one initiative." },
        epic: { type: "string", description: "An epic id such as E1, to run on that epic." },
        focus: { type: "string", description: "What the run looks at, for example a ticket code for the linker." },
        input: { description: "The input of the action, for example { ticket } or { criterion }." },
        approved_ids: { type: "array", items: { type: "string" }, description: "Requirement ids the user approved, for the spec role." },
        review: { type: "boolean", description: "True for a Brief review by the clarifier; the answer then carries its standing instruction as text." },
      }),
      async call(args) {
        return await startRun(ctx, args);
      },
    },
    {
      name: "end_run", class: "control",
      description: "Close a run as done or failed, with an optional note. The last run of a job applies what its agents proposed; the answer is one line.",
      inputSchema: object({
        run: { type: "string", description: "The run id from start_run." },
        status: { type: "string", enum: ["done", "failed"] },
        note: { type: "string", description: "Why it failed, or a short remark." },
      }, ["run", "status"]),
      async call(args) {
        return await endRun(ctx, args);
      },
    },
  ];
}
