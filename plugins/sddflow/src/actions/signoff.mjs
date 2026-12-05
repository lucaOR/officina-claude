import { assignCodes } from "../core/codes.mjs";
import { canConfirm, checkIsFresh, criteriaOf, digestFor, relatedOf, textMap } from "../core/model.mjs";
import { labeller } from "../core/labels.mjs";
import { linkTicketToCriterion } from "../core/links.mjs";
import { briefDigest, deriveReadiness } from "../core/readiness.mjs";
import { EPIC_ID, epicDir, withScopeLock } from "../store/scope.mjs";
import { createEpic as createEpicFolder, listEpics } from "../store/epics.mjs";
import { closeFinding as storeCloseFinding } from "../store/findings.mjs";
import { removeItem } from "../store/imports.mjs";
import { loadSnapshot, touchLastLooked } from "../store/snapshot.mjs";
import { writeSpec } from "../store/requirements.mjs";
import { ensurePlan, markStatus, STATUSES } from "../store/status.mjs";
import { mutateModel } from "../store/model.mjs";
import { appendMemlog, readMemlog } from "../store/memlog.mjs";
import { setUnknown as storeSetUnknown } from "../store/tickets.mjs";
import { decide, defer } from "../store/verify.mjs";
import * as time from "../store/time.mjs";
import { DELETE_INPUT_CHECKS } from "./delete.mjs";
import { bool, dflt, list, num, oneOf, opt, parseInput, refine, shape, str } from "./check.mjs";
import { criterionId, line, stamp, ticketId, ymd } from "./fields.mjs";
import {
  ActionError, addCriterionItem, needCriteria, needTicket, now, wrapEpicErrors, writeModel,
} from "./helpers.mjs";

/*
 * The actions only the user can take on a page: sign-offs and view state. None is an agent tool and none starts an agent.
 * Each validates its input with check.mjs, then runs inside the store functions, which are atomic and serialised per
 * initiative. The time actions never check the intent lock.
 */

function setConfirmation(m, c) {
  m.confirmations = [...m.confirmations.filter((x) => !(x.kind === c.kind && x.id === c.id)), c];
}

const markIn = shape({ id: ticketId, status: oneOf(STATUSES) });
const unknownIn = shape({ id: ticketId, unknown: str({ max: 500 }) });
const ruleIn = shape({ id: ticketId, ruling: line("ruling") });
const deferIn = shape({ id: ticketId });
const writeSpecIn = shape({ ids: list(str({ pattern: [/^R[1-9][0-9]*$/, "not a requirement id"] }), { min: 1, max: 500 }) });
const acceptIn = shape({ ticket: ticketId, at: stamp });
const logIn = shape({ ticket: ticketId, date: ymd, hours: num({ min: 0 }), note: dflt(str({ max: 2000 }), "") });
const spanIn = shape({ ticket: ticketId, at: stamp });
const confirmCritIn = shape({ id: criterionId });
const confirmTicketIn = shape({ id: ticketId });
const confirmInitiativeIn = shape({ digest: str(), openFindings: num({ int: true, min: 0 }) });
const linkIn = shape({ ticket: ticketId, criterion: criterionId });
const removeCriterionIn = shape({ id: criterionId });
const closeFindingIn = shape({ id: str({ pattern: [/^F[1-9][0-9]*$/, "not a finding id"] }), reason: line("reason") });
const closeCheckIn = shape({ id: str({ min: 1, max: 64 }), reason: line("reason") });
const acceptSplitIn = refine(
  shape({
    criterion: criterionId, text: line("text"),
    epic: opt(str({ pattern: [EPIC_ID, "not an epic id"] })), newEpic: opt(line("newEpic")),
  }),
  (i) => (i.epic === undefined) !== (i.newEpic === undefined),
  "give exactly one of epic and newEpic",
);
const noInput = shape({});
const personaUsedIn = shape({ runId: str({ min: 1, max: 64 }), used: bool() });

/**
 * Status change by the user, including done and dropped. A ticket imported without a plan file cannot be
 * marked done by the plugin's rule, so a minimal draft plan is created first (in-progress needs none:
 * markStatus creates the file itself). Both steps run under one lock hold.
 */
