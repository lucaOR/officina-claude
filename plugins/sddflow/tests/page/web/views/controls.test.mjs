import { describe, expect, it } from "../../../helpers/expect.mjs";
import { TEXT_ACTIONS, WRITER_ONLY_ACTIONS } from "../../../../src/actions/text.mjs";
import { PAGE_ACTIONS } from "../../../../src/page/actions.mjs";
import { briefDigest } from "../../../../src/core/readiness.mjs";
import { criteriaDigest } from "../../../../src/core/model.mjs";
import { JOB_ACTIONS } from "../../../../src/state/jobs.mjs";
import { renderCriteria } from "../../../../src/page/web/views/criteria.mjs";
import { renderCriterion } from "../../../../src/page/web/views/criterion.mjs";
import { renderDashboard } from "../../../../src/page/web/views/dashboard.mjs";
import { withEpicTabs } from "../../../../src/page/web/views/epic-tabs.mjs";
import { renderDelivery } from "../../../../src/page/web/views/graph-delivery.mjs";
import { renderOverview } from "../../../../src/page/web/views/graph-overview.mjs";
import { renderRequirementsGraph } from "../../../../src/page/web/views/graph-requirements.mjs";
import { renderEpics } from "../../../../src/page/web/views/epics.mjs";
import { renderInitiative } from "../../../../src/page/web/views/initiative.mjs";
import { renderLanes } from "../../../../src/page/web/views/lanes.mjs";
import { renderRequirements } from "../../../../src/page/web/views/requirements.mjs";
import { renderTicket } from "../../../../src/page/web/views/ticket.mjs";
import { renderTickets } from "../../../../src/page/web/views/tickets.mjs";
import { check, criterion, emptyDashboard, epicCriterion, epicSummary, snapshot } from "../../../fixtures/model.mjs";
import { builtRequests, confirmedRequests, expectAccepted, fieldsOutsideScope, scopesOf } from "./controls.mjs";
import { HOSTILE, confirmableTicketSnapshot, graphSnapshot, jobOf, jobsEveryStatus, richEpicSnapshot, viewData, xssEpicSnapshot, xssJobs, xssSnapshot } from "../fixtures.mjs";

/** An initiative with real-format ids, an open finding, an open stored check, an epic that has an unverified batch, and a split to propose. */
function initiative(confirmed) {
  const brief = { description: "Export the data", references: [], notes: [] };
  const items = [criterion("C1", "Export works"), criterion("C2", "Totals add up")];
  return snapshot({
    brief, items, refinedBy: { C1: ["E1.C1"] },
    findings: [{ id: "F1", kind: "gap", text: "C1 is vague", refs: ["C1"], status: "open", closedReason: "" }],
    model: {
      codes: { C1: "C1", C2: "C2" }, checks: [check("K1", "hole", ["C2"])], checkRun: { digest: criteriaDigest(items), at: "2026-12-01" },
      confirmations: confirmed ? [{ kind: "initiative", id: "initiative", digest: briefDigest(brief), at: "2026-12-01" }] : [],
    },
    epics: [
      epicSummary({ id: "E1", criteria: [epicCriterion("C1", { refines: ["C1"] })], tickets: [{ id: "T1", code: "E1.T1", title: "a", status: "draft", serves: ["C1"] }], dashboard: emptyDashboard({ next: { label: "Check 3 items against code", target: "tickets", action: "verify-batch" } }) }),
    ],
  });
}

const INIT = { slug: "demo" };
const EPIC = { slug: "demo", epic: "E1" };
const initiativeCases = (snap, tag) => [
  { name: `dashboard ${tag}`, render: renderDashboard, route: { ...INIT, view: "dashboard" }, snapshot: snap },
  { name: `initiative ${tag}`, render: renderInitiative, route: { ...INIT, view: "initiative" }, snapshot: snap },
  { name: `criteria ${tag}`, render: renderCriteria, route: { ...INIT, view: "criteria" }, snapshot: snap },
  { name: `criterion C1 ${tag}`, render: renderCriterion, route: { ...INIT, view: "criterion", code: "C1" }, snapshot: snap },
  { name: `criterion C2 ${tag}`, render: renderCriterion, route: { ...INIT, view: "criterion", code: "C2" }, snapshot: snap },
  { name: `epics ${tag}`, render: renderEpics, route: { ...INIT, view: "epics" }, snapshot: snap },
  { name: `lanes ${tag}`, render: renderLanes, route: { ...INIT, view: "lanes" }, snapshot: snap },
  { name: `overview graph ${tag}`, render: renderOverview, route: { ...INIT, view: "graph" }, snapshot: snap },
  { name: `delivery graph ${tag}`, render: withInitiative(renderDelivery), route: { ...INIT, view: "delivery" }, snapshot: snap },
];
const epicCases = (snap, tag) => [
  { name: `epic criteria ${tag}`, render: withEpicTabs(renderCriteria), route: { ...EPIC, view: "epic" }, snapshot: snap },
  { name: `epic criterion ${tag}`, render: withEpicTabs(renderCriterion), route: { ...EPIC, view: "criterion", code: "C1" }, snapshot: snap },
  { name: `epic tickets ${tag}`, render: withEpicTabs(renderTickets), route: { ...EPIC, view: "tickets" }, snapshot: snap },
  ...["T1", "T2", "T3", "T4"].map((t) => ({ name: `epic ticket ${t} ${tag}`, render: withEpicTabs(renderTicket), route: { ...EPIC, view: "ticket", ticket: t }, snapshot: snap })),
  { name: `epic requirements ${tag}`, render: withEpicTabs(renderRequirements), route: { ...EPIC, view: "requirements" }, snapshot: snap },
  { name: `epic lanes ${tag}`, render: withEpicTabs(renderLanes), route: { ...EPIC, view: "lanes" }, snapshot: snap },
  ...["C1", "C2"].map((code) => ({ name: `epic requirements graph ${code} ${tag}`, render: withEpicTabs(renderRequirementsGraph), route: { ...EPIC, view: "requirement", code }, snapshot: snap })),
];

