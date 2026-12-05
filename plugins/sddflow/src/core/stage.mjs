/** Where an initiative stands, for the sidebar list: draft until confirmed, changed when the Brief moved on after that, delivering once ready, every initiative Criterion is green and there is at least one epic, every epic green. */
export function initiativeStage(s) {
  const r = s.view.readiness;
  if (!r.confirmed) return "draft";
  if (r.changed) return "changed";
  return s.view.gates.criteriaGreen && s.epics.length > 0 && s.epics.every((e) => e.criteriaGreen) ? "delivering" : "ready";
}
