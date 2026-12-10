/** What Claude Code calls a tool of the sddflow writer server: mcp__<server>__<tool>, the server being the plugin's `writer`. */
export const WRITER_PREFIX = "mcp__plugin_sddflow_writer__";

/** The tools each role may call, which is also each agent's `tools:` list. The persona gets reading only. */
export const ROLE_TOOLS = {
  clarifier: ["list_items", "add_finding", "close_finding", "propose_estimate"],
  spec: ["propose_spec", "write_spec", "propose_estimate", "proposeRequirement"],
  tickets: ["add_ticket", "record_unknown", "propose_estimate"],
  verify: ["list_unverified", "record_verdict", "propose_estimate"],
  replan: ["record_decision", "append_memlog", "propose_estimate"],
  checker: ["addCheck", "resolveCheck", "readModel"],
  splitter: ["proposeEpicCriteria", "readModel"],
  clusterer: ["proposeAreas", "readModel"],
  linker: ["proposeLinks", "readModel"],
  persona: ["list_items", "readModel"],
};

/** Reads that any run may call; `list_items` and `readModel` are also in some role lists, and class "read" wins for them. */
export const READ_TOOLS = ["list_initiatives", "get_snapshot", "get_brief", "get_item", "get_context", "list_items", "readModel"];
/** The two tools that open and close a run. */
export const CONTROL_TOOLS = ["start_run", "end_run"];
/** The text-writing actions (the keys of TEXT_ACTIONS), the three the writer alone offers, and createInitiative. */
export const TEXT_TOOLS = [
  "setEstimate", "importAcs", "createTicket", "editTicket", "assignArea", "renameArea", "addCriterion", "editCriterion",
  "setRefines", "createEpic", "renameEpic", "editBrief", "addBriefNote", "renameInitiative", "createInitiative",
];
/** The proposal tools: checked and handed back, never written. */
export const PROPOSAL_TOOLS = ["proposeAreas", "proposeEpicCriteria", "proposeLinks"];

const ROLE_ONLY = [...new Set(Object.values(ROLE_TOOLS).flat())];

/** The class of a tool name, or null for a name the writer does not know. A read name that a role list also holds is "read". */
export function toolClass(name) {
  if (READ_TOOLS.includes(name)) return "read";
  if (CONTROL_TOOLS.includes(name)) return "control";
  if (TEXT_TOOLS.includes(name)) return "text";
  if (ROLE_ONLY.includes(name)) return "role";
  return null;
}
