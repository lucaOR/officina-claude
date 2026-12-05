import { basename, dirname, resolve, sep } from "node:path";
import { realpathLoose, GUARDED_NAMES, PAGE_INFO, PAGE_KEY } from "../state/paths.mjs";
import { isFresh } from "../state/records.mjs";
import { ROLE_TOOLS, WRITER_PREFIX, toolClass } from "../roles/names.mjs";
import { agentFor, roleOfAgent } from "../roles/roles.mjs";

const refuse = (what, why) => ({ deny: `sddflow: ${what} is refused: ${why}` });

/** A payload with a non-empty agent_id comes from a subagent; agent_type alone also appears on a --agent main thread. */
const isSubagent = (input) => typeof input.agent_id === "string" && input.agent_id !== "";

const INIT_SEGMENTS = [".claude", "sddflow"];

/** True when the path has the segments `.claude` and `sddflow` next to each other. */
function hasInitiativeSegments(path) {
  const parts = path.split(sep);
  return parts.some((part, i) => part === INIT_SEGMENTS[0] && parts[i + 1] === INIT_SEGMENTS[1]);
}

function pathDecision(input, ctx) {
  const key = input.tool_name === "NotebookEdit" ? "notebook_path" : "file_path";
  const given = input.tool_input?.[key];
  if (typeof given !== "string" || given === "") return null;
  const lexical = resolve(input.cwd || ctx.project, given);
  const real = realpathLoose(lexical);
  const base = realpathLoose(resolve(ctx.stateBase));
  // A symlinked .claude or .claude/sddflow hides the segments from the realpath, so the spelled path and the folder the project link leads to count too.
  const initRoot = realpathLoose(resolve(ctx.project, INIT_SEGMENTS.join("/")));
  if (hasInitiativeSegments(lexical) || hasInitiativeSegments(real) || real === initRoot || real.startsWith(initRoot + sep)) return refuse(`${input.tool_name} on ${given}`, "initiative files change only through the writer tools");
  if (real === base || real.startsWith(base + sep)) return refuse(`${input.tool_name} on ${given}`, "the sddflow state folder is not for agents to write");
  return null;
}

/**
 * Read and Grep. A Read whose real file is the page's key or launch record, in any project's state folder, is refused.
 * A Grep reads every file under its path, so it is refused when the path (the working folder when it has none) is the
 * state base, inside it, or a folder above it that lies strictly below the home folder, such as ~/.local/state. The
 * home folder itself, the filesystem root and any other ancestor stay open.
 */
function readPathDecision(input, ctx) {
  const isGrep = input.tool_name === "Grep";
  const key = isGrep ? "path" : "file_path";
  const given = input.tool_input?.[key];
  if (given !== undefined || !isGrep) {
    if (typeof given !== "string") return refuse(`${input.tool_name} with no ${key}`, `${key} must be a string`);
  }
  const cwd = input.cwd || ctx.project;
  const real = realpathLoose(resolve(cwd, typeof given === "string" ? given : "."));
  const base = realpathLoose(resolve(ctx.stateBase));
  if (isGrep) {
    const home = realpathLoose(resolve(ctx.home));
    const aboveBase = base.startsWith(real + sep) && real.startsWith(home + sep);
    if (real === base || real.startsWith(base + sep) || aboveBase) return refuse(`Grep on ${typeof given === "string" ? given : "the working folder"}`, "the sddflow state folder holds the page key");
    return null;
  }
  if (PAGE_NAMES.includes(basename(real)) && (dirname(real) + sep).startsWith(base + sep)) return refuse(`${input.tool_name} on ${given}`, "the page key is not for agents to read");
  return null;
}

const collapseSlashes = (text) => text.replace(/\/{2,}/g, "/");
const dropDotSegments = (text) => text.replace(/\/\.(?=\/)/g, "");
const dropParentSegments = (text) => text.replace(/([^/\s]+)\/\.\.(?=\/|$)/g, (whole, seg) => (seg === ".." ? whole : ""));

/** Quotes and backslashes dropped, home and the state variable spelled out. The values go in through functions, so a `$&` in them stays literal. */
function expand(command, ctx) {
  return command
    .replace(/[\x22\x27]/g, "")
    .replace(/\\/g, "")
    .replace(/\$\{?XDG_STATE_HOME\}?/g, () => ctx.env.XDG_STATE_HOME || ctx.home + "/.local/state")
    .replace(/\$\{?HOME\}?/g, () => ctx.home)
    .replace(/(^|\s)~(?=\/|\s|$)/g, (_all, lead) => lead + ctx.home);
}

/** The expanded text with dot and parent segments folded, so a split-up path still reads as one. */
function normalise(command, ctx) {
  let text = expand(command, ctx);
  for (let prev = ""; prev !== text; ) {
    prev = text;
    text = dropParentSegments(dropDotSegments(collapseSlashes(text)));
  }
  return collapseSlashes(text);
}

const GLOB_TARGETS = [".claude", "sddflow", "page.json", "page-key"];

