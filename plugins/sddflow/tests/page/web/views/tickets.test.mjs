import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criterion, epicSnapshot, snapshot, ticket } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { columnOf, renderTickets } from "../../../../src/page/web/views/tickets.mjs";
import { builtRequests, confirmedRequests, expectAccepted, expectAcceptedByActions, fieldsOutsideScope } from "./controls.mjs";
import { epicViewData, jobOf, richEpicSnapshot, targetsOf, viewData, xssEpicSnapshot } from "../fixtures.mjs";

const data = (over = {}) => epicViewData("tickets", over);
const card = (out, name) => out.split("<li ").find((c) => c.startsWith(`aria-label="${name}"`)) ?? "";

describe("columnOf", () => {
  it("puts in progress, in review and built in progress; done and dropped in done; the rest to do", () => {
    expect(["draft", "ready-for-dev", "blocked"].map((s) => columnOf(s))).toEqual(["todo", "todo", "todo"]);
    expect(["in-progress", "in-review", "built"].map((s) => columnOf(s))).toEqual(["progress", "progress", "progress"]);
    expect(["done", "dropped"].map((s) => columnOf(s))).toEqual(["done", "done"]);
  });
});

describe("renderTickets", () => {
  it("opens with how many tickets are done, then three columns with each ticket in its own", () => {
    const out = renderTickets(data()).html;
    expect(out.startsWith('<p class="gate-line">1 of 4 tickets done')).toBe(true);
    const [todo, progress, done] = out.split('<section aria-label=').slice(2).map((c) => c);
    expect(todo).toContain('aria-label="E1.T1"');
    expect(todo).toContain('aria-label="E1.T4"');
    expect(progress).toContain('aria-label="E1.T2"');
    expect(done).toContain('aria-label="E1.T3"');
  });

  it("links each card to its ticket page", () => {
    expect(renderTickets(data()).html).toContain('href="#/demo/epics/E1/tickets/T2"');
  });

  it("has no drag and drop", () => {
    expect(renderTickets(data()).html).not.toMatch(/draggable|ondrag/);
  });

  it("moves between to do and in progress with a mark sign-off carrying the stored id", () => {
    const out = renderTickets(data()).html;
    expect(card(out, "E1.T4")).toContain("&quot;status&quot;:&quot;in-progress&quot;");
    expect(card(out, "E1.T2")).toContain("&quot;status&quot;:&quot;ready-for-dev&quot;");
    expect(card(out, "E1.T4")).toContain('aria-label="Move E1.T4 to in progress"');
  });

  it("asks before marking done or dropped, and a done ticket offers no move", () => {
    const out = renderTickets(data()).html;
    const t2 = card(out, "E1.T2");
    expect(t2).toContain('data-confirm="Mark E1.T2 done? Only you can do this, and it is recorded as your decision."');
    expect(t2).toContain('data-confirm="Mark E1.T2 dropped?');
    expect(card(out, "E1.T3")).not.toContain('data-signoff="mark"');
  });

  it("a paused ticket takes no verdict, only a move", () => {
    const s = richEpicSnapshot();
    const paused = { ...s, view: { ...s.view, paused: ["T2"] } };
    const t2 = card(renderTickets(data({ snapshot: paused })).html, "E1.T2");
    expect(t2).toContain("paused");
    expect(t2).not.toContain("Mark done");
    expect(t2).toContain("Move to to do");
  });

  it("shows the estimate, logged and elapsed hours, and an over-estimate flag", () => {
    const out = renderTickets(data()).html;
    expect(card(out, "E1.T2")).toContain("Estimated 2 h, logged 2.5 h");
    expect(card(out, "E1.T2")).toContain("Over estimate");
    expect(card(out, "E1.T3")).toContain("Elapsed 1.5 h");
    expect(card(out, "E1.T4")).toContain("No estimate, logged 0 h");
  });

  it("shows the agent's proposed estimate with Accept for that ticket", () => {
    const out = renderTickets(data()).html;
    expect(card(out, "E1.T1")).toContain("Agent proposes 3 h");
    expect(card(out, "E1.T1")).toContain('data-signoff="acceptEstimate"');
    expect(card(out, "E1.T2")).not.toContain("acceptEstimate");
  });

  it("offers Start before a span is open and End while one is, never both", () => {
    const out = renderTickets(data()).html;
    expect(card(out, "E1.T2")).toContain('data-signoff="endTask"');
    expect(card(out, "E1.T2")).not.toContain('data-signoff="startTask"');
    expect(card(out, "E1.T4")).toContain('data-signoff="startTask"');
    expect(card(out, "E1.T4")).not.toContain('data-signoff="endTask"');
  });

  it("shows an unknown with Clear unknown, which posts an empty unknown", () => {
    const out = renderTickets(data()).html;
    expect(card(out, "E1.T1")).toContain("Unknown: the file format");
    const clear = builtRequests(out, "demo", "E1").find((b) => b.action === "setUnknown");
    expect(clear?.request.body).toEqual({ id: "T1", unknown: "" });
  });

  it("queues linkCriteria for a draft ticket with no link, with its state, and not for a linked one", () => {
    const none = renderTickets(data()).html;
    expect(card(none, "E1.T1")).toContain('data-queue="linkCriteria"');
    expect(card(none, "E1.T1")).toContain("No Criteria linked");
    expect(card(none, "E1.T2")).not.toContain("linkCriteria");
    const queued = renderTickets(data({ jobs: [jobOf({ id: "j1", action: "linkCriteria", epic: "E1", input: { ticket: "T1" } })] })).html;
    expect(card(queued, "E1.T1")).toContain(">queued<");
    const other = renderTickets(data({ jobs: [jobOf({ id: "j1", action: "linkCriteria", epic: "E1", input: { ticket: "T4" } })] })).html;
    expect(card(other, "E1.T1")).not.toContain(">queued<");
  });

  it("queues verification for the epic, and only hints at the terminal for a new ticket", () => {
    const out = renderTickets(data()).html;
    expect(out).toContain('data-queue="verify"');
    expect(out).toContain("Ask the agent");
    expect(out).not.toMatch(/New ticket|data-queue="propose/);
  });

  it("locks verification, with a banner, while the initiative is unconfirmed, but moves still work", () => {
    const s = epicSnapshot({ tickets: [ticket("T1")], statuses: { T1: "draft" }, model: { confirmations: [] } });
    const out = renderTickets(data({ snapshot: s })).html;
    expect(out).toContain('aria-label="Initiative lock"');
    expect(out).toMatch(/data-queue="verify"[^>]*disabled/);
    expect(out).toContain('data-signoff="mark"');
  });

  it("the work log's fields travel with Log work only, as numbers and a date the action accepts", () => {
    const out = renderTickets(data()).html;
    const log = builtRequests(out, "demo", "E1").filter((b) => b.action === "logWork");
    expect(log.length).toBe(4);
    expect(log[0]?.request.body).toEqual({ ticket: "T1", hours: 1.5, date: "2026-12-04", note: "because it is settled" });
    expect(card(out, "E1.T2")).toContain('value="2026-12-04"');
    expect(fieldsOutsideScope(out)).toBe(0);
  });

  it("no other control posts a work-log field", () => {
    const out = renderTickets(data()).html;
    for (const b of builtRequests(out, "demo", "E1").filter((x) => x.action !== "logWork")) expect(Object.keys(b.request.body), b.action).not.toContain("hours");
  });

  it("every control's request is accepted by its action, and so is each confirm prompt's Yes", () => {
    const out = renderTickets(data()).html;
    const seen = expectAcceptedByActions(out, "demo", "E1");
    for (const a of ["mark", "setUnknown", "acceptEstimate", "startTask", "endTask", "logWork", "linkCriteria", "verify"]) expect(seen, a).toContain(a);
    const yes = confirmedRequests(out, "demo", "E1");
    expect(yes.filter((b) => b.action === "mark").map((b) => (b.request.body).status).sort()).toEqual(["done", "done", "dropped", "dropped"]);
    expect(yes.filter((b) => b.action === "deleteTicket")).toHaveLength(4);
    expectAccepted(yes);
  });

  it("shows no calibration ratio before a finished ticket has both, and a ratio after", () => {
    expect(renderTickets(data({ snapshot: epicSnapshot({ tickets: [ticket("T1")] }) })).html).toContain("No finished ticket has both an estimate and logged hours yet.");
    expect(renderTickets(data()).html).toContain("Type feature: 2 times the estimate");
  });

  it("an initiative snapshot has no board: it says so with a way to the epics", () => {
    const out = renderTickets(viewData({ route: { slug: "demo", view: "tickets" }, snapshot: snapshot() })).html;
    expect(out).toContain("Tickets belong to an epic");
    expect(out).toContain('href="#/demo/epics"');
  });

  it("escapes hostile text, uses no style attribute and every link parses to a route", () => {
    const out = renderTickets(data({ snapshot: xssEpicSnapshot() })).html;
    expect(out).not.toContain("<script");
    expect(out).not.toMatch(/\sstyle=/);
    for (const t of targetsOf(renderTickets(data()).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });
});

describe("renderTickets delete buttons", () => {
  it("puts Delete ticket on every card in every column, asking with the ticket's name", () => {
    const out = renderTickets(data({ jobs: [jobOf({ id: "j1", action: "recheckTicket", epic: "E1", status: "running", input: { ticket: "T2" } })] })).html;
    for (const [id, tail] of [["T1", ""], ["T2", " 1 running agent is stopped (it may finish its current step)."], ["T3", ""], ["T4", ""]]) {
      expect(card(out, `E1.${id}`)).toContain(`data-confirm="Delete ticket E1.${id}? A copy goes to the archive and every link to it is removed.${tail}"`);
    }
    expect(out.match(/data-signoff="deleteTicket"/g)).toHaveLength(4);
    expect(card(out, "E1.T2")).toContain('data-args="{&quot;ticket&quot;:&quot;T2&quot;}"');
  });
  it("posts an action the server accepts", () => {
    expect(expectAcceptedByActions(renderTickets(data()).html, "demo", "E1")).toContain("deleteTicket");
  });
  it("renders no Delete ticket for an imported point", () => {
    const s = epicSnapshot({ items: [criterion("T5", "An imported point")], tickets: [ticket("T5"), ticket("T6")], statuses: { T5: "draft", T6: "draft" } });
    const out = renderTickets(data({ snapshot: s })).html;
    expect(card(out, "E1.T6")).toContain('data-signoff="deleteTicket"');
    expect(card(out, "E1.T5")).not.toContain("deleteTicket");
    expect(out.match(/data-signoff="deleteTicket"/g)).toHaveLength(1);
  });
});
