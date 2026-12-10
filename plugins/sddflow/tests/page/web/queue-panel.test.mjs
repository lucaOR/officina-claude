import { describe, expect, it } from "../../helpers/expect.mjs";
import { renderQueue, WATCH_PROMPT } from "../../../src/page/web/queue-panel.mjs";
import { HOSTILE, jobOf, jobsEveryStatus, xssJobs } from "./fixtures.mjs";

const all = jobsEveryStatus();
const only = (status) => all.filter((j) => j.status === status);

describe("renderQueue", () => {
  it("says it waits for a Claude session only when nothing watches and a job is queued", () => {
    expect(renderQueue(only("queued"), false).html).toContain("Waiting for a Claude session");
    expect(renderQueue(only("queued"), true).html).not.toContain("Waiting for a Claude session");
    expect(renderQueue(only("running"), false).html).not.toContain("Waiting for a Claude session");
    expect(renderQueue([], false).html).not.toContain("Waiting for a Claude session");
  });

  it("gives a paste-ready prompt while waiting", () => {
    expect(renderQueue(only("queued"), false).html).toContain(WATCH_PROMPT);
    expect(renderQueue(only("queued"), true).html).not.toContain(WATCH_PROMPT);
  });

  it("offers Retry only on a failed or expired job", () => {
    for (const j of all) {
      const out = renderQueue([j], true).html;
      const retry = j.status === "failed" || j.status === "expired";
      expect(out.includes("data-retry"), j.status).toBe(retry);
      if (retry) expect(out).toContain(`data-retry="job-${j.status}"`);
    }
  });

  it("hides Retry on a job a newer copy of the same request already answers, and marks it retried", () => {
    const failed = jobOf({ id: "a", action: "runChecks", epic: "E1", status: "failed", note: "stopped" });
    const copy = jobOf({ id: "b", action: "runChecks", epic: "E1", status: "queued" });
    const out = renderQueue([failed, copy], true).html;
    expect(out).not.toContain('data-retry="a"');
    expect(out).toContain("retried");
    expect(out).toContain("stopped");
    // A different request, or an older copy, does not hide it.
    expect(renderQueue([failed, jobOf({ id: "c", action: "runChecks", epic: "E2" })], true).html).toContain('data-retry="a"');
    expect(renderQueue([copy, failed], true).html).toContain('data-retry="a"');
    expect(renderQueue([failed, jobOf({ id: "d", action: "runChecks", epic: "E1", input: { x: 1 } })], true).html).toContain('data-retry="a"');
  });

  it("shows the note of a failed or expired job and the action, target and status of each", () => {
    const out = renderQueue(all, true).html;
    expect(out).toContain("the agent stopped");
    expect(out).toContain("no session claimed it");
    for (const j of all) expect(out).toContain(`>${j.status}<`);
    expect(out).toContain("demo · C1");
    expect(out).toContain("runChecks");
  });

  it("lists the newest job first", () => {
    const out = renderQueue(all, true).html;
    expect(out.indexOf("job-failed")).toBeLessThan(out.indexOf("data-status=\"queued\""));
  });

  it("says nothing is queued for an empty list", () => {
    expect(renderQueue([], true).html).toContain("Nothing queued.");
  });

  it("escapes hostile text and uses no style attribute", () => {
    const out = renderQueue(xssJobs(), false).html;
    expect(out).not.toContain(HOSTILE);
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<img");
    expect(out).not.toContain(" style=");
  });
});
