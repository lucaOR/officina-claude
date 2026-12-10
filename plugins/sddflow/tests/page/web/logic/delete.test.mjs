import { describe, expect, it } from "../../../helpers/expect.mjs";
import { deleteQuestion, routeAfterDelete, routeWhenGone, workCounts } from "../../../../src/page/web/logic/delete.mjs";
import { jobOf } from "../fixtures.mjs";

describe("deleteQuestion", () => {
  it("says what goes for an initiative", () => {
    expect(deleteQuestion("initiative", { name: "Payments", epics: 3, tickets: 41, queued: 2, running: 1 }))
      .toBe("Delete initiative Payments? Its 3 epics and 41 tickets move to the archive. 2 queued jobs are removed and 1 running agent is stopped (it may finish its current step).");
  });
  it("leaves out the work sentence when nothing runs", () => {
    expect(deleteQuestion("epic", { name: "E2 · Export", tickets: 1, queued: 0, running: 0 })).toBe("Delete epic E2 · Export? It and its 1 ticket move to the archive.");
  });
  it("counts one queued job in the singular", () => {
    expect(deleteQuestion("epic", { name: "E1", tickets: 2, queued: 1, running: 0 })).toBe("Delete epic E1? It and its 2 tickets move to the archive. 1 queued job is removed.");
  });
  it("says running agents alone, with the step note", () => {
    expect(deleteQuestion("epic", { name: "E1", tickets: 2, queued: 0, running: 2 }))
      .toBe("Delete epic E1? It and its 2 tickets move to the archive. 2 running agents are stopped (it may finish its current step).");
  });
  it("says what goes for a ticket", () => {
    expect(deleteQuestion("ticket", { name: "E1.T4", queued: 0, running: 0 })).toBe("Delete ticket E1.T4? A copy goes to the archive and every link to it is removed.");
    expect(deleteQuestion("ticket", { name: "E1.T4", queued: 1, running: 1 }))
      .toBe("Delete ticket E1.T4? A copy goes to the archive and every link to it is removed. 1 queued job is removed and 1 running agent is stopped (it may finish its current step).");
  });
});

describe("workCounts", () => {
  const jobs = [
    jobOf({ id: "a", action: "runChecks", epic: "E1", status: "queued" }),
    jobOf({ id: "b", action: "runChecks", epic: "E1", status: "claimed" }),
    jobOf({ id: "c", action: "runChecks", epic: "E1", status: "running" }),
    jobOf({ id: "d", action: "runChecks", epic: "E2", status: "running" }),
    jobOf({ id: "e", action: "runChecks", epic: "E1", status: "done" }),
    jobOf({ id: "f", action: "runChecks", epic: "E1", status: "failed" }),
    jobOf({ id: "g", action: "runChecks", initiative: "other", epic: "E1", status: "running" }),
    jobOf({ id: "h", action: "runClustering", status: "queued" }),
  ];
  it("counts queued and claimed as queued, and running as running, for the target only", () => {
    expect(workCounts(jobs, { initiative: "demo" })).toEqual({ queued: 3, running: 2 });
    expect(workCounts(jobs, { initiative: "demo", epic: "E1" })).toEqual({ queued: 2, running: 1 });
    expect(workCounts(jobs, { initiative: "demo", epic: "E2" })).toEqual({ queued: 0, running: 1 });
  });
  it("a ticket target counts only linkCriteria and recheckTicket for that ticket", () => {
    const tj = [
      jobOf({ id: "1", action: "linkCriteria", epic: "E1", status: "queued", input: { ticket: "T4" } }),
      jobOf({ id: "2", action: "recheckTicket", epic: "E1", status: "running", input: { ticket: "T4" } }),
      jobOf({ id: "3", action: "recheckTicket", epic: "E1", status: "running", input: { ticket: "T5" } }),
      jobOf({ id: "4", action: "runChecks", epic: "E1", status: "running", input: { ticket: "T4" } }),
      jobOf({ id: "5", action: "linkCriteria", epic: "E1", status: "queued" }),
      jobOf({ id: "6", action: "linkCriteria", epic: "E2", status: "queued", input: { ticket: "T4" } }),
    ];
    expect(workCounts(tj, { initiative: "demo", epic: "E1", ticket: "T4" })).toEqual({ queued: 1, running: 1 });
  });
});

describe("routeAfterDelete / routeWhenGone", () => {
  it("an initiative delete goes to the list", () => expect(routeAfterDelete("deleteInitiative", {}, { slug: "demo", view: "initiative" })).toEqual({ slug: null }));
  it("an epic delete goes to the epics tab", () => expect(routeAfterDelete("deleteEpic", {}, { slug: "demo", view: "tickets", epic: "E1" })).toEqual({ slug: "demo", view: "epics" }));
  it("a ticket delete from its own page goes to the ticket list", () => expect(routeAfterDelete("deleteTicket", { ticket: "T4" }, { slug: "demo", view: "ticket", epic: "E1", ticket: "T4" })).toEqual({ slug: "demo", view: "tickets", epic: "E1" }));
  it("a ticket delete from the list stays", () => expect(routeAfterDelete("deleteTicket", { ticket: "T4" }, { slug: "demo", view: "tickets", epic: "E1" })).toBe(null));
  it("a delete of another ticket than the open page's stays", () => expect(routeAfterDelete("deleteTicket", { ticket: "T5" }, { slug: "demo", view: "ticket", epic: "E1", ticket: "T4" })).toBe(null));
  it("other actions stay", () => expect(routeAfterDelete("mark", {}, { slug: "demo", view: "tickets", epic: "E1" })).toBe(null));
  it("a gone epic sends an epic route to the epics tab and leaves an initiative route", () => {
    expect(routeWhenGone({ slug: "demo", view: "tickets", epic: "E1" }, "epic")).toEqual({ slug: "demo", view: "epics" });
    expect(routeWhenGone({ slug: "demo", view: "criteria" }, "epic")).toBe(null);
  });
  it("a gone epic on Delivery goes back to the epic picker", () => {
    expect(routeWhenGone({ slug: "demo", view: "delivery", epic: "E9" }, "epic")).toEqual({ slug: "demo", view: "delivery" });
  });
  it("a gone initiative sends any initiative route to the list and leaves the list", () => {
    expect(routeWhenGone({ slug: "demo", view: "criteria" }, "initiative")).toEqual({ slug: null });
    expect(routeWhenGone({ slug: null }, "initiative")).toBe(null);
  });
});
