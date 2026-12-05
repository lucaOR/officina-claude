const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * For each item id, the tickets whose title or description contains that id as a whole token
 * (so AC-1 does not match AC-12). Ids with no citing ticket are absent from the map.
 */
export function ticketsCiting(items, tickets) {
  const out = new Map();
  for (const i of items) {
    const re = new RegExp(`(?<![A-Za-z0-9_-])${esc(i.id)}(?![A-Za-z0-9_-])`);
    const hit = tickets.filter((t) => re.test(t.title) || re.test(t.description));
    if (hit.length > 0) out.set(i.id, hit);
  }
  return out;
}

/**
 * Record that a ticket serves a Criterion, in the model only: the one place the rule lives, so the user's linkTicket
 * action and the tickets agent's add_ticket cannot drift apart. It adds the link once and never a check. It lives in
 * core because it only changes a Model; the callers do the locking and the checking that the ids exist.
 */
export function linkTicketToCriterion(m, ticket, criterion) {
  if (!m.links.some((l) => l.ticket === ticket && l.criterion === criterion)) m.links.push({ ticket, criterion });
}
