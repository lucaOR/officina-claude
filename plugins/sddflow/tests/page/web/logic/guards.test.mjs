import { describe, expect, it } from "../../../helpers/expect.mjs";
import { clearsAfterPost, holdsTyping, snapshotFate, statusAfterPagePoll } from "../../../../src/page/web/logic/guards.mjs";

describe("snapshotFate", () => {
  it("drops the answer for an initiative the page has left", () => {
    expect(snapshotFate({ slug: "b" }, { slug: "a" })).toBe("drop");
    expect(snapshotFate({ slug: null }, { slug: "a" })).toBe("drop");
  });

  it("keeps both snapshots when nothing moved, with or without an epic", () => {
    expect(snapshotFate({ slug: "a", epic: "E1" }, { slug: "a", epic: "E1" })).toBe("both");
    expect(snapshotFate({ slug: "a" }, { slug: "a" })).toBe("both");
  });

  it("keeps only the initiative's snapshot when the epic changed or was left", () => {
    expect(snapshotFate({ slug: "a", epic: "E2" }, { slug: "a", epic: "E1" })).toBe("initiative");
    expect(snapshotFate({ slug: "a" }, { slug: "a", epic: "E1" })).toBe("initiative");
    expect(snapshotFate({ slug: "a", epic: "E1" }, { slug: "a" })).toBe("initiative");
  });
});

describe("statusAfterPagePoll", () => {
  it("clears the line the failed poll wrote once a poll succeeds", () => {
    expect(statusAfterPagePoll("the page server did not answer", "the page server did not answer")).toBe("");
  });

  it("leaves a line something else wrote", () => {
    expect(statusAfterPagePoll("Criterion C1 is gone", "the page server did not answer")).toBe("Criterion C1 is gone");
  });

  it("changes nothing when no poll had failed", () => {
    expect(statusAfterPagePoll("some line", null)).toBe("some line");
    expect(statusAfterPagePoll("", null)).toBe("");
  });
});

describe("holdsTyping", () => {
  it("waits only for a focused input of the view that holds text", () => {
    expect(holdsTyping({ tagName: "INPUT", value: "because" }, true)).toBe(true);
    expect(holdsTyping({ tagName: "INPUT", value: "" }, true)).toBe(false);
    expect(holdsTyping({ tagName: "INPUT", value: "x" }, false)).toBe(false);
    expect(holdsTyping({ tagName: "BUTTON", value: "x" }, true)).toBe(false);
    expect(holdsTyping(null, true)).toBe(false);
  });
});

describe("clearsAfterPost", () => {
  it("empties text and number fields, and leaves a box, a radio and a date as the owner set them", () => {
    for (const t of ["text", "search", "number", ""]) expect(clearsAfterPost(t), t).toBe(true);
    for (const t of ["checkbox", "radio", "date"]) expect(clearsAfterPost(t), t).toBe(false);
  });
});
