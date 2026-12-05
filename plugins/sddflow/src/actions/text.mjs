import { assignCodes } from "../core/codes.mjs";
import { criteriaOf, ticketEditBlock } from "../core/model.mjs";
import { labeller } from "../core/labels.mjs";
import { nextId } from "../core/ids.mjs";
import { BriefError, writeBrief } from "../store/brief.mjs";
import { createEpic as createEpicFolder, renameEpic as renameEpicFolder } from "../store/epics.mjs";
import { addItem, editItemText } from "../store/imports.mjs";
import { initInitiative, readTitle, setTitle, SLUG, TITLE_MAX } from "../store/initiative.mjs";
import { mutateModel } from "../store/model.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { EPIC_ID, scopeOf, withScopeLock } from "../store/scope.mjs";
import { addTicketWithLinks } from "../store/ticketWithLinks.mjs";
import { editTicket as storeEditTicket } from "../store/tickets.mjs";
import * as time from "../store/time.mjs";
import { dflt, list, num, oneOf, opt, parseInput, refine, shape, str } from "./check.mjs";
import { criterionId, line, refinesList, ticketId, ymd } from "./fields.mjs";
import {
  ActionError, addCriterionItem, addRefiningItem, checkLevel, needCriteria, needInitiativeCriteria, setRefineRows,
  wrapEpicErrors, writeModel,
} from "./helpers.mjs";

/*
 * The actions that write text the user typed: Criteria, tickets, epics, areas, estimates and imports, and (not routed
 * by the facade) the Brief and the initiative title. Each validates its input with check.mjs, then runs inside the
 * store functions, which are atomic and serialised per initiative. `importAcs` and `setEstimate` never check the intent lock.
 */

const TICKET_TYPE = ["story", "spike", "bug"];
const setEstIn = shape({ ticket: ticketId, hours: num({ positive: true }), reason: dflt(str({ max: 500 }), "") });
const rowIn = shape({
  kind: oneOf(["point", "criterion"]), text: str({ min: 1 }), status: oneOf(["open", "in-progress", "done"]),
  date: ymd, source: str({ min: 1 }), commit: str({ pattern: [/^[0-9a-f]{7,40}$/, "not a commit hash"] }),
});
const importIn = shape({ rows: list(rowIn, { min: 1, max: 500 }), refines: opt(refinesList) });
const createTicketIn = shape({
  title: line("title"), type: oneOf(TICKET_TYPE), description: dflt(str({ max: 20000 }), ""),
  verify: str({ trim: true, min: 1, max: 4000 }), criteria: dflt(list(criterionId, { max: 500 }), []),
});
const editTicketIn = shape({
  id: ticketId, title: line("title"), type: oneOf(TICKET_TYPE), description: str({ max: 20000 }), verify: str({ trim: true, min: 1, max: 4000 }),
});
const assignAreaIn = shape({ criterion: criterionId, area: line("area name") });
const renameAreaIn = shape({ id: str({ pattern: [/^A[1-9][0-9]*$/, "not an area id"] }), name: line("name") });
const addCriterionIn = shape({ text: line("text") });
const addEpicCriterionIn = shape({ text: line("text"), refines: refinesList });
// Advertised to the writer only: addCriterion parses with addCriterionIn or addEpicCriterionIn by level, and refuses `refines` at the initiative.
const addCriterionAdvertised = shape({ text: line("text"), refines: opt(refinesList) });
const setRefinesIn = shape({ id: criterionId, refines: refinesList });
const editCriterionIn = shape({ id: criterionId, text: line("text") });
const createEpicIn = shape({ title: line("title") });
const renameEpicIn = shape({ epic: str({ pattern: [EPIC_ID, "not an epic id"] }), title: line("title") });

// The rules the writer applies to these three bodies.
const TITLE_MSG = "title must be a single line without control characters";
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const titleText = refine(str({ max: TITLE_MAX }), (t) => !CONTROL.test(t), TITLE_MSG);
const titleIn = shape({ title: titleText });
export const createInitiativeIn = shape({
  slug: str({ pattern: [SLUG, "must be lowercase letters, digits and hyphens, starting with a letter or digit"] }),
  title: opt(titleText),
});
const briefPutIn = shape({ description: str(), references: list(shape({ label: str(), target: str() })) });
const briefNoteIn = shape({ text: str() });

export async function setEstimate(initDir, input) {
  const i = parseInput(setEstIn, input);
  return await time.setEstimate(initDir, i.ticket, i.hours, i.reason);
}

