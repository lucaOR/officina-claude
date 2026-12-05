/**
 * Check a clustering reply against the Criteria that exist: every Criterion sits in exactly one area, and a
 * code the reply invents or leaves out fails the whole reply. `label` turns an id into the user-facing code.
 * Area ids are not decided here; they run A1, A2, ... in reply order, and the caller may keep earlier ids by name.
 */
export function validateClusters(reply, criteria, label = (id) => id) {
  const known = new Set(criteria);
  const where = new Map();
  const names = new Set();
  for (const a of reply.areas) {
    const name = a.name.trim();
    if (!name || /[\r\n]/.test(name)) return { ok: false, error: "an area needs a one-line name" };
    if (names.has(name)) return { ok: false, error: `two areas are named ${name}` };
    names.add(name);
    if (a.criteria.length === 0) return { ok: false, error: `area ${name} has no Criterion` };
    for (const c of a.criteria) {
      if (!known.has(c)) return { ok: false, error: `unknown Criterion ${label(c)} in area ${name}` };
      const prev = where.get(c);
      if (prev !== undefined) return { ok: false, error: `Criterion ${label(c)} is in two areas: ${prev} and ${name}` };
      where.set(c, name);
    }
  }
  const missing = criteria.filter((c) => !where.has(c));
  if (missing.length > 0) return { ok: false, error: `Criteria missing from every area: ${missing.map(label).join(", ")}` };
  return { ok: true, areas: reply.areas.map((a, i) => ({ id: `A${i + 1}`, name: a.name.trim(), criteria: [...a.criteria] })) };
}
