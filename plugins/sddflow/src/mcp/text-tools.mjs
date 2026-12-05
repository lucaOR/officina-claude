// One tool per text action, named after its key. The tool adds `initiative` and `epic` to the action's own input.
// createInitiative is the exception: it acts on the project, so it takes neither.
import { ActionError } from "../actions/error.mjs";
import { schemaOf } from "../actions/check.mjs";
import { checkLevel } from "../actions/helpers.mjs";
import { createInitiative, createInitiativeIn, TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../actions/text.mjs";
import { resolveTarget, TARGET_PROPERTIES } from "./target.mjs";

const DESCRIPTIONS = {
  setEstimate: "Set the estimate in hours of a ticket of an epic.",
  importAcs: "Import rows of points or criteria into the initiative or an epic.",
  createTicket: "Create a ticket in an epic.",
  editTicket: "Change a ticket of an epic: title, type, description, verify.",
  assignArea: "Put an epic Criterion in an area.",
  renameArea: "Rename an area of an epic.",
  addCriterion: "Add a Criterion to the initiative or, with refines, to an epic.",
  editCriterion: "Change the text of a Criterion.",
  setRefines: "Change which initiative Criteria an epic Criterion refines.",
  createEpic: "Create an epic in the initiative.",
  renameEpic: "Rename an epic; call it on the initiative.",
  editBrief: "Replace the initiative's Brief description and references; its notes stay.",
  addBriefNote: "Append one dated note to the initiative's Brief.",
  renameInitiative: "Change the initiative's heading; the slug and folder stay.",
};

/** Said in the schema, where the model reads it; the action itself refuses the wrong level. */
const PROPERTY_NOTES = {
  addCriterion: { refines: "Initiative Criterion ids. Required at an epic, refused at the initiative." },
};

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

function schemaFor(name, entry) {
  const own = (entry.input && schemaOf(entry.input)) ?? { type: "object" };
  const properties = { ...((own.properties) ?? {}) };
  for (const [key, note] of Object.entries(PROPERTY_NOTES[name] ?? {})) {
    properties[key] = { ...(properties[key]), description: note };
  }
  const { initiative, epic } = TARGET_PROPERTIES;
  const required = [...new Set(["initiative", ...((own.required) ?? [])])];
  return { ...own, type: "object", properties: { initiative, epic, ...properties }, required, additionalProperties: false };
}

export function textTools(ctx) {
  const create = {
    name: "createInitiative",
    class: "text",
    description: "Create an initiative in this project: slug names its folder (lowercase letters, digits and hyphens), title is its heading (the slug when omitted).",
    inputSchema: schemaOf(createInitiativeIn),
    call: (args) => createInitiative(ctx.project, args),
  };
  return [create, ...Object.entries({ ...TEXT_ACTIONS, ...WRITER_ONLY_ACTIONS }).map(([name, entry]) => ({
    name,
    class: "text",
    description: DESCRIPTIONS[name] ?? name,
    inputSchema: schemaFor(name, entry),
    async call(args) {
      if (!isRecord(args)) throw new ActionError("arguments must be an object");
      const { initiative, epic, ...body } = args;
      const { dir } = await resolveTarget(ctx, { initiative, epic });
      checkLevel(dir, name, entry.level);
      return await entry.run(dir, body);
    },
  }))];
}
