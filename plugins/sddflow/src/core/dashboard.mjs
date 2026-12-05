import { itemKey, qualify, ticketKey } from "./ids.mjs";
import { currentEstimate, loggedHours } from "./estimate.mjs";
import { ticketsCiting } from "./links.mjs";
import { labeller } from "./labels.mjs";
import { upStates } from "./model.mjs";

function nextAction(s, unverified) {
  const r = s.view.readiness;
  if (!r.confirmed) {
    if (r.reviewed !== "current") return { label: "Run the review", target: "initiative", action: "run-review" };
    if (r.openFindings > 0) {
      return { label: `Close ${r.openFindings} finding${r.openFindings === 1 ? "" : "s"}`, target: "initiative", action: "resolve-findings" };
    }
    return { label: "Confirm the initiative", target: "initiative", action: "confirm-initiative" };
  }
  if (r.changed) return { label: "The initiative changed: review and confirm it again", target: "initiative", action: "reconfirm-initiative" };
  if (s.items.length === 0) return { label: "Add your first Criterion", target: "criteria", action: "add-criteria" };
  if (s.view.gates.checkerRun === false) return { label: "Run the checker on the Criteria", target: "criteria", action: "run-checker" };
  // At the initiative level each epic's own next step carries its verify run, so the summed count must not fire here.
  if (unverified > 0 && s.level !== "initiative") {
    return { label: `Check ${Math.min(10, unverified)} items against code`, target: "tickets", action: "verify-batch" };
  }
  const unrefined = s.items.find((i) => (s.view.refinedBy[i.id]?.length ?? 0) === 0);
  if (s.level === "initiative" && unrefined) {
    return { label: `${s.view.codeOf[unrefined.id] ?? unrefined.id} has no epic: propose epic Criteria`, target: "criteria", action: "split" };
  }
  // An epic Criterion cannot be confirmed before the initiative Criteria it refines are, so these come before the epics.
  if (s.level === "initiative") {
    const up = upStates(s.model, s.items);
    const open = s.items.find((i) => up[i.id] === "unconfirmed" || up[i.id] === "stale");
    if (open) {
      const code = s.view.codeOf[open.id] ?? open.id;
      return { label: up[open.id] === "stale" ? `${code} changed: confirm it again` : `Confirm ${code}`, target: "criteria", action: "confirm-criterion" };
    }
  }
  for (const e of s.epics) {
    if (e.dashboard.next) return { label: `${e.id}: ${e.dashboard.next.label}`, target: "epics", action: e.dashboard.next.action, epic: e.id };
  }
  if (!s.view.gates.criteriaGreen) return { label: "Link tickets until every Criterion is green", target: "criteria", action: "green-criteria" };
  return null;
}

/** Pure projection of a snapshot into the dashboard. `now` is accepted for a stable signature; nothing here reads a clock. */
export function projectDashboard(s, now) {
  void now;
  const count = (st) => s.items.filter((i) => i.state === st).length;
  // An initiative's work is its epics' work: progress and time are summed over them.
  const fromEpics = s.level === "initiative";
  const progress = fromEpics
    ? s.epics.reduce((a, e) => {
        const p = e.dashboard.progress;
        return { total: a.total + p.total, confirmed: a.confirmed + p.confirmed, contradicted: a.contradicted + p.contradicted, unknowable: a.unknowable + p.unknowable, unverified: a.unverified + p.unverified };
      }, { total: 0, confirmed: 0, contradicted: 0, unknowable: 0, unverified: 0 })
    : {
        total: s.items.length,
        confirmed: count("confirmed"),
        contradicted: count("contradicted"),
        unknowable: count("unknowable"),
        unverified: count("imported-unverified"),
      };

  // Estimated against logged hours is for open tickets: done and dropped ones are left out.
  const open = s.tickets.filter((t) => s.statuses[t.id] !== "done" && s.statuses[t.id] !== "dropped");
  const estimated = open.reduce((sum, t) => sum + (currentEstimate(s.time.estimates, t.id) ?? 0), 0);
  const logged = open.reduce((sum, t) => sum + loggedHours(s.time.work, t.id), 0);
  // Overall calibration: logged over estimated hours across finished tickets, as in core/estimate.mjs calibration().
  let e = 0;
  let l = 0;
  for (const t of s.tickets) {
    if (s.statuses[t.id] !== "done") continue;
    const est = currentEstimate(s.time.estimates, t.id);
    const lg = loggedHours(s.time.work, t.id);
    if (est === null || est <= 0 || lg <= 0) continue;
    e += est;
    l += lg;
  }
  const calib = e > 0 ? l / e : null;

  const attention = [];
  const label = labeller(s);
  for (const i of s.items) if (i.state === "contradicted") attention.push({ kind: "contradicted", id: i.id, label: label(i.id), text: i.text });
  for (const t of s.tickets) if (s.statuses[t.id] === "blocked") attention.push({ kind: "blocked", id: t.id, text: t.title });
  for (const id of s.view.paused) {
    const t = s.tickets.find((x) => x.id === id);
    if (t) attention.push({ kind: "paused", id, text: t.title });
  }
  if (s.lastLooked !== null) {
    const last = s.lastLooked;
    const differs = (key) => s.digests[key] !== last[key];
    if (s.view.readiness.confirmed) {
      const changedAcs = s.items.filter((i) => differs(itemKey(i.id)));
      const seen = new Set();
      for (const [, ts] of ticketsCiting(changedAcs, s.tickets)) {
        for (const t of ts) {
          if (seen.has(t.id)) continue;
          seen.add(t.id);
          attention.push({ kind: "affected", id: t.id, text: t.title });
        }
      }
    }
    for (const i of s.items) if (differs(itemKey(i.id))) attention.push({ kind: "changed", id: i.id, label: label(i.id), text: i.text });
    for (const t of s.tickets) if (differs(ticketKey(t.id))) attention.push({ kind: "changed", id: t.id, text: t.title });
  }

  if (fromEpics) {
    for (const e of s.epics) {
      for (const a of e.dashboard.attention) {
        const own = a.label ?? e.tickets.find((x) => x.id === a.id)?.code ?? a.id;
        attention.push({ ...a, label: own.startsWith(`${e.id}.`) ? own : qualify(e.id, own) });
      }
    }
  }
  const timed = fromEpics ? s.epics.map((e) => e.dashboard.time) : [];
  const calibrations = timed.flatMap((x) => (x.calibration === null ? [] : [x.calibration]));

  return {
    initiative: { ready: s.view.readiness.ready, openFindings: s.view.readiness.openFindings },
    gates: s.view.gates,
    next: nextAction(s, progress.unverified),
    progress,
    time: fromEpics
      ? { estimated: timed.reduce((a, x) => a + x.estimated, 0), logged: timed.reduce((a, x) => a + x.logged, 0), calibration: calibrations.length > 0 ? calibrations.reduce((a, x) => a + x, 0) / calibrations.length : null }
      : { estimated, logged, calibration: calib },
    attention,
  };
}
