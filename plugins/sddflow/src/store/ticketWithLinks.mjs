import { assignCodes } from "../core/codes.mjs";
import { nextId } from "../core/ids.mjs";
import { linkTicketToCriterion } from "../core/links.mjs";
import { criteriaOf, initiativeConfirmed, unknownCriteria } from "../core/model.mjs";
import { scopeOf, withScopeLock } from "./scope.mjs";
import { loadModel, mutateModel } from "./model.mjs";
import { loadSnapshot } from "./snapshot.mjs";
import { addTicket, loadTickets, } from "./tickets.mjs";

/**
 * Add a ticket and link it to the Criteria it serves (stored ids), refused while the initiative is not confirmed.
 * The links go in first, under the id addTicket will assign. If the ticket is then refused
 * (an invalid field, say), the links and checks are put back, so no ticket is left without its links.
 */
export function addTicketWithLinks(initDir, t, criteria) {
  const ids = [...new Set(criteria)];
  return withScopeLock(initDir, async () => {
    const before = await loadModel(initDir);
    // An epic's own model never holds the initiative confirmation, so ask the initiative.
    if (!initiativeConfirmed(await loadModel(scopeOf(initDir).initDir))) throw new Error("the initiative is not confirmed: confirm it before creating tickets");
    if (ids.length === 0) return addTicket(initDir, t);
    const s = await loadSnapshot(initDir);
    const unknown = unknownCriteria(s, ids);
    if (unknown.length > 0) throw new Error(`unknown Criterion ${unknown.map((c) => before.codes[c] ?? c).join(", ")}`);
    const id = nextId("T", (await loadTickets(initDir)).map((x) => x.id));
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteriaOf(s), m.codes);
      for (const c of ids) linkTicketToCriterion(m, id, c);
    });
    try {
      const got = await addTicket(initDir, t);
      if (got !== id) throw new Error(`ticket id mismatch: expected ${id}, got ${got}`);
      return id;
    } catch (e) {
      await mutateModel(initDir, (m) => {
        m.links = before.links;
        m.checks = before.checks;
      });
      throw e;
    }
  });
}
