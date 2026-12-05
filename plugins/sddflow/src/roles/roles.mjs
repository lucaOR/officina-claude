import { PERSONAS, personaIdOf } from "./personas.mjs";

/** The standing instruction of a review: the Run review button and the chat's review action both send it. */
export const REVIEW_INPUT = "Review the whole Brief: file a finding only for a gap that would stop someone writing the acceptance criteria, at most 3, close the open findings the Brief now answers or that ask for criteria-level detail, and end with a short summary.";

/** Where each role runs: the splitter and clarifier work on the initiative, the checker on both, the rest on an epic. Personas run on the initiative only and are not roles. */
export const ROLE_LEVEL = {
  clarifier: "initiative", splitter: "initiative", checker: "both",
  spec: "epic", clusterer: "epic", linker: "epic", tickets: "epic", verify: "epic", replan: "epic",
};

/** The refusal for an agent run at the wrong level, or null when `level` fits; the text is the one the actions use. */
function wrongLevel(name, runsOn, level) {
  if (runsOn === "both" || runsOn === level) return null;
  return runsOn === "epic" ? `${name} runs on an epic, not on the initiative` : `${name} runs on the initiative, not on an epic`;
}

/** The refusal for `role` (an agent or a persona) at `level`, or null when it runs there. */
export function roleLevelRefusal(role, level) {
  const pid = personaIdOf(role);
  return pid !== null ? wrongLevel(PERSONAS.find((p) => p.id === pid).name, "initiative", level) : wrongLevel(role, ROLE_LEVEL[role], level);
}

const DISPATCH = "Dispatched by the sddflow skill.";

/**
 * The one table of plugin agents: the hook, the generator and start_run read it. The checker runs as `checker-initiative`
 * on the initiative and as `checker` in an epic, which is the prompt file buildPrompt picks. Each name has a prompt file
 * src/agent/prompts/<name>.md.
 */
export const AGENTS = [
  { name: "clarifier", role: "clarifier", level: "initiative", description: `Reviews the initiative's Brief and files findings for the gaps that would stop someone writing acceptance criteria. ${DISPATCH}` },
  { name: "splitter", role: "splitter", level: "initiative", description: `Proposes the epic Criteria that refine one initiative Criterion that is too large for a single epic. ${DISPATCH}` },
  { name: "checker-initiative", role: "checker", level: "initiative", description: `Reads the initiative Criteria against the Criteria of its epics and files findings where the two levels do not fit. ${DISPATCH}` },
  { name: "checker", role: "checker", level: "epic", description: `Reads an epic's Criteria and tickets against the initiative Criteria they refine and files findings for holes and conflicts. ${DISPATCH}` },
  { name: "spec", role: "spec", level: "epic", description: `Turns the approved acceptance criteria of an epic into numbered requirement ids. ${DISPATCH}` },
  { name: "clusterer", role: "clusterer", level: "epic", description: `Groups the Criteria of an epic into named areas the owner can read and confirm one by one. ${DISPATCH}` },
  { name: "linker", role: "linker", level: "epic", description: `Decides which Criteria one ticket serves and links the ticket to them. ${DISPATCH}` },
  { name: "tickets", role: "tickets", level: "epic", description: `Slices the active requirements of an epic into tickets with a title, a description and a verify line. ${DISPATCH}` },
  { name: "verify", role: "verify", level: "epic", description: `Checks unverified items against the project's code and records a verdict for each one. ${DISPATCH}` },
  { name: "replan", role: "replan", level: "epic", description: `Works out what a changed requirement or delivery means for the plan and records the decisions. ${DISPATCH}` },
  ...PERSONAS.map((p) => ({ name: `persona-${p.id}`, role: `persona:${p.id}`, level: "initiative", description: `${p.viewpoint} ${DISPATCH}` })),
];

/** The agent name that runs `role` at `level`. */
export function agentFor(role, level) {
  if (role === "checker" && level === "initiative") return "checker-initiative";
  const pid = personaIdOf(role);
  return pid !== null ? `persona-${pid}` : role;
}

/** The role and level of an agent, by its name with or without the `sddflow:` prefix; null for any other agent. */
export function roleOfAgent(name) {
  const bare = name.startsWith("sddflow:") ? name.slice("sddflow:".length) : name;
  const def = AGENTS.find((a) => a.name === bare);
  return def ? { role: def.role, level: def.level } : null;
}
