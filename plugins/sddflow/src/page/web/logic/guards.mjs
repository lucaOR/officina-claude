/** Where the page is: the initiative and the epic its route names. */

/**
 * What to do with the answer of a snapshot request made for `asked`, now that the page is at `now`.
 * `drop` when the page has left the initiative (the answer is for a route no one is looking at), `initiative` when it has only left the epic
 * (the initiative's snapshot still stands, the epic's does not), `both` when nothing moved.
 */
export function snapshotFate(now, asked) {
  if (now.slug !== asked.slug) return "drop";
  return now.epic === asked.epic ? "both" : "initiative";
}

/** The status line after a page poll answered. The line a failed poll wrote is cleared by the next good poll, and a line anything else wrote is left alone. */
export function statusAfterPagePoll(current, failure) {
  return failure !== null && current === failure ? "" : current;
}

/** Whether a typed input is emptied once its control's post went through: text is, a box, a radio or a date (a choice, not a draft) is not. */
export const clearsAfterPost = (type) => type !== "checkbox" && type !== "radio" && type !== "date";

/** Whether a redraw of the view must wait: the owner has focus in an input of the view that holds text, which a redraw would drop. */
export function holdsTyping(active, inView) {
  return active !== null && inView && active.tagName === "INPUT" && active.value !== "";
}
