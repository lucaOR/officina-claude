import { describe, expect, it } from "../../../helpers/expect.mjs";
import { parseRoute } from "../../../../src/page/web/router.mjs";
import { renderRequirementsGraph } from "../../../../src/page/web/views/graph-requirements.mjs";
import { HOSTILE, requirementData, targetsOf, xssEpicSnapshot } from "../fixtures.mjs";

const reqs = (markup) => [...markup.matchAll(/data-req="([^"]*)"/g)].map((m) => m[1] ?? "");

describe("renderRequirementsGraph", () => {
  it("draws the Criterion at the centre and each requirement as a leaf, labelled from its stored id", () => {
    const out = renderRequirementsGraph(requirementData("C1")).html;
    expect(reqs(out)).toEqual(["E1.R1"]);
    expect(out).toContain('aria-label="Requirements of E1.C1"');
    expect(out).toContain('aria-label="E1.R1 implements"');
    expect(out).toContain('stroke="var(--ok)"');
    expect(out).toContain("(implements) Rows are read");
    expect(out).not.toContain("Q1");
  });

  it("a Criterion with no requirement is a hole, dashed amber", () => {
    const out = renderRequirementsGraph(requirementData("C2")).html;
    expect(out).toContain("No requirement yet: this Criterion is a hole");
    expect(reqs(out)).toEqual([]);
    expect(out).toContain('stroke="var(--warn)"');
  });

  it("colours a contradicting requirement red", () => {
    const d = requirementData("C1");
    d.snapshot.model.reqs.push({ id: "Q2", criterion: "P1", relation: "contradicts", text: "Rows are skipped" });
    const out = renderRequirementsGraph(d).html;
    expect(reqs(out)).toHaveLength(2);
    expect(out).toContain('stroke="var(--danger)"');
  });

  it("the search dims the leaves that do not match", () => {
    const d = requirementData("C1", { search: "zzz" });
    expect(renderRequirementsGraph(d).html).toContain('data-req="E1.R1" opacity="0.2"');
  });

  it("links to the Criterion page and back to the requirements, and says when the Criterion is gone", () => {
    const out = renderRequirementsGraph(requirementData("C1")).html;
    expect(targetsOf(out)).toContain("#/demo/epics/E1/requirements");
    for (const t of targetsOf(out)) expect(parseRoute(t).view, t).not.toBe("notfound");
    const gone = renderRequirementsGraph(requirementData("C9")).html;
    expect(gone).toContain("No Criterion C9 in this epic.");
    expect(gone).toContain("Back to the requirements");
  });

  it("escapes a requirement text holding markup", () => {
    const d = requirementData("C1", { snapshot: xssEpicSnapshot() });
    d.snapshot.model.reqs = [{ id: "Q1", criterion: "P1", relation: "implements", text: HOSTILE }];
    const out = renderRequirementsGraph(d).html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain(" style=");
  });
});
