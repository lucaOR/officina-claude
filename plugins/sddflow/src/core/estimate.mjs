/** The latest accepted revision's hours (later `at` wins, a later row breaks ties), or null. */
export function currentEstimate(revs, ticket) {
  let best = null;
  for (const r of revs) {
    if (r.ticket !== ticket || !r.accepted) continue;
    if (best === null || r.at >= best.at) best = r;
  }
  return best === null ? null : best.hours;
}

export function loggedHours(work, ticket) {
  return work.filter((w) => w.ticket === ticket).reduce((sum, w) => sum + w.hours, 0);
}

/** Hours across the ticket's closed spans, or null when it has none. */
export function elapsedHours(spans, ticket) {
  let ms = 0;
  let any = false;
  for (const s of spans) {
    if (s.ticket !== ticket || s.ended === "") continue;
    const d = Date.parse(s.ended) - Date.parse(s.started);
    if (!Number.isFinite(d)) continue;
    ms += d;
    any = true;
  }
  return any ? ms / 3_600_000 : null;
}

export const overrun = (est, logged) => est !== null && logged > est;

/**
 * Logged over estimated hours across finished (status "done") tickets that have an accepted
 * estimate and logged hours above zero, grouped by ticket type.
 */
export function calibration(
  tickets,
  revs,
  work,
  statuses,
) {
  const type = {};
  const add = (m, k, est, logged) => {
    const c = (m[k] ??= { est: 0, logged: 0 });
    c.est += est;
    c.logged += logged;
  };
  for (const t of tickets) {
    if (statuses[t.id] !== "done") continue;
    const est = currentEstimate(revs, t.id);
    const logged = loggedHours(work, t.id);
    if (est === null || est <= 0 || logged <= 0) continue;
    add(type, t.type, est, logged);
  }
  const ratio = (m) =>
    Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.logged / v.est]));
  return { byType: ratio(type) };
}