/** True when a path segment has a glob character after a literal start of at least 2 characters of a guarded name, as in .cl*. */
function globsGuardedName(command) {
  return command.split(/[\s/]+/).some((seg) => {
    const at = seg.search(/[*?[]/);
    return at >= 2 && GLOB_TARGETS.some((n) => n.startsWith(seg.slice(0, at)));
  });
}

const GIT_SUBCOMMANDS = ["status", "diff", "log", "show", "add", "commit", "ls-files", "check-ignore", "blame"];
const GIT_OPTION_PREFIXES = ["-c", "--output", "--ext-diff", "--git-dir", "--work-tree", "--exec-path", "--config-env", "-C"];
const COMPOUND = /[;&|<>\x60\n]|\$\(/;

/**
 * One allowance: a single simple git command with a read or commit subcommand may name the initiative folder, because
 * initiative files are committed to git. Options that run another program or move the repository do not qualify.
 */
function isPlainGit(command) {
  if (COMPOUND.test(command)) return false;
  const tokens = command.trim().split(/\s+/);
  if (tokens[0] !== "git" || !GIT_SUBCOMMANDS.includes(tokens[1] ?? "")) return false;
  return !tokens.slice(1).some((t) => GIT_OPTION_PREFIXES.some((p) => t.startsWith(p)));
}

const PAGE_NAMES = [PAGE_INFO, PAGE_KEY];
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** True when the name is a whole path segment: it follows the start, whitespace, a slash or `=` and ends at the end, whitespace, a slash or a shell operator. */
const namesSegment = (text, name) => new RegExp(`(^|[\\s/=<>(){},:])${escapeRe(name)}($|[\\s/;&|<>(){},:])`).test(text);

const LOOPBACK = /(^|[/@])(127\.\d+\.\d+\.\d+|localhost|0\.0\.0\.0|\[::1?\])(?=[:/]|$)/i;

/** The page's route shape, or a loopback URL with an api and an actions part in one token. Ordinary Next.js paths such as app/api/x and lib/actions/y do not match. */
function callsPageActions(command) {
  if (command.includes("/api/initiative/") && command.includes("/actions/")) return true;
  return command.split(/\s+/).some((tok) => tok.includes("/api/") && tok.includes("/actions/") && LOOPBACK.test(tok));
}

function bashDecision(input, ctx) {
  const raw = input.tool_input?.command;
  if (typeof raw !== "string") return null;
  const command = normalise(raw, ctx);
  // Folding `.claude/sddflow/..` leaves `.claude`, which hides that the command names the guarded folder, so the unfolded text is checked too.
  const spelled = collapseSlashes(expand(raw, ctx));
  const base = normalise(ctx.stateBase, ctx);
  const names = isPlainGit(command) ? GUARDED_NAMES.filter((n) => n !== INIT_SEGMENTS.join("/")) : GUARDED_NAMES;
  const hit = names.find((n) => (PAGE_NAMES.includes(n) ? [command, spelled].some((t) => namesSegment(t, n)) : command.includes(n) || spelled.includes(n)));
  if (hit) return refuse("a command naming " + hit, "sddflow state is reached only through the writer tools");
  if (globsGuardedName(command)) return refuse("a command with a pattern that can match sddflow state", "sddflow state is reached only through the writer tools");
  if (base && command.includes(base)) return refuse("a command naming the sddflow state folder", "sddflow state is reached only through the writer tools");
  if (callsPageActions(command) || callsPageActions(spelled)) return refuse("a call to the sddflow page actions", "the owner confirms through the page, not an agent");
  return null;
}

/**
 * A read that names a run is for that run's own agent: the run's context is what its role was handed, so another agent
 * (or the main session) reading it is refused. A read with no run stays open, and so does one naming a run that is
 * unknown or no longer open, because the tool itself refuses those.
 */
async function readDecision(name, input, ctx) {
  const id = input.tool_input?.run;
  if (typeof id !== "string") return null;
  const record = await ctx.readRun(id);
  if (!record || !isFresh(record, ctx.nowMs, ctx.timeoutMs)) return null;
  const owner = record.agent.startsWith("sddflow:") ? record.agent : `sddflow:${record.agent}`;
  if (input.agent_type === owner) return null;
  return refuse(`${name} on a run of ${owner}`, "a run is read by its own agent");
}

async function writerDecision(input, ctx) {
  const name = input.tool_name.slice(WRITER_PREFIX.length);
  const cls = toolClass(name);
  if (cls === null) return refuse(`the tool ${name}`, "the writer does not know it");
  if (cls === "read") return readDecision(name, input, ctx);
  if (cls === "control" || cls === "text") {
    return isSubagent(input) ? refuse(`${name} from a subagent`, "only the main session starts runs and writes text") : null;
  }
  if (!isSubagent(input)) return refuse(`${name} from the main session`, "role tools belong to a role agent inside a run");
  // Only a plugin agent carries the prefix; a bare name comes from a user or project agent that may share a role's name.
  const type = input.agent_type ?? "";
  const agent = type.startsWith("sddflow:") ? roleOfAgent(type) : null;
  if (!agent) return refuse(`${name} from ${input.agent_type || "an unnamed agent"}`, "it is not an sddflow role agent");
  const id = input.tool_input?.run;
  const record = typeof id === "string" ? await ctx.readRun(id) : null;
  if (!record) return refuse(name, "it names no run that exists");
  if (!isFresh(record, ctx.nowMs, ctx.timeoutMs)) return refuse(name, "its run is no longer running");
  if (record.role !== agent.role) return refuse(name, "the run belongs to another role");
  const bare = type.slice("sddflow:".length);
  if (agentFor(record.role, record.level) !== bare) return refuse(name, "the run is at another level than this agent");
  const key = record.role.startsWith("persona:") ? "persona" : (record.role);
  if (!ROLE_TOOLS[key].includes(name)) return refuse(name, `the ${key} role does not have this tool`);
  return null;
}

/** The refusal for this tool call, or null when the guard has no objection. */
export async function decide(input, ctx) {
  const tool = input.tool_name;
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit" || tool === "NotebookEdit") return pathDecision(input, ctx);
  if (tool === "Read" || tool === "Grep") return readPathDecision(input, ctx);
  if (tool === "Bash") return bashDecision(input, ctx);
  if (tool.startsWith(WRITER_PREFIX)) return writerDecision(input, ctx);
  return null;
}
