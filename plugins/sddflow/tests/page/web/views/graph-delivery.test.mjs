import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criterion, epicSnapshot, snapshot, ticket } from "../../../fixtures/model.mjs";
import { renderDelivery } from "../../../../src/page/web/views/graph-delivery.mjs";
import { HOSTILE, graphSnapshot, viewData } from "../fixtures.mjs";

/** Epic E1 with three Criteria, three tickets and the given areas; T1 serves P1 and P2 (two areas), T2 serves P3, T3 serves nothing. */
function epic({ areas, title = "Read", statuses = { T1: "draft", T2: "blocked", T3: "done" }, tickets = ["T1", "T2", "T3"] } = {}) {
  return epicSnapshot({
    items: [criterion("P1", "One"), criterion("P2", "Two"), criterion("P3", "Three")],
    tickets: tickets.map((id) => ticket(id)),
    statuses,
    up: { epic: { id: "E1", title }, items: [], codes: {}, states: {} },
    model: {
      codes: { P1: "C1", P2: "C2", P3: "C3" },
      areas,
      links: [{ ticket: "T1", criterion: "P1" }, { ticket: "T1", criterion: "P2" }, { ticket: "T2", criterion: "P3" }],
    },
  });
}
const TWO_AREAS = [{ id: "A1", name: "Reading", criteria: ["P1"] }, { id: "A2", name: "Errors", criteria: ["P2", "P3"] }];

const data = (snap, over = {}) => ({
  ...viewData({ route: { slug: "demo", view: "delivery", epic: "E1" }, snapshot: snap }),
  initiative: graphSnapshot(), search: "", hidden: new Set(), focus: null, selected: null, ...over,
});
const draw = (snap, over) => renderDelivery(data(snap, over)).html;
const ids = (m) => [...m.matchAll(/data-node="([^"]*)"/g)].map((x) => x[1] ?? "");
const edges = (m) => [...m.matchAll(/data-edge="([^"]*)"/g)].map((x) => (x[1] ?? "").replace("&gt;", ">"));

describe("renderDelivery of one epic", () => {
  it("draws the epic, one wedge per area, the Criteria and the tickets, every name qualified", () => {
    const out = draw(epic({ areas: TWO_AREAS }));
    expect([...ids(out)].sort()).toEqual(["E1.C1", "E1.C2", "E1.C3", "E1.T1", "E1.T2", "E1.T3", "initiative"]);
    expect(out.match(/data-area="/g)?.length).toBe(2);
    expect(out).toContain('data-area="Reading"');
    expect(out).toContain('data-area="Errors"');
  });

  it("joins a ticket to every Criterion it serves, including across two areas, and draws a ticket that serves none", () => {
    const out = draw(epic({ areas: TWO_AREAS }));
    expect(edges(out)).toContain("E1.C1>E1.T1");
    expect(edges(out)).toContain("E1.C2>E1.T1");
    expect(edges(out)).toContain("E1.C3>E1.T2");
    expect(edges(out).some((e) => e.endsWith(">E1.T3"))).toBe(false);
    expect(ids(out)).toContain("E1.T3");
  });

  it("draws Criteria and tickets as one unnamed group when the epic has no areas", () => {
    const out = draw(epic({ areas: [] }));
    expect(ids(out)).toContain("E1.C1");
    expect(out).not.toContain("data-area=");
  });

  it("still draws the areas when the epic has no tickets, with no empty panel", () => {
    const out = draw(epic({ areas: TWO_AREAS, tickets: [], statuses: {} }));
    expect(out.match(/data-area="/g)?.length).toBe(2);
    expect(out).not.toContain("graph-empty");
  });

  it("names the area in a Criterion's tooltip and the Criteria in a ticket's", () => {
    const out = draw(epic({ areas: TWO_AREAS }));
    expect(out).toContain("Area: Reading");
    expect(out).toContain("Serves E1.C1, E1.C2");
  });

  it("each node opens its page", () => {
    const out = draw(epic({ areas: TWO_AREAS }), { selected: "E1.T1" });
    expect(out).toContain('href="#/demo/epics/E1/tickets/T1"');
    const crit = draw(epic({ areas: TWO_AREAS }), { selected: "E1.C1" });
    expect(crit).toContain('href="#/demo/epics/E1/criteria/C1"');
  });

  it("the search dims the nodes that do not match", () => {
    const out = draw(epic({ areas: TWO_AREAS }), { search: "E1.T1" });
    expect(out).toMatch(/data-node="E1\.T2"[^>]*opacity="0.2"/);
    expect(out).toMatch(/data-node="E1\.T1"[^>]*opacity="1"/);
  });

  it("escapes an epic title holding markup and draws no inline style", () => {
    const out = draw(epic({ areas: TWO_AREAS, title: HOSTILE }));
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain("<script");
    expect(out).not.toContain(" style=");
  });
});

describe("renderDelivery without an epic", () => {
  const route = { slug: "demo", view: "delivery" };
  const pick = (snap) => renderDelivery({ ...viewData({ route, snapshot: snap }), initiative: snap, search: "", hidden: new Set(), focus: null, selected: null }).html;

  it("asks for an epic and links to each one", () => {
    const out = pick(graphSnapshot());
    expect(out).toContain("Pick an epic");
    expect(out).toContain('href="#/demo/delivery/E1"');
    expect(out).toContain('href="#/demo/delivery/E2"');
    expect(out).not.toContain("<svg");
  });

  it("says so and links to the epics when there are none", () => {
    const out = pick(snapshot({ epics: [] }));
    expect(out).toContain("No epics yet");
    expect(out).toContain('href="#/demo/epics"');
  });
});

describe("renderDelivery with an epic the initiative does not list", () => {
  it("still draws the picker row, not a blank page", () => {
    const out = draw(epic({ areas: TWO_AREAS }), { initiative: snapshot({ epics: [] }) });
    expect(out.length).toBeGreaterThan(0);
  });

  it("marks the chosen epic in the picker row", () => {
    const out = draw(epic({ areas: TWO_AREAS }));
    expect(out).toMatch(/href="#\/demo\/delivery\/E1"[^>]*aria-current="page"/);
  });
});