/**
 * Import rows through the items store, one after another. Never locked by the intent: importing records old state.
 * At an epic `refines` is required and every imported Criterion refines those initiative Criteria; at the initiative it is refused.
 */
export async function importAcs(dir, body) {
  const { rows: list, refines } = parseInput(importIn, body);
  const epic = scopeOf(dir).level === "epic";
  if (epic && !refines) throw new ActionError("refines: an epic Criterion must refine at least one initiative Criterion");
  if (!epic && refines) throw new ActionError("refines: only an epic Criterion refines an initiative Criterion");
  if (!epic && list.some((r) => r.kind === "point")) throw new ActionError("kind: a point makes a ticket, and tickets live in an epic, so the initiative imports Criteria only");
  return await withScopeLock(dir, async () => {
    if (refines) needInitiativeCriteria(await loadSnapshot(dir), refines);
    const out = [];
    for (const r of list) {
      out.push(refines ? await addRefiningItem(dir, r, refines) : await addItem(dir, r));
    }
    return out;
  });
}

/**
 * The user adds a Criterion through the same items store an import uses (imports.toml), so the plugin reads it
 * unchanged and the id C<n> comes from the store.
 */
export async function addCriterion(dir, input) {
  const epic = scopeOf(dir).level === "epic";
  const { text, refines } = epic ? parseInput(addEpicCriterionIn, input) : { ...parseInput(addCriterionIn, input), refines: undefined };
  return await addCriterionItem(dir, text, refines);
}

/** The user changes which initiative Criteria an epic Criterion refines. The digest includes them, so a confirmation goes stale. */
export async function setRefines(dir, input) {
  const i = parseInput(setRefinesIn, input);
  await withScopeLock(dir, async () => {
    const s = await loadSnapshot(dir);
    needCriteria(s, [i.id]);
    needInitiativeCriteria(s, i.refines);
    await setRefineRows(dir, i.id, i.refines);
  });
}

/** The user rewrites a draft Criterion's text. The staleness digest is over the text, so dependent confirmations go stale on their own. */
export async function editCriterion(initDir, input) {
  const i = parseInput(editCriterionIn, input);
  await withScopeLock(initDir, async () => {
    const snap = await loadSnapshot(initDir);
    const item = snap.items.find((x) => x.id === i.id);
    if (!item) throw new ActionError(`unknown Criterion ${i.id}`);
    // A point's text is mirrored in its ticket; editing only imports.toml would desync the two, so points are refused.
    if (item.kind !== "criterion") throw new ActionError(`${snap.model.codes[i.id] ?? i.id} is an imported point, not a Criterion you added; its text cannot be edited here`);
    await editItemText(initDir, i.id, i.text);
  });
}

/**
 * The user rewrites a ticket's title, type, description and Verify. An imported point and a done or
 * dropped ticket are refused. A save that changes nothing writes nothing and keeps the confirmation; any
 * other save removes the ticket's confirmation, because what was confirmed is no longer what is stored.
 * Resolves true when it wrote.
 */
export async function editTicket(initDir, input) {
  const i = parseInput(editTicketIn, input);
  return await withScopeLock(initDir, async () => {
    const s = await loadSnapshot(initDir);
    const label = labeller(s)(i.id);
    const block = ticketEditBlock(s, i.id);
    if (block === "unknown") throw new ActionError(`unknown ticket ${i.id}`);
    if (block === "point") throw new ActionError(`${label} is an imported point: its text mirrors imports.toml and cannot be edited here`);
    if (block) throw new ActionError(`${label} is ${block}: it cannot be edited`);
    const t = s.tickets.find((x) => x.id === i.id);
    if (t && t.title === i.title && t.type === i.type && t.description === i.description && t.verify === i.verify) return false;
    if (s.model.confirmations.some((c) => c.kind === "ticket" && c.id === i.id)) {
      await mutateModel(initDir, (m) => {
        m.codes = assignCodes(criteriaOf(s), m.codes);
        m.confirmations = m.confirmations.filter((c) => !(c.kind === "ticket" && c.id === i.id));
      });
    }
    await storeEditTicket(initDir, i.id, { title: i.title, type: i.type, description: i.description, verify: i.verify });
    return true;
  });
}

/** A ticket made by hand: a draft with its Criteria links. The store function checks confirmation and ids under the lock. */
export async function createTicket(initDir, input) {
  const { criteria, ...fields } = parseInput(createTicketIn, input);
  return await addTicketWithLinks(initDir, { ...fields, unknown: "" }, criteria);
}