export async function mark(initDir, input) {
  const { id: tid, status } = parseInput(markIn, input);
  await withScopeLock(initDir, async () => {
    if (status === "done") await ensurePlan(initDir, tid);
    await markStatus(initDir, tid, status, "user");
  });
}

/**
 * Set or clear (empty string) a ticket's open unknown. Only the user can do this: the plugin refuses
 * in-progress while a ticket has an open unknown, and imported tickets all carry one. Not gated on the
 * intent lock, because a user's move is unlocked; the store takes the initiative lock and writes atomically.
 */
export async function setUnknown(initDir, input) {
  const i = parseInput(unknownIn, input);
  await storeSetUnknown(initDir, i.id, i.unknown);
}

/** The user's ruling on a contradicted or unknowable criterion (the click is the ruling). */
export async function rule(initDir, input) {
  const i = parseInput(ruleIn, input);
  await decide(initDir, i.id, i.ruling);
}
/** The user puts a ruling off; an earlier ruling on that criterion is cleared. */
export async function deferAction(initDir, input) {
  const i = parseInput(deferIn, input);
  await defer(initDir, i.id);
}

/** The user approves proposed specs: the click is the approval. Returns the ids written. */
export async function writeSpecAction(initDir, input) {
  return await writeSpec(initDir, parseInput(writeSpecIn, input).ids);
}

/** The user has looked at everything now on the board: remember it so "changed since you looked" clears. */
export async function markSeen(initDir, input) {
  parseInput(noInput, input ?? {});
  await touchLastLooked(initDir, await loadSnapshot(initDir));
}

export async function acceptEstimate(initDir, input) {
  const i = parseInput(acceptIn, input);
  return await time.acceptEstimate(initDir, i.ticket, i.at ?? now());
}
export async function logWork(initDir, input) {
  return await time.logWork(initDir, parseInput(logIn, input));
}
export async function startTask(initDir, input) {
  const i = parseInput(spanIn, input);
  return await time.startTask(initDir, i.ticket, i.at ?? now());
}
export async function endTask(initDir, input) {
  const i = parseInput(spanIn, input);
  return await time.endTask(initDir, i.ticket, i.at ?? now());
}

async function confirmItem(initDir, kind, item) {
  // The lock is reentrant, so everything is read and checked while it is held: a Criterion added after the user clicked is seen.
  await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    if (kind === "criterion") needCriteria(s, [item]);
    else needTicket(s, item);
    const text = textMap(s.items, s.tickets, s.up?.items);
    const refuse = (r) => {
      if (!r.ok) throw new Error(r.reason);
    };
    const briefHash = briefDigest(s.brief);
    const related = relatedOf(s);
    // At the initiative a Criterion also needs an epic Criterion refining it; in an epic it needs the initiative Criteria it refines.
    const opts = s.level === "initiative"
      ? kind === "criterion" ? { refiners: s.view.refinedBy[item]?.length ?? 0 } : undefined
      : { up: s.up, label: labeller(s) };
    const checkFresh = checkIsFresh(s.model, s.items, related);
    refuse(canConfirm(kind, item, s.model, text, checkFresh, s.view.readiness, opts)); // the snapshot model also carries the checks of a hand-edited file
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteriaOf(s), m.codes);
      // An epic model never holds the initiative confirmation, so its readiness is the one the snapshot took from the initiative.
      refuse(canConfirm(kind, item, m, text, checkIsFresh(m, s.items, related), s.level === "epic" ? s.view.readiness : deriveReadiness(m, s.brief, s.findings), opts));
      setConfirmation(m, { kind, id: item, digest: digestFor(kind, item, text, m), ...(kind === "criterion" ? { brief: briefHash } : {}), at: now() });
    });
  });
}

export const confirmCriterion = async (initDir, input) =>
  confirmItem(initDir, "criterion", parseInput(confirmCritIn, input).id);
export const confirmTicket = async (initDir, input) =>
  confirmItem(initDir, "ticket", parseInput(confirmTicketIn, input).id);