const confirmable = [{ name: "epic ticket T1 confirmable", render: withEpicTabs(renderTicket), route: { ...EPIC, view: "ticket", ticket: "T1" }, snapshot: confirmableTicketSnapshot() }];
const withInitiative = (render) => (d) => render({ ...d, initiative: d.snapshot });
const deliveryEpic = (snap, tag) => ({ name: `delivery epic graph ${tag}`, render: withInitiative(renderDelivery), route: { ...INIT, view: "delivery", epic: "E1" }, snapshot: snap });
const graphs = [deliveryEpic(richEpicSnapshot(), "rich"), { name: "overview graph rich", render: renderOverview, route: { ...INIT, view: "graph" }, snapshot: graphSnapshot() }, { name: "delivery graph rich", render: renderDelivery, route: { ...INIT, view: "delivery" }, snapshot: graphSnapshot() }];
const REAL = [...graphs, deliveryEpic(initiative(true), "confirmed"), ...initiativeCases(initiative(true), "confirmed"), ...initiativeCases(initiative(false), "unconfirmed"), ...epicCases(richEpicSnapshot(), "rich"), ...confirmable];
const HOSTILE_CASES = [deliveryEpic(xssEpicSnapshot(), "xss"), ...initiativeCases(xssSnapshot(), "xss"), ...epicCases(xssEpicSnapshot(), "xss")];

const split = [{ text: "Rows are read", epic: "E1", newEpic: null }, { text: "A new area", epic: null, newEpic: "Reports" }];
const recheckLinks = [{ criterion: "P2", code: "E1.C2", ticket: "T1", label: "E1.T1", title: "Write the exporter" }];
const recheckTicket = { ticket: "T2", label: "E1.T2", add: [{ criterion: "P2", code: "E1.C2" }], remove: [{ criterion: "P1", code: "E1.C1" }] };
/** Jobs: none, one in every state, and finished jobs holding proposals for every view that shows them. */
const withResults = () => [
  jobOf({ id: "s", action: "proposeSplit", status: "done", input: { criterion: "C1" }, result: split }),
  jobOf({ id: "r", action: "recheckLinks", epic: "E1", status: "done", result: recheckLinks }),
  jobOf({ id: "t", action: "recheckTicket", epic: "E1", status: "done", input: { ticket: "T2" }, result: recheckTicket }),
  jobOf({ id: "l", action: "linkCriteria", epic: "E1", input: { ticket: "T1" } }),
];
const JOB_SETS = [["no jobs", () => []], ["every job state", jobsEveryStatus], ["finished with proposals", withResults]];

/** Renders every case under every job set, naming the case in each failure. */
const eachRender = (cases, f, sets = JOB_SETS) => {
  for (const c of cases) {
    for (const [jobName, jobs] of sets) f(`${c.name} / ${jobName}`, c.render({ ...viewData({ route: c.route, snapshot: c.snapshot, jobs: jobs() }), search: "", hidden: new Set(), focus: null, selected: null }).html, c);
  }
};

const attrValues = (markup) => [...markup.matchAll(/\sdata-[\w-]+="([^"]*)"/g)].map((m) => m[1] ?? "");
const attrOf = (markup, name) => [...markup.matchAll(new RegExp(`\\sdata-${name}="([^"]*)"`, "g"))].map((m) => m[1] ?? "");

/** Which sign-off a typed field may sit beside: the rule text, the reasons, the link picker, the spec boxes and the work log. */
const FIELD_OWNER = {
  ruling: ["rule"], reason: ["closeFinding", "closeCheck"], ticket: ["linkTicket"], ids: ["writeSpec"], hours: ["logWork"], date: ["logWork"], note: ["logWork"],
};