/** A Criterion sits in exactly one area: it leaves every other area. A new name creates the area. */
export async function assignArea(initDir, input) {
  const i = parseInput(assignAreaIn, input);
  await writeModel(initDir, (s) => needCriteria(s, [i.criterion]), (m) => {
    for (const a of m.areas) a.criteria = a.criteria.filter((c) => c !== i.criterion);
    let area = m.areas.find((a) => a.name === i.area);
    if (!area) {
      area = { id: nextId("A", m.areas.map((a) => a.id)), name: i.area, criteria: [] };
      m.areas.push(area);
    }
    area.criteria.push(i.criterion);
  });
}

export async function renameArea(initDir, input) {
  const i = parseInput(renameAreaIn, input);
  await writeModel(initDir, () => undefined, (m) => {
    const a = m.areas.find((x) => x.id === i.id);
    if (!a) throw new ActionError(`unknown area ${i.id}`);
    if (m.areas.some((x) => x.id !== i.id && x.name === i.name)) throw new ActionError(`an area named ${i.name} exists`);
    a.name = i.name;
  });
}

/** The user adds an epic to the initiative; an empty title is a 400. */
export async function createEpic(initDir, input) {
  const i = parseInput(createEpicIn, input);
  return await wrapEpicErrors(() => createEpicFolder(initDir, i.title));
}

/** The user renames an epic; only its epic.toml changes. */
export async function renameEpic(initDir, input) {
  const i = parseInput(renameEpicIn, input);
  await wrapEpicErrors(() => renameEpicFolder(initDir, i.epic, i.title));
}

/** A Brief limit or shape problem is a 400 with the store's message, as handlers.mjs answers it. */
async function briefWrite(initDir, patch) {
  try {
    return await writeBrief(initDir, patch);
  } catch (err) {
    if (err instanceof BriefError) throw new ActionError(err.message, 400);
    throw err;
  }
}

/** Replaces the Brief's description and references; notes are untouched. Initiative only. Not routed by the facade. */
export async function editBrief(initDir, input) {
  checkLevel(initDir, "editBrief", "initiative");
  return await briefWrite(initDir, parseInput(briefPutIn, input));
}

/** Appends one dated note to the Brief's log. Initiative only. Not routed by the facade. */
export async function addBriefNote(initDir, input) {
  checkLevel(initDir, "addBriefNote", "initiative");
  return await briefWrite(initDir, { note: parseInput(briefNoteIn, input).text });
}

/** Renames the initiative (its heading line only); the slug and folder stay. Blank text falls back to the slug. Not routed by the facade. */
export async function renameInitiative(initDir, input) {
  checkLevel(initDir, "renameInitiative", "initiative");
  return { title: await setTitle(initDir, parseInput(titleIn, input).title) };
}

/** Makes a new initiative in the project, in the current folder format; a blank or missing title falls back to the slug.
 * It acts on the project, not on an initiative, so it is no ActionEntry. Writer only: the page has no form for it. */
export async function createInitiative(projectRoot, input) {
  const i = parseInput(createInitiativeIn, input);
  const { slug, dir } = await initInitiative(projectRoot, i.slug, [], i.title);
  return { slug, title: await readTitle(dir) };
}

/** The actions the writer offers to a role but the facade does not route: the Brief and the initiative title. */
export const WRITER_ONLY_ACTIONS = {
  editBrief: { run: editBrief, level: "initiative", input: briefPutIn },
  addBriefNote: { run: addBriefNote, level: "initiative", input: briefNoteIn },
  renameInitiative: { run: renameInitiative, level: "initiative", input: titleIn },
};

/** The text-writing actions, with the level each runs at and the check each parses its body with. The key is the route name. */
export const TEXT_ACTIONS = {
  setEstimate: { run: setEstimate, level: "epic", input: setEstIn },
  importAcs: { run: importAcs, level: "both", input: importIn },
  createTicket: { run: createTicket, level: "epic", input: createTicketIn },
  editTicket: { run: editTicket, level: "epic", input: editTicketIn },
  assignArea: { run: assignArea, level: "epic", input: assignAreaIn },
  renameArea: { run: renameArea, level: "epic", input: renameAreaIn },
  addCriterion: { run: addCriterion, level: "both", input: addCriterionAdvertised },
  editCriterion: { run: editCriterion, level: "both", input: editCriterionIn },
  setRefines: { run: setRefines, level: "epic", input: setRefinesIn },
  createEpic: { run: createEpic, level: "initiative", input: createEpicIn },
  renameEpic: { run: renameEpic, level: "initiative", input: renameEpicIn },
};
