import { TICKET_ACTIONS } from "../../../core/ticket-actions.mjs";

const QUEUED = new Set(["queued", "claimed"]);

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * How many jobs a delete would remove and how many running agents it would stop, counted from the jobs the page holds.
 * The matching follows `stopWork`: the same initiative, the same epic for an epic target, and for a ticket target only the
 * ticket actions whose input names the ticket.
 */
export function workCounts(jobs, target) {
  let queued = 0;
  let running = 0;
  for (const j of jobs) {
    if (j.initiative !== target.initiative) continue;
    if (target.epic !== undefined && j.epic !== target.epic) continue;
    if (target.ticket !== undefined && !(TICKET_ACTIONS.has(j.action) && j.input?.ticket === target.ticket)) continue;
    if (QUEUED.has(j.status)) queued++;
    else if (j.status === "running") running++;
  }
  return { queued, running };
}

/** The sentence about work a delete cuts short, led by a space; empty when there is none. */
function workSentence(queued, running) {
  const parts = [];
  if (queued > 0) parts.push(`${queued} queued ${queued === 1 ? "job is" : "jobs are"} removed`);
  if (running > 0) parts.push(`${running} running ${running === 1 ? "agent is" : "agents are"} stopped`);
  if (parts.length === 0) return "";
  return ` ${parts.join(" and ")}${running > 0 ? " (it may finish its current step)" : ""}.`;
}

/** The question a delete button asks before it posts. */
export function deleteQuestion(kind, f) {
  const work = workSentence(f.queued, f.running);
  if (kind === "initiative") return `Delete initiative ${f.name}? Its ${plural(f.epics ?? 0, "epic", "epics")} and ${plural(f.tickets ?? 0, "ticket", "tickets")} move to the archive.${work}`;
  if (kind === "epic") return `Delete epic ${f.name}? It and its ${plural(f.tickets ?? 0, "ticket", "tickets")} move to the archive.${work}`;
  return `Delete ticket ${f.name}? A copy goes to the archive and every link to it is removed.${work}`;
}

/** Where the page goes once a delete went through, or null when the open view still exists. */
export function routeAfterDelete(action, args, route) {
  if (action === "deleteInitiative") return { slug: null };
  if (action === "deleteEpic") return { slug: route.slug, view: "epics" };
  if (action === "deleteTicket" && route.view === "ticket" && route.ticket === args.ticket) return { slug: route.slug, view: "tickets", epic: route.epic };
  return null;
}

/** Where the page goes when the initiative or the epic of its route turns out to be gone, or null when the route does not name it. */
export function routeWhenGone(route, what) {
  if (what === "initiative") return route.slug !== null ? { slug: null } : null;
  if (route.epic === undefined) return null;
  return { slug: route.slug, view: route.view === "delivery" ? "delivery" : "epics" };
}
