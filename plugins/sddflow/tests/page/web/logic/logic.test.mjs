import { afterEach, describe, expect, it } from "../../../helpers/expect.mjs";
import { ago } from "../../../../src/page/web/logic/ago.mjs";
import { confirmPrompt, confirmQuestion } from "../../../../src/page/web/logic/confirm.mjs";
import { dismiss, dismissedKey, isDismissed, loadDismissed } from "../../../../src/page/web/logic/dismissed.mjs";
import { createInflight } from "../../../../src/page/web/logic/inflight.mjs";
import { BUSY_POLL_MS, IDLE_POLL_MS, jobsPollInterval } from "../../../../src/page/web/logic/poll.mjs";
import { readLocal, viewKey, writeLocal } from "../../../../src/page/web/logic/storage.mjs";

function fakeStorage() {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 };
}

// Replaces a global and remembers its old descriptor, so unstubAllGlobals can put it back.
const saved = new Map();
function stubGlobal(name, value) {
  if (!saved.has(name)) saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}
function unstubAllGlobals() {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
  saved.clear();
}

afterEach(() => unstubAllGlobals());

describe("storage", () => {
  it("reads and writes through localStorage", () => {
    stubGlobal("localStorage", fakeStorage());
    writeLocal("a", "1");
    expect(readLocal("a")).toBe("1");
    expect(readLocal("b")).toBeNull();
    expect(viewKey("demo")).toBe("sddflow:view:demo");
  });

  it("forgets quietly when storage throws or is missing", () => {
    stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } });
    expect(readLocal("a")).toBeNull();
    expect(() => writeLocal("a", "1")).not.toThrow();
    unstubAllGlobals();
    expect(readLocal("a")).toBeNull();
  });
});

describe("ago", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  it("reads seconds, minutes, hours and days", () => {
    expect(ago("2026-12-04T11:59:40Z", now)).toBe("just now");
    expect(ago("2026-12-04T11:55:00Z", now)).toBe("5m ago");
    expect(ago("2026-12-04T09:00:00Z", now)).toBe("3h ago");
    expect(ago("2026-12-01T12:00:00Z", now)).toBe("3d ago");
  });
  it("is empty for a missing or unreadable time and never negative", () => {
    expect(ago(null, now)).toBe("");
    expect(ago("soon", now)).toBe("");
    expect(ago("2026-12-05T12:00:00Z", now)).toBe("just now");
  });
});

describe("poll interval (decision P5)", () => {
  it("polls every 3 s while a job is queued, claimed or running, else every 20 s", () => {
    for (const status of ["queued", "claimed", "running"]) expect(jobsPollInterval([{ status }])).toBe(BUSY_POLL_MS);
    expect(jobsPollInterval([{ status: "done" }, { status: "failed" }, { status: "expired" }])).toBe(IDLE_POLL_MS);
    expect(jobsPollInterval([])).toBe(20_000);
    expect(BUSY_POLL_MS).toBe(3000);
  });
});

describe("dismissed store", () => {
  it("keeps a dismissal under sddflow:dismissed:<jobId>", () => {
    const store = fakeStorage();
    stubGlobal("localStorage", store);
    expect(dismissedKey("j1")).toBe("sddflow:dismissed:j1");
    expect(isDismissed("j1")).toBe(false);
    dismiss("j1");
    expect(store.getItem("sddflow:dismissed:j1")).toBe("1");
    expect(isDismissed("j1")).toBe(true);
    expect([...loadDismissed(["j1", "j2"])]).toEqual(["j1"]);
  });
});

describe("inflight", () => {
  it("refuses a second begin of the same key until it ends", () => {
    const f = createInflight();
    expect(f.begin("retry j1")).toBe(true);
    expect(f.begin("retry j1")).toBe(false);
    expect(f.begin("retry j2")).toBe(true);
    expect(f.has("retry j1")).toBe(true);
    f.end("retry j1");
    expect(f.begin("retry j1")).toBe(true);
  });
});

describe("inline confirm", () => {
  it("asks only while data-confirm is set and the control is not yet confirmed", () => {
    expect(confirmQuestion({ confirm: "Confirm the initiative?" })).toBe("Confirm the initiative?");
    expect(confirmQuestion({})).toBeNull();
    expect(confirmQuestion({ confirm: "" })).toBeNull();
    expect(confirmQuestion({ confirm: "x", confirmed: "1" })).toBeNull();
  });

  it("builds a Yes button that carries the request and is marked confirmed, with no window.confirm", () => {
    const out = confirmPrompt({ confirm: "Sure?", signoff: "confirmInitiative", args: '{"a":"\\"x"}', epic: "E1" }, "Confirm initiative").html;
    expect(out).toContain("Sure?");
    expect(out).toContain("Yes, confirm initiative");
    expect(out).toContain('data-confirmed="1"');
    expect(out).toContain('data-signoff="confirmInitiative"');
    expect(out).toContain('data-epic="E1"');
    expect(out).toContain("data-cancel-confirm");
    expect(out).not.toContain("data-confirm=");
    expect(out).not.toContain("<script");
  });

  it("escapes what it quotes", () => {
    const out = confirmPrompt({ confirm: '"><script>', signoff: '"><b>' }, "<i>").html;
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<b>");
    expect(out).not.toContain("<i>");
  });
});
