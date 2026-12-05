import { appendMemlog } from "./memlog.mjs";
import { appendPlanDecision } from "./status.mjs";
import { withInitiativeLock } from "./fsx.mjs";

/** The plan line was written but the memlog append failed. */
export class MidwayError extends Error {}

function validDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

/**
 * Record a dated decision in the memlog and return the new entry id. With `opts.ticketId` it
 * also appends "Decision: <date>: <text>" to that ticket's plan (the plugin's `decision` command)
 * and logs "Decision: <id>: <text>"; without it the memlog text is "Decision: <text>". Everything
 * is validated before the first write; a memlog failure after the plan write raises MidwayError.
 */
export async function recordDecision(
  initDir,
  text,
  date,
  opts = {},
) {
  if (typeof text !== "string" || !text.trim()) throw new Error("text: the decision text is empty");
  if (/[\r\n]/.test(text)) throw new Error("text: a decision must not contain a newline");
  if (typeof date !== "string" || !validDate(date)) throw new Error("date: use YYYY-MM-DD");
  return withInitiativeLock(initDir, async () => {
    let source = opts.source || "sddflow app";
    if (opts.ticketId) {
      const planSource = await appendPlanDecision(initDir, opts.ticketId, date, text);
      if (!opts.source) source = planSource;
    }
    try {
      const e = await appendMemlog(initDir, {
        type: "decision", date, source, supersedes: null,
        text: opts.ticketId ? `Decision: ${opts.ticketId}: ${text}` : `Decision: ${text}`,
      });
      return e.id;
    } catch (err) {
      if (opts.ticketId) throw new MidwayError((err).message);
      throw err;
    }
  });
}