/** The user confirms what they saw: refused only when the Brief hash or the open-finding count differs from what they were shown. */
export async function confirmInitiative(initDir, input) {
  const seen = parseInput(confirmInitiativeIn, input);
  // The snapshot is loaded with the lock held (it is reentrant), so the comparison is against what is on disk when the confirmation is written.
  await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    const { digest, openFindings } = s.view.readiness;
    if (seen.digest !== digest || seen.openFindings !== openFindings) throw new Error("the initiative changed while you were looking: check it again");
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteriaOf(s), m.codes);
      setConfirmation(m, { kind: "initiative", id: "initiative", digest, at: now() });
    });
  });
}

/**
 * The user deletes a Criterion they added. Every model row that names it goes first (links, reqs, its
 * confirmation, its place in areas), open checks naming it close with "<code> removed", and then the
 * imports.toml row goes and the memlog notes the removal, so its id and code are never issued again.
 */
export async function removeCriterion(initDir, input) {
  const i = parseInput(removeCriterionIn, input);
  await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    const item = s.items.find((x) => x.id === i.id);
    if (!item) throw new ActionError(`unknown Criterion ${i.id}`);
    // A point also has a ticket and came from an import; it is not the user's to delete here.
    if (item.kind !== "criterion") throw new ActionError(`${s.model.codes[i.id] ?? i.id} is an imported point, not a Criterion you added; it cannot be removed here`);
    const refiners = s.view.refinedBy[i.id] ?? [];
    if (s.level === "initiative" && refiners.length > 0) throw new ActionError(`${labeller(s)(i.id)} is refined by ${refiners.join(", ")}: change what they refine first`);
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteriaOf(s), m.codes);
      const code = m.codes[i.id] ?? i.id;
      m.links = m.links.filter((l) => l.criterion !== i.id);
      m.reqs = m.reqs.filter((r) => r.criterion !== i.id);
      m.refines = m.refines.filter((r) => r.criterion !== i.id);
      m.confirmations = m.confirmations.filter((c) => !(c.kind === "criterion" && c.id === i.id));
      for (const g of m.areas) g.criteria = g.criteria.filter((c) => c !== i.id);
      for (const c of m.checks) {
        if (c.status === "open" && c.refs.includes(i.id)) {
          c.status = "closed";
          c.closedReason = `${code} removed`;
        }
      }
    });
    await removeItem(initDir, i.id, now().slice(0, 10));
  });
}

export async function linkTicket(initDir, input) {
  const i = parseInput(linkIn, input);
  await writeModel(initDir, (s) => (needTicket(s, i.ticket), needCriteria(s, [i.criterion])), (m) => {
    linkTicketToCriterion(m, i.ticket, i.criterion);
  });
}

export async function unlinkTicket(initDir, input) {
  const i = parseInput(linkIn, input);
  await writeModel(initDir, (s) => (needTicket(s, i.ticket), needCriteria(s, [i.criterion])), (m) => {
    if (!m.links.some((l) => l.ticket === i.ticket && l.criterion === i.criterion)) throw new ActionError(`${i.ticket} is not linked to ${m.codes[i.criterion] ?? i.criterion}`);
    m.links = m.links.filter((l) => !(l.ticket === i.ticket && l.criterion === i.criterion));
  });
}

/** Closes a check of model.toml; the findings derived on load (B, V) are not rows and cannot be closed here. */
export async function closeCheck(initDir, input) {
  const i = parseInput(closeCheckIn, input);
  await writeModel(initDir, () => undefined, (m) => {
    const c = m.checks.find((x) => x.id === i.id);
    if (!c) throw new ActionError(`no such check ${i.id}`);
    c.status = "closed";
    c.closedReason = i.reason;
  });
}

/** Closes a legacy finding (F<n>, findings.toml), which is not a model check. The user's reason is recorded. */
export async function closeFinding(initDir, input) {
  const i = parseInput(closeFindingIn, input);
  await storeCloseFinding(initDir, i.id, i.reason);
}

/**
 * The user accepts one proposal: the epic Criterion is added to an existing epic (`epic`) or to a new one (`newEpic`),
 * refining `criterion`. The Criterion and the epic are checked before anything is created, and the initiative lock is held
 * around the epic's creation and the add (the epic's lock is taken inside it), so a refusal never leaves an empty epic.
 * Returns the epic, the stored id and the qualified code the screens show.
 */
