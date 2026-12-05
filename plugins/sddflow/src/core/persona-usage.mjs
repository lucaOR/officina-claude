/**
 * How often each persona was opened and how often its answer was marked used. The server appends the memlog
 * `event` entries `persona-opened <id>` and `persona-used <id>`. An entry another entry supersedes does not count
 * (taking a "used" mark back supersedes it).
 */
export function personaUsage(memlog) {
  const gone = new Set(memlog.map((e) => e.supersedes).filter((x) => x !== null));
  const by = new Map();
  for (const e of memlog) {
    if (e.type !== "event" || gone.has(e.id)) continue;
    const m = /^(persona-opened|persona-used) (\S+)$/.exec(e.text);
    if (!m) continue;
    const row = by.get(m[2]) ?? { id: m[2], opened: 0, used: 0 };
    if (m[1] === "persona-opened") row.opened++;
    else row.used++;
    by.set(row.id, row);
  }
  return [...by.values()].sort((a, b) => a.id.localeCompare(b.id));
}
