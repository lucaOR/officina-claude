// The tools a run calls to do its work. Each is the role tool of the same name with `run` added: the call is scoped to
// that run's folder, kept to its role's list, and saved with the run's counters and proposals.
import { ActionError } from "../actions/error.mjs";
import { schemaOf } from "../actions/check.mjs";
import { PROPOSAL_TOOLS, ROLE_TOOLS, toolClass } from "../roles/names.mjs";
import { buildTools } from "../roles/tools.mjs";
import { runTimeoutMs, updateRun } from "../state/records.mjs";
import { touchSlot } from "../state/slot.mjs";
import { openRun, TARGET_PROPERTIES } from "./target.mjs";

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Every role tool once, by name, taken from the first role that lists it. */
function roleToolsByName() {
  const found = new Map();
  const all = buildTools({ initDir: "" });
  for (const tools of Object.values(all)) for (const t of tools) if (!found.has(t.name) && toolClass(t.name) === "role") found.set(t.name, t);
  return found;
}

function schemaFor(t) {
  const own = schemaOf(t.input) ?? { type: "object" };
  const required = [...new Set(["run", ...((own.required) ?? [])])];
  return { ...own, type: "object", properties: { run: TARGET_PROPERTIES.run, ...((own.properties) ?? {}) }, required };
}

/** The tool names a role may call; a persona has the persona list. */
const allowedFor = (role) => (role.startsWith("persona:") ? ROLE_TOOLS.persona : (ROLE_TOOLS[role] ?? []));

export function roleTools(ctx) {
  return [...roleToolsByName().values()].map((probe) => ({
    name: probe.name,
    class: "role",
    description: probe.description,
    inputSchema: schemaFor(probe),
    async call(args) {
      if (!isRecord(args)) throw new ActionError("arguments must be an object");
      const { run, ...body } = args;
      const open = await openRun(ctx, run);
      if (!allowedFor(open.role).includes(probe.name)) throw new ActionError(`${probe.name} is not a tool of the ${open.role}`);
      let result;
      const saved = await updateRun(ctx.state, open.run, async (r) => {
        // The run may have been closed or expired between the check above and this turn of the queue.
        if (r.status !== "running" || Date.parse(r.touchedAt) + runTimeoutMs(process.env) <= ctx.now()) {
          throw new ActionError(`run ${r.run} is not open: ${r.status === "running" ? "expired" : r.status}`);
        }
        const counters = { findings: Number(r.counters?.findings) || 0, checks: Number(r.counters?.checks) || 0 };
        const tools = buildTools({ initDir: r.dir, approvedSpecIds: r.approvedIds, counters });
        const tool = (tools[r.role] ?? []).find((t) => t.name === probe.name);
        if (!tool) throw new ActionError(`${probe.name} is not a tool of the ${r.role}`);
        result = await tool.run(body);
        const out = isRecord(result) ? result : null;
        const proposal = { name: probe.name, ok: out?.ok === true, input: PROPOSAL_TOOLS.includes(probe.name) ? body : null };
        if (typeof out?.error === "string") proposal.error = out.error;
        r.proposals.push(proposal);
        r.counters = counters;
        if (out?.locked === true) r.locked = true;
        r.touchedAt = new Date(ctx.now()).toISOString();
      });
      await touchSlot(ctx.state, saved.initDir, saved.job, ctx.now());
      return result;
    },
  }));
}
