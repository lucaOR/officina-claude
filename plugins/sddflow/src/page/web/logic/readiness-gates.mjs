/** The label of each level, as the toolbar pill and the Readiness block say it. */
export const LEVEL_LABEL = { initiative: "Initiative", criteria: "Criteria", epics: "Epics", tickets: "Tickets" };

/** The status of the three readiness gates, from the rules in the reskin spec (decision 7). At most one is `now`, and none when ready. */
export function gateStatuses(r) {
  const review = r.reviewed === "current" ? "done" : r.ready ? "kept" : "now";
  const findings =
    r.reviewed === "never" ? "later"
    : r.openFindings > 0 ? (r.ready ? "kept" : review === "now" ? "later" : "now")
    : r.reviewed === "current" ? "done" : "later";
  const confirm = r.ready ? "done" : review === "done" && findings === "done" ? "now" : r.changed ? "kept" : "todo";
  return { review, findings, confirm };
}

/** The line at the top of the Readiness block: what the one `now` gate asks for. */
export function nextStep(r, all) {
  if (r.ready) {
    const later = all.find((l) => l.name !== "initiative" && !l.done);
    return later ? { lead: "Ready · next: ", bold: `${LEVEL_LABEL[later.name]} · ${later.reason}` } : { lead: "Ready · ", bold: "all done" };
  }
  const lead = r.changed ? "Changed since ready · next: " : "Next: ";
  const g = gateStatuses(r);
  if (g.review === "now") return { lead, bold: "run the review" };
  if (g.findings === "now") return { lead, bold: `close or fix ${r.openFindings} ${r.openFindings === 1 ? "finding" : "findings"}` };
  return { lead, bold: r.changed ? "confirm again" : "confirm" };
}
