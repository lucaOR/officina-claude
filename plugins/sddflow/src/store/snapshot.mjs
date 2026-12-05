import { assignCodes } from "../core/codes.mjs";
import { projectDashboard } from "../core/dashboard.mjs";
import { deriveView, isCriterionItem, refinedIds, relatedOf, upStates } from "../core/model.mjs";
import { deriveReadiness } from "../core/readiness.mjs";
import { briefEditedAt, readBrief } from "./brief.mjs";
import { listEpics } from "./epics.mjs";
import { loadFindings } from "./findings.mjs";
import { loadItems } from "./imports.mjs";
import { readTitle } from "./initiative.mjs";
import { digestsOf, readLastLooked, touchLastLooked } from "./lastlooked.mjs";
import { readMemlog } from "./memlog.mjs";
import { loadModel, validateModel } from "./model.mjs";
import { proposeSpec, readRequirements } from "./requirements.mjs";
import { epicDir, scopeOf } from "./scope.mjs";
import { getStatus } from "./status.mjs";
import { loadTickets } from "./tickets.mjs";
import { loadTime } from "./time.mjs";

export { touchLastLooked };

/** What one folder holds, before any level decides how to read it. */

/** Read everything one folder (an initiative or an epic) holds. Writes nothing. `initiative` is the initiative Criterion ids an epic's refine rows may name. */
async function readFolder(dir, initiative) {
  const items = await loadItems(dir);
  const tickets = await loadTickets(dir);
  const reqs = await readRequirements(dir);
  const proposals = await proposeSpec(dir).catch(() => ({ new: [], superseded: [] }));
  const findings = await loadFindings(dir);
  const statuses = {};
  for (const t of tickets) statuses[t.id] = await getStatus(dir, t.id);
  const time = await loadTime(dir);
  const memlog = await readMemlog(dir);
  const lastLooked = await readLastLooked(dir);
  const model = await loadModel(dir);
  // Codes are assigned in memory only; the first model write persists them. Findings from a hand-edited file ride along as checks.
  model.codes = assignCodes(items.filter(isCriterionItem).map((i) => i.id), model.codes);
  model.checks.push(...validateModel(model, { criteria: items.filter(isCriterionItem).map((i) => i.id), tickets: tickets.map((t) => t.id), ...(initiative ? { initiative } : {}) }));
  return { items, tickets, statuses, reqs, proposals, findings, time, memlog, lastLooked, model };
}

/** What an epic takes from its initiative: the title, brief and findings it shows, and the initiative folder's own data. */

async function readHead(initDir) {
  const folder = await readFolder(initDir);
  return { folder, title: await readTitle(initDir), brief: await readBrief(initDir), findings: folder.findings, editedAt: await briefEditedAt(initDir) };
}

/** The epic's snapshot, built from the initiative data already read. */
function epicSnapshot(head, ref, f) {
  const { folder: init } = head;
  const readiness = deriveReadiness(init.model, head.brief, head.findings);
  const up = { epic: ref, items: init.items.filter(isCriterionItem), codes: init.model.codes, states: upStates(init.model, init.items) };
  const related = relatedOf({ level: "epic", model: f.model, up, epics: [] });
  const view = deriveView(f.model, f.items, f.tickets, { level: "epic", readiness, up, related });
  return {
    ...f, title: head.title, brief: head.brief, findings: head.findings, ...(head.editedAt ? { briefEditedAt: head.editedAt } : {}),
    digests: digestsOf({ items: f.items, tickets: f.tickets, statuses: f.statuses }), view, level: "epic", up, epics: [],
  };
}

function summarise(s, ref, now) {
  const m = s.model;
  const code = (id) => s.view.codeOf[id] ?? id;
  return {
    id: ref.id, title: ref.title,
    criteria: s.items.filter(isCriterionItem).map((i) => ({
      id: i.id, code: code(i.id), text: i.text, refines: refinedIds(m, i.id), state: s.view.states[i.id] ?? "draft",
      confirmed: m.confirmations.some((c) => c.kind === "criterion" && c.id === i.id), stale: s.view.stale.includes(i.id),
    })),
    tickets: s.tickets.map((t) => ({
      id: t.id, code: `${ref.id}.${t.id}`, title: t.title, status: s.statuses[t.id] ?? "todo",
      serves: [...new Set(m.links.filter((l) => l.ticket === t.id).map((l) => l.criterion))],
    })),
    checkerFresh: s.view.gates.checkerRun === true, openChecks: m.checks.filter((c) => c.status === "open").length,
    criteriaGreen: s.view.gates.criteriaGreen, staleTickets: s.tickets.filter((t) => s.view.stale.includes(t.id)).length,
    dashboard: projectDashboard(s, now),
  };
}

/** Read an initiative folder (with a summary of each epic) or an epic folder (with the initiative above it), by where `dir` sits. Writes nothing. */
export async function loadSnapshot(dir) {
  const scope = scopeOf(dir);
  const head = await readHead(scope.initDir);
  if (scope.level === "epic") {
    const ref = (await listEpics(scope.initDir)).find((e) => e.id === scope.epic) ?? { id: scope.epic, title: scope.epic };
    const initIds = head.folder.items.filter(isCriterionItem).map((i) => i.id);
    return epicSnapshot(head, ref, await readFolder(scope.epicDir, initIds));
  }
  const { folder } = head;
  const initIds = folder.items.filter(isCriterionItem).map((i) => i.id);
  const now = new Date().toISOString();
  const epics = [];
  const refinedBy = {};
  for (const ref of await listEpics(scope.initDir)) {
    const e = epicSnapshot(head, ref, await readFolder(epicDir(scope.initDir, ref.id), initIds));
    const summary = summarise(e, ref, now);
    epics.push(summary);
    for (const c of summary.criteria) for (const i of c.refines) (refinedBy[i] ??= []).push(c.code);
  }
  const partial = { level: "initiative", model: folder.model, up: undefined, epics };
  const readiness = deriveReadiness(folder.model, head.brief, head.findings);
  const view = deriveView(folder.model, folder.items, folder.tickets, { level: "initiative", readiness, refinedBy, related: relatedOf(partial) });
  return {
    ...folder, title: head.title, brief: head.brief, ...(head.editedAt ? { briefEditedAt: head.editedAt } : {}),
    digests: digestsOf({ items: folder.items, tickets: folder.tickets, statuses: folder.statuses }), view, level: "initiative", epics,
  };
}
