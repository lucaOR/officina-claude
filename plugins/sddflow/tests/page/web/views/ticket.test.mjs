import { describe, expect, it } from "../../../helpers/expect.mjs";
import { criterion, epicSnapshot, ticket } from "../../../fixtures/model.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderTicket } from "../../../../src/page/web/views/ticket.mjs";
import { builtRequests, expectAcceptedByActions } from "./controls.mjs";
import { confirmableTicketSnapshot, epicViewData, jobOf, richEpicSnapshot, targetsOf, viewData, xssEpicSnapshot } from "../fixtures.mjs";

const data = (id, over = {}) => viewData({ route: { slug: "demo", view: "ticket", epic: "E1", ticket: id }, snapshot: richEpicSnapshot(), ...over });
const recheck = { ticket: "T2", label: "E1.T2", add: [{ criterion: "P2", code: "E1.C2" }], remove: [{ criterion: "P1", code: "E1.C1" }] };
const done = (id, result, ticketId = "T2") => jobOf({ id, action: "recheckTicket", epic: "E1", status: "done", input: { ticket: ticketId }, result });

describe("renderTicket", () => {
  it("opens with the ticket's name and status, then its title, badges and Criteria served", () => {
    const out = renderTicket(data("T2")).html;
    expect(out.startsWith('<p class="gate-line">E1.T2 · in-progress')).toBe(true);
    expect(out).toContain("E1.T2 Write the importer");
    expect(out).toContain('href="#/demo/epics/E1/criteria/C1"');
    expect(out).toContain("Back to the Ticket board");
  });

  it("renders the description and Verify as Markdown", () => {
    const out = renderTicket(data("T2")).html;
    expect(out).toContain("<strong>rows</strong>");
    expect(out).toContain("<li>one</li>");
    expect(out).toContain("<code>make test</code>");
    expect(out).toContain("Verify:");
  });

  it("shows the findings that name the ticket", () => {
    expect(renderTicket(data("T2")).html).toContain("T2 has no test");
    expect(renderTicket(data("T3")).html).not.toContain("T2 has no test");
  });

  it("Confirm is a sign-off with the stored id while it can be confirmed", () => {
    const s = confirmableTicketSnapshot();
    const out = renderTicket(viewData({ route: { slug: "demo", view: "ticket", epic: "E1", ticket: "T1" }, snapshot: s })).html;
    const all = builtRequests(out, "demo", "E1");
    expect(all.map((b) => b.action)).toContain("confirmTicket");
    const confirm = all.find((b) => b.action === "confirmTicket");
    expect(confirm?.request.body).toEqual({ id: "T1" });
    expectAcceptedByActions(out, "demo", "E1");
  });

  it("Confirm carries no sign-off while something blocks it, and says why", () => {
    const out = renderTicket(data("T1")).html;
    expect(out).not.toContain("confirmTicket");
    expect(out).toContain("class=\"reason\"");
  });

  it("queues linkCriteria only for a draft ticket with no link, and the link check for any ticket, each for this ticket", () => {
    const t1 = renderTicket(data("T1")).html;
    expect(t1).toContain('data-queue="linkCriteria"');
    expect(t1).toContain('data-queue="recheckTicket"');
    expect(t1).toContain("&quot;ticket&quot;:&quot;T1&quot;");
    const t2 = renderTicket(data("T2")).html;
    expect(t2).not.toContain("linkCriteria");
    expect(t2).toContain('data-queue="recheckTicket"');
    const queued = renderTicket(data("T2", { jobs: [jobOf({ id: "r", action: "recheckTicket", epic: "E1", input: { ticket: "T2" } })] })).html;
    expect(queued).toContain(">queued<");
    expect(renderTicket(data("T3", { jobs: [jobOf({ id: "r", action: "recheckTicket", epic: "E1", input: { ticket: "T2" } })] })).html).not.toContain(">queued<");
  });

  it("the newest done link check shows its proposals: Link and Unlink are sign-offs for this ticket, and Close dismisses", () => {
    const out = renderTicket(data("T2", { jobs: [done("c1", recheck)] })).html;
    expect(out).toContain("Link check for E1.T2");
    expect(out).toContain('aria-label="Link E1.C2"');
    expect(out).toContain('aria-label="Unlink E1.C1"');
    const all = builtRequests(out, "demo", "E1");
    expect(all.find((b) => b.action === "linkTicket")?.request.body).toEqual({ ticket: "T2", criterion: "P2" });
    expect(all.find((b) => b.action === "unlinkTicket")?.request.body).toEqual({ ticket: "T2", criterion: "P1" });
    expect(out).toContain('data-dismiss="c1"');
    expect(expectAcceptedByActions(out, "demo", "E1")).toEqual(expect.arrayContaining(["linkTicket", "unlinkTicket"]));
    const hidden = renderTicket(data("T2", { jobs: [done("c1", recheck)], dismissed: new Set(["c1"]) })).html;
    expect(hidden).not.toContain("Link check for");
  });

  it("drops a proposal the snapshot already shows, and says when none is left or none was made", () => {
    const stale = { ...recheck, add: [{ criterion: "P1", code: "E1.C1" }], remove: [{ criterion: "P2", code: "E1.C2" }] };
    expect(renderTicket(data("T2", { jobs: [done("c1", stale)] })).html).toContain("Nothing left to review.");
    expect(renderTicket(data("T2", { jobs: [done("c1", { ...recheck, add: [], remove: [] })] })).html).toContain("No link changes proposed.");
  });

  it("shows nothing for another ticket's check, a failed one or a malformed result", () => {
    for (const jobs of [[done("c1", { ...recheck, ticket: "T3" }, "T3")], [{ ...done("c1", recheck), status: "failed" }], [done("c1", "nope")], [done("c1", { ticket: "T2", label: "x", add: 4, remove: [] })]]) {
      expect(renderTicket(data("T2", { jobs })).html).not.toContain("Link check for");
    }
  });

  it("an unknown ticket says so, with a way back", () => {
    const out = renderTicket(data("T9")).html;
    expect(out).toContain("No ticket T9 in this epic.");
    expect(out).toContain('href="#/demo/epics/E1/tickets"');
  });

  it("escapes hostile text, with no style attribute, and every link parses to a route", () => {
    const out = renderTicket(epicViewData("ticket", { snapshot: xssEpicSnapshot(), route: { slug: "demo", view: "ticket", epic: "E1", ticket: "T1" } })).html;
    expect(out).not.toContain("<script");
    expect(out).not.toMatch(/\sstyle=/);
    for (const t of targetsOf(renderTicket(data("T2", { jobs: [done("c1", recheck)] })).html)) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("a description that holds markup renders none of it", () => {
    const s = epicSnapshot({ tickets: [ticket("T1", { description: "<img src=x onerror=1> [x](javascript:alert(1))" })] });
    const out = renderTicket(viewData({ route: { slug: "demo", view: "ticket", epic: "E1", ticket: "T1" }, snapshot: s })).html;
    expect(out).not.toContain("<img");
    expect(out).not.toContain("javascript:");
  });
});

describe("renderTicket delete button", () => {
  it("offers Delete ticket beside the other controls, asking with the ticket's name and its work", () => {
    const out = renderTicket(data("T2", { jobs: [jobOf({ id: "j1", action: "linkCriteria", epic: "E1", status: "queued", input: { ticket: "T2" } })] })).html;
    expect(out).toContain('data-signoff="deleteTicket"');
    expect(out).toContain('data-confirm="Delete ticket E1.T2? A copy goes to the archive and every link to it is removed. 1 queued job is removed."');
    expect(out).toContain('data-args="{&quot;ticket&quot;:&quot;T2&quot;}"');
    expect(out.indexOf('data-signoff="deleteTicket"')).toBeLessThan(out.indexOf("ticket-description"));
  });
  it("renders no Delete ticket for an imported point", () => {
    const s = epicSnapshot({ items: [criterion("T5", "An imported point")], tickets: [ticket("T5")], statuses: { T5: "draft" } });
    const out = renderTicket(data("T5", { snapshot: s })).html;
    expect(out).toContain("T5");
    expect(out).not.toContain("deleteTicket");
  });
});
