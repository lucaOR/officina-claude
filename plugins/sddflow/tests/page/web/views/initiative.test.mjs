import { describe, expect, it } from "../../../helpers/expect.mjs";
import { briefDigest } from "../../../../src/core/readiness.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderInitiative } from "../../../../src/page/web/views/initiative.mjs";
import { snapshot } from "../../../fixtures/model.mjs";
import { expectAcceptedByActions } from "./controls.mjs";
import { HOSTILE, jobOf, richSnapshot, targetsOf, viewData, xssSnapshot } from "../fixtures.mjs";

const route = { slug: "demo", view: "initiative" };
const BRIEF = { description: "Export the **data**", references: [], notes: [] };

/** An initiative nobody confirmed yet, with `open` open findings. */
const draft = (open, brief = BRIEF) => snapshot({
  title: "Demo", brief, items: [],
  findings: Array.from({ length: open }, (_, i) => ({ id: `F${i + 1}`, kind: "gap", text: `gap ${i + 1}`, refs: ["description"], status: "open", closedReason: "" })),
});

describe("renderInitiative", () => {
  it("opens with where it stands: the gate line comes first", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(0) })).html;
    expect(out.startsWith('<p class="gate-line next">')).toBe(true);
    expect(out).toContain("Next: ");
  });

  it("an unconfirmed initiative offers Confirm as a sign-off with the digest and open count, behind a confirm question", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(0) })).html;
    expect(out).toContain('data-signoff="confirmInitiative"');
    expect(out).toContain(`&quot;digest&quot;:&quot;${briefDigest(BRIEF)}&quot;`);
    expect(out).toContain("&quot;openFindings&quot;:0");
    expect(out).toContain("data-confirm=");
    expect(out).toContain("Confirm without a review");
  });

  it("names the open findings the confirm waives, and the button says how many", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(2) })).html;
    expect(out).toContain("Confirm with 2 open findings");
    expect(out).toContain("You are confirming with F1 and F2 open.");
  });

  it("each open finding has a reason field and a Close sign-off carrying the finding id", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(1) })).html;
    expect(out).toContain('data-signoff="closeFinding"');
    expect(out).toContain("&quot;id&quot;:&quot;F1&quot;");
    expect(out).toContain('data-field="reason"');
    expect(out).toContain("Names Description.");
  });

  it("the review is a terminal hint, never a button or a queue control", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(0) })).html;
    expect(out).toContain("Run review");
    expect(out).toContain("terminal-hint");
    expect(out).not.toContain("data-queue");
  });

  it("a ready initiative offers no Confirm", () => {
    const out = renderInitiative(viewData({ route, snapshot: richSnapshot() })).html;
    expect(out).not.toContain('data-signoff="confirmInitiative"');
    expect(out).toContain("Confirmed by you");
  });

  it("renders the Brief read only, as markdown, with no edit control", () => {
    const out = renderInitiative(viewData({ route, snapshot: draft(0) })).html;
    expect(out).toContain("<strong>data</strong>");
    expect(out).not.toContain("<textarea");
    expect(out).not.toContain("<form");
  });

  it("a Brief reference is a link only for http, https and mailto, and a javascript: target gets no href", () => {
    const brief = { description: "", notes: [], references: [
      { label: "Spec", target: "https://example.com/spec" }, { label: "Mail", target: "mailto:a@b.c" },
      { label: "Evil", target: "javascript:alert(1)" }, { label: "File", target: "docs/spec.md" },
    ] };
    const out = renderInitiative(viewData({ route, snapshot: draft(0, brief) })).html;
    expect(out).toContain('href="https://example.com/spec"');
    expect(out).toContain('href="mailto:a@b.c"');
    expect(out).not.toContain("javascript:alert(1)\"");
    expect(out).not.toMatch(/href="javascript/i);
    expect(out).toContain("<strong>Evil</strong>");
    expect(out).toContain("<strong>File</strong>");
  });

  it("links the Downstream row to the Criteria board, and every in-page link parses", () => {
    const out = renderInitiative(viewData({ route })).html;
    expect(out).toContain('href="#/demo/criteria"');
    for (const t of targetsOf(out).filter((x) => x.startsWith("#"))) expect(parseRoute(t).view, t).not.toBe("notfound");
  });

  it("uses no style attribute and escapes hostile text", () => {
    const out = renderInitiative(viewData({ route, snapshot: xssSnapshot() })).html;
    expect(out).not.toMatch(/\sstyle=/);
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toContain(HOSTILE);
  });

  it("the Confirm and Close requests it builds pass the actions' own input checks", () => {
    const seen = expectAcceptedByActions(renderInitiative(viewData({ route, snapshot: draft(2) })).html, "demo");
    expect(seen).toEqual(expect.arrayContaining(["confirmInitiative", "closeFinding"]));
    expect(seen.filter((a) => a === "closeFinding")).toHaveLength(2);
  });
});

describe("renderInitiative delete button", () => {
  it("offers Delete initiative right after the title, asking with the counts", () => {
    const d = viewData({ route, snapshot: richSnapshot(), jobs: [jobOf({ id: "j1", action: "runClustering", status: "queued" }), jobOf({ id: "j2", action: "runChecks", epic: "E1", status: "running" })] });
    const out = renderInitiative(d).html;
    expect(out).toMatch(/<h2>[^<]*<\/h2>\s*<p class="head-acts">/);
    expect(out).toContain('data-signoff="deleteInitiative"');
    expect(out).toContain('data-confirm="Delete initiative Demo initiative? Its 2 epics and 2 tickets move to the archive. 1 queued job is removed and 1 running agent is stopped (it may finish its current step)."');
    expect(out).toContain('class="danger sm"');
  });
  it("posts an action the server accepts", () => {
    expect(expectAcceptedByActions(renderInitiative(viewData({ route, snapshot: richSnapshot() })).html, "demo")).toContain("deleteInitiative");
  });
});
