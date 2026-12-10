/** `view` is absent for `#/<slug>` alone: the page then opens the view stored for that initiative. `slug` is null for `#/` and for a hash that names nothing. */

const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const EPIC = /^E\d+$/;
const CODE = /^(E\d+\.)?C\d+$/;
const BARE_CODE = /^C\d+$/;
const TICKET = /^T\d+$/;
const PLAIN_VIEWS = new Set(["dashboard", "initiative", "criteria", "epics", "graph", "delivery", "lanes"]);

/** Whether a server-given slug or epic id is one the router would open. */
export const isSlug = (slug) => SLUG.test(slug);
export const isEpicId = (epic) => EPIC.test(epic);

const NOT_FOUND = { slug: null, view: "notfound" };

/**
 * Reads a location hash: `#/<slug>/<view>`, with `criteria/C2`, `epics/E1`, `epics/E1/tickets/T4`, `epics/E1/criteria/C3` and
 * `epics/E1/requirements/C3` and `epics/E1/lanes` below it. An unknown shape or a malformed id gives `notfound`, never a guess.
 */
export function parseRoute(hash) {
  const path = hash.startsWith("#") ? hash.slice(1) : hash;
  if (path === "" || path === "/") return { slug: null };
  if (!path.startsWith("/")) return NOT_FOUND;
  const [slug = "", view, a, b, c, extra] = path.slice(1).split("/");
  if (!SLUG.test(slug)) return NOT_FOUND;
  const lost = { slug, view: "notfound" };
  if (view === undefined) return { slug };
  if (extra !== undefined) return lost;
  if (view === "delivery" && a !== undefined) return b === undefined && EPIC.test(a) ? { slug, view, epic: a } : lost;
  if (PLAIN_VIEWS.has(view) && a === undefined) return { slug, view: view };
  if (view === "criteria" && a !== undefined && b === undefined) return CODE.test(a) ? { slug, view: "criterion", code: a } : lost;
  if (view !== "epics" || a === undefined || !EPIC.test(a)) return lost;
  if (b === undefined) return { slug, view: "epic", epic: a };
  if (b === "tickets") {
    if (c === undefined) return { slug, view: "tickets", epic: a };
    return TICKET.test(c) ? { slug, view: "ticket", epic: a, ticket: c } : lost;
  }
  if (b === "criteria" && c !== undefined) return BARE_CODE.test(c) ? { slug, view: "criterion", epic: a, code: c } : lost;
  if (b === "requirements") {
    if (c === undefined) return { slug, view: "requirements", epic: a };
    return BARE_CODE.test(c) ? { slug, view: "requirement", epic: a, code: c } : lost;
  }
  if (b === "lanes" && c === undefined) return { slug, view: "lanes", epic: a };
  return lost;
}

/** The hash of a route, the inverse of `parseRoute` for every route it accepts. */
export function hrefFor(r) {
  if (r.slug === null || r.view === "notfound") return "#/";
  const base = `#/${r.slug}`;
  const epic = r.epic === undefined ? "" : `/epics/${r.epic}`;
  switch (r.view) {
    case undefined: return base;
    case "criterion": return r.epic === undefined ? `${base}/criteria/${r.code}` : `${base}${epic}/criteria/${r.code}`;
    case "requirement": return `${base}${epic}/requirements/${r.code}`;
    case "requirements": return `${base}${epic}/requirements`;
    case "epic": return `${base}${epic}`;
    case "tickets": return `${base}${epic}/tickets`;
    case "lanes": return `${base}${epic}/lanes`;
    case "ticket": return `${base}${epic}/tickets/${r.ticket}`;
    case "delivery": return `${base}/delivery${r.epic === undefined ? "" : `/${r.epic}`}`;
    default: return `${base}/${r.view}`;
  }
}