describe("what every view's controls may be", () => {
  it("the matrix renders something with controls in every sign-off and queue the page offers", () => {
    const seen = new Set();
    eachRender(REAL, (_l, markup) => {
      for (const a of [...attrOf(markup, "signoff"), ...attrOf(markup, "queue")]) seen.add(a);
    });
    for (const a of ["confirmInitiative", "confirmCriterion", "removeCriterion", "closeFinding", "closeCheck", "rule", "defer", "acceptSplit", "linkTicket", "unlinkTicket", "mark", "setUnknown", "acceptEstimate", "startTask", "endTask", "logWork", "confirmTicket", "writeSpec", "markSeen", "deleteInitiative", "deleteEpic", "deleteTicket"]) expect(seen.has(a), `signoff ${a} is never rendered`).toBe(true);
    for (const a of ["proposeSplit", "runClustering", "recheckLinks", "recheckTicket", "linkCriteria", "verify"]) expect(seen.has(a), `queue ${a} is never rendered`).toBe(true);
  });

  it("every data-signoff names a page action and every data-queue a job action", () => {
    eachRender([...REAL, ...HOSTILE_CASES], (label, markup) => {
      for (const a of attrOf(markup, "signoff")) expect(Object.hasOwn(PAGE_ACTIONS, a), `${label}: ${a}`).toBe(true);
      for (const a of attrOf(markup, "queue")) expect(Object.hasOwn(JOB_ACTIONS, a), `${label}: ${a}`).toBe(true);
    });
  });

  it("no text or writer-only action appears as any data attribute value", () => {
    const banned = new Set([...Object.keys(TEXT_ACTIONS), ...Object.keys(WRITER_ONLY_ACTIONS)]);
    expect(banned.size).toBeGreaterThan(0);
    eachRender(REAL, (label, markup) => {
      for (const v of attrValues(markup)) expect(banned.has(v), `${label}: ${v}`).toBe(false);
    });
  });

  it("no form, contenteditable or textarea, and every input is a typed field of an allowed control", () => {
    eachRender([...REAL, ...HOSTILE_CASES], (label, markup) => {
      expect(markup, label).not.toMatch(/<form|contenteditable|<textarea/i);
      for (const input of markup.match(/<input\b[^>]*>/g) ?? []) expect(input.includes("data-field=") || input.includes("data-node-search"), `${label}: ${input}`).toBe(true); // the graph's search box dims nodes and posts nothing
      expect(fieldsOutsideScope(markup), `${label}: a field outside every scope`).toBe(0);
      for (const scope of scopesOf(markup)) {
        for (const f of scope.fields) expect(FIELD_OWNER[f]?.some((a) => scope.actions.includes(a)), `${label}: field ${f} with ${scope.actions.join(",")}`).toBe(true);
      }
    });
  });

  it("no view uses a style attribute", () => {
    eachRender([...REAL, ...HOSTILE_CASES], (label, markup) => expect(markup, label).not.toContain(" style="));
  });

  it("a queue button names its level: an epic action carries an epic, an initiative action none", () => {
    eachRender(REAL, (label, markup, c) => {
      for (const b of builtRequests(markup, "demo", c.route.epic)) {
        if (b.control.attrs["data-queue"] === undefined) continue;
        const level = JOB_ACTIONS[b.action]?.level;
        expect((b.request.body).epic !== undefined, `${label}: ${b.action} is ${level}`).toBe(level === "epic");
      }
    });
  });

  it("every control's request, built from its own field scope, is accepted by its action's input check", () => {
    const seen = new Set();
    eachRender(REAL, (_label, markup, c) => {
      for (const a of expectAccepted(builtRequests(markup, "demo", c.route.epic))) seen.add(a);
    });
    expect(seen.size).toBeGreaterThan(20);
  });

  it("every confirm prompt's own Yes button builds a request the action accepts", () => {
    let prompts = 0;
    eachRender(REAL, (_label, markup, c) => {
      const yes = confirmedRequests(markup, "demo", c.route.epic);
      prompts += yes.length;
      expectAccepted(yes);
    });
    expect(prompts).toBeGreaterThan(10);
  });

  it("a control owns every field of its scope: no foreign input rides along, and a queue button shares a scope with none", () => {
    eachRender(REAL, (label, markup, c) => {
      for (const b of builtRequests(markup, "demo", c.route.epic)) {
        for (const f of b.fields) expect(FIELD_OWNER[f]?.includes(b.action), `${label}: ${b.action} shares a scope with field ${f}`).toBe(true);
      }
    });
  });
});

describe("hostile text in every view", () => {
  it("is escaped: no script, image or raw payload comes out of any view, with any job", () => {
    const sets = [...JOB_SETS, ["hostile jobs", xssJobs]];
    eachRender(HOSTILE_CASES, (label, markup) => {
      expect(markup, label).not.toContain("<script");
      expect(markup, label).not.toContain("<img");
      expect(markup, label).not.toContain(HOSTILE);
      expect(markup, label).not.toMatch(/(?:href|src)="\s*javascript:/i);
    }, sets);
  });
});
