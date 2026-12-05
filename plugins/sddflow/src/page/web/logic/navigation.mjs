/**
 * What a navigation needs. `loaded` is the slug whose snapshot the page last asked for (null for no initiative), or
 * undefined before the first load. A bare `#/<slug>` redirects to the stored view and loads nothing yet: the redirect's own
 * hashchange does the load. A slug the page has not loaded reloads the snapshot, and so does an epic it has not loaded
 * (`loadedEpic`, the epic whose snapshot the page last asked for); a view change inside them only redraws.
 */
export function navigationPlan(loaded, next, loadedEpic) {
  if (next.slug !== null && next.view === undefined) return "redirect";
  if (loaded !== next.slug) return "reload";
  return next.epic !== undefined && next.epic !== loadedEpic ? "reload" : "redraw";
}

/** The view to remember for the initiative when the page shows `route`: one of the tabs, never an epic's page or a Criterion's. */
export function viewToStore(route, tabs) {
  return route.slug !== null && route.epic === undefined && route.view !== undefined && tabs.includes(route.view) ? route.view : null;
}