export async function acceptSplit(initDir, input) {
  const i = parseInput(acceptSplitIn, input);
  return await withScopeLock(initDir, async () => {
    needCriteria(await loadSnapshot(initDir), [i.criterion]);
    if (i.epic !== undefined && !(await listEpics(initDir)).some((e) => e.id === i.epic)) throw new ActionError(`unknown epic ${i.epic}`);
    const epic = i.epic ?? (await wrapEpicErrors(() => createEpicFolder(initDir, i.newEpic))).id;
    const dir = epicDir(initDir, epic);
    // The text and the refined Criterion are validated above, so this is what addCriterion does at an epic.
    const item = await addCriterionItem(dir, i.text, [i.criterion]);
    return { epic, id: item.id, code: labeller(await loadSnapshot(dir))(item.id) };
  });
}

/**
 * The user says whether a persona's answer was used. The persona id comes from the `persona-opened` entry the
 * server wrote for that run. Marking used appends `persona-used`; taking it back appends `persona-unused`,
 * which supersedes it. Marking the same way twice writes nothing. The memlog is append-only, so nothing is deleted.
 */
export async function markPersonaUsed(initDir, input) {
  const i = parseInput(personaUsedIn, input);
  const source = `run:${i.runId}`;
  const log = await readMemlog(initDir);
  const opened = log.find((e) => e.type === "event" && e.source === source && e.text.startsWith("persona-opened "));
  if (!opened) throw new ActionError("that run is not a persona chat");
  const pid = opened.text.slice("persona-opened ".length);
  const gone = new Set(log.map((e) => e.supersedes).filter((x) => x !== null));
  const mark = log.find((e) => e.type === "event" && e.source === source && e.text === `persona-used ${pid}` && !gone.has(e.id));
  const date = new Date().toISOString().slice(0, 10);
  if (i.used && !mark) await appendMemlog(initDir, { type: "event", text: `persona-used ${pid}`, source, date, supersedes: null });
  if (!i.used && mark) await appendMemlog(initDir, { type: "event", text: `persona-unused ${pid}`, source, date, supersedes: mark.id });
}

/** Sign-offs: what only the user decides, with the level each runs at. The key is the route name. */
export const SIGNOFF_ACTIONS = {
  confirmInitiative: { run: confirmInitiative, level: "initiative" },
  confirmCriterion: { run: confirmCriterion, level: "both" },
  confirmTicket: { run: confirmTicket, level: "epic" },
  mark: { run: mark, level: "epic" },
  acceptEstimate: { run: acceptEstimate, level: "epic" },
  logWork: { run: logWork, level: "epic" },
  startTask: { run: startTask, level: "epic" },
  endTask: { run: endTask, level: "epic" },
  setUnknown: { run: setUnknown, level: "epic" },
  rule: { run: rule, level: "both" },
  defer: { run: deferAction, level: "both" },
  closeCheck: { run: closeCheck, level: "both" },
  closeFinding: { run: closeFinding, level: "initiative" },
  acceptSplit: { run: acceptSplit, level: "initiative" },
  linkTicket: { run: linkTicket, level: "epic" },
  unlinkTicket: { run: unlinkTicket, level: "epic" },
  removeCriterion: { run: removeCriterion, level: "both" },
  writeSpec: { run: writeSpecAction, level: "epic" },
};

/** View state: what the page remembers about what the user has seen or used. */
export const VIEW_ACTIONS = {
  markSeen: { run: markSeen, level: "both" },
  markPersonaUsed: { run: markPersonaUsed, level: "both" },
};

/** The input check of each sign-off the page renders a control for, so a test can hold a built request to the action's own rule. */
export const PAGE_INPUT_CHECKS = {
  confirmInitiative: confirmInitiativeIn, confirmCriterion: confirmCritIn, removeCriterion: removeCriterionIn, closeFinding: closeFindingIn,
  closeCheck: closeCheckIn, rule: ruleIn, defer: deferIn, acceptSplit: acceptSplitIn, linkTicket: linkIn, unlinkTicket: linkIn, markSeen: noInput,
  confirmTicket: confirmTicketIn, mark: markIn, setUnknown: unknownIn, writeSpec: writeSpecIn, acceptEstimate: acceptIn, logWork: logIn, startTask: spanIn, endTask: spanIn, ...DELETE_INPUT_CHECKS,
};
