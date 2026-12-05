import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { describe, expect, it } from "../helpers/expect.mjs";
import { cookieName } from "../../src/page/auth.mjs";
import { createHandlers, } from "../../src/page/handlers.mjs";
import { addCriterion } from "../../src/actions/text.mjs";
import { confirmInitiative } from "../../src/actions/signoff.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { recordRun, refineWithEpic } from "../server/check-run.mjs";
import { seen } from "../server/seen.mjs";

const key = "a".repeat(64);
const ORIGIN = "http://127.0.0.1:3000";
const H = { host: "127.0.0.1:3000", cookie: `${cookieName(3000)}=${key}`, origin: ORIGIN, "content-type": "application/json" };
const req = (path, init = {}, headers = H) => new Request(`${ORIGIN}${path}`, { ...init, headers });
const post = (body) => ({ method: "POST", body: JSON.stringify(body) });

/** A project with initiative `demo` (two Criteria, confirmed, one epic E1 refining C1, a fresh check) and an old-format one. */
async function setup() {
  const project = await mkdtemp(join(tmpdir(), "page-project-"));
  const state = await mkdtemp(join(tmpdir(), "page-state-"));
  const demo = (await initInitiative(project, "demo", [], "Demo")).dir;
  await addCriterion(demo, { text: "Users are imported" });
  await addCriterion(demo, { text: "Users sign in" });
  await createEpic(demo, "Import");
  await refineWithEpic(demo, ["C1"]);
  await confirmInitiative(demo, await seen(demo));
  await recordRun(demo);
  const old = join(project, ".claude", "sddflow", "initiative-old");
  await mkdir(old, { recursive: true });
  await writeFile(join(old, ".memlog.md"), "");
  const deps = { project, state, auth: () => ({ key, port: 3000 }) };
  return { h: createHandlers(deps), project, state, demo, old };
}

const model = (dir) => readFile(join(dir, "model.toml"), "utf8");

describe("page handlers", () => {
  it("snapshot answers 200 for the initiative and for an epic", async () => {
    const { h } = await setup();
    const init = await h.snapshot(req("/x"), { slug: "demo" });
    expect(init.status).toBe(200);
    expect((await init.json()).level).toBe("initiative");
    const epic = await h.snapshot(req("/x?epic=E1"), { slug: "demo" });
    expect(epic.status).toBe(200);
    expect((await epic.json()).level).toBe("epic");
  });

  it("snapshot refuses a bad epic with 400, an unknown epic and an unknown slug with 404, a bad slug with 400", async () => {
    const { h } = await setup();
    expect((await h.snapshot(req("/x?epic=../x"), { slug: "demo" })).status).toBe(400);
    expect((await h.snapshot(req("/x?epic=E9"), { slug: "demo" })).status).toBe(404);
    expect((await h.snapshot(req("/x"), { slug: "nope" })).status).toBe(404);
    expect((await h.snapshot(req("/x"), { slug: "../x" })).status).toBe(400);
  });

  it("snapshot never opens an old-format initiative", async () => {
    const { h } = await setup();
    expect((await h.snapshot(req("/x"), { slug: "old" })).status).toBe(409);
  });

  it("brief never opens an old-format initiative: 409, like snapshot and action", async () => {
    const { h } = await setup();
    expect((await h.brief(req("/x"), { slug: "demo" })).status).toBe(200);
    expect((await h.brief(req("/x"), { slug: "old" })).status).toBe(409);
  });

  it("initiatives lists the rows, flagging the old-format one", async () => {
    const { h } = await setup();
    const res = await h.initiatives(req("/x"), {});
    expect(res.status).toBe(200);
    const rows = (await res.json());
    expect(rows.map((r) => [r.slug, r.old]).sort()).toEqual([["demo", false], ["old", true]]);
    const demo = rows.find((r) => r.slug === "demo");
    expect(demo.title).toBe("Demo");
    expect(typeof demo.stage).toBe("string");
    expect(rows.find((r) => r.slug === "old").stage).toBeNull();
  });

  it("brief answers 200 with the Brief, and 404 for an unknown slug", async () => {
    const { h } = await setup();
    const res = await h.brief(req("/x"), { slug: "demo" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ description: "", references: [], notes: [] });
    expect((await h.brief(req("/x"), { slug: "nope" })).status).toBe(404);
  });

  it("action confirmCriterion changes model.toml, and editCriterion is a 404 that leaves it alone", async () => {
    const { h, demo } = await setup();
    const before = await model(demo);
    const refused = await h.action(req("/x", post({ id: "C1", text: "Users are all imported" })), { slug: "demo", name: "editCriterion" });
    expect(refused.status).toBe(404);
    expect(await refused.json()).toEqual({ error: "unknown action editCriterion" });
    expect(await model(demo)).toBe(before);
    const done = await h.action(req("/x", post({ id: "C1" })), { slug: "demo", name: "confirmCriterion" });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true, result: null });
    expect(await model(demo)).not.toBe(before);
  });

  it("action maps a refusal to its status and a body that is not JSON to 400", async () => {
    const { h } = await setup();
    expect((await h.action(req("/x", post({ id: "C9" })), { slug: "demo", name: "confirmCriterion" })).status).toBe(400);
    expect((await h.action(req("/x", { method: "POST", body: "{nope" }), { slug: "demo", name: "markSeen" })).status).toBe(400);
    expect((await h.action(req("/x", post({})), { slug: "demo", name: "linkTicket" })).status).toBe(400);
  });

  it("an error that is not a refusal is a 500 with the message", async () => {
    const { h, demo } = await setup();
    await writeFile(join(demo, "imports.toml"), "not [ toml");
    const res = await h.action(req("/x", post({ id: "C1" })), { slug: "demo", name: "confirmCriterion" });
    expect(res.status).toBe(500);
    expect(((await res.json())).error).toMatch(/imports/);
  });

  it("the key and the host are checked on every handler", async () => {
    const { h } = await setup();
    const none = { host: "127.0.0.1:3000", origin: ORIGIN };
    for (const [fn, p] of [
      [h.initiatives, {}], [h.snapshot, { slug: "demo" }], [h.brief, { slug: "demo" }], [h.events, { slug: "demo" }], [h.initiativesEvents, {}], [h.action, { slug: "demo", name: "markSeen" }],
    ]) {
      expect((await fn(req("/api/x", { method: "POST" }, none), p)).status, "no cookie").toBe(401);
      expect((await fn(req("/api/x", {}, { ...H, host: "evil.example:3000" }), p)).status, "bad host").toBe(403);
    }
  });

  it("a POST with no Origin is a 403, and one from another host too", async () => {
    const { h, demo } = await setup();
    const before = await model(demo);
    const noOrigin = Object.fromEntries(Object.entries(H).filter(([k]) => k !== "origin"));
    const res = await h.action(req("/x", post({ id: "C1" }), noOrigin), { slug: "demo", name: "confirmCriterion" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin" });
    expect((await h.action(req("/x", post({ id: "C1" }), { ...H, origin: "http://evil.example" }), { slug: "demo", name: "confirmCriterion" })).status).toBe(403);
    expect(await model(demo)).toBe(before);
  });

  it("the auth config is read on every request", async () => {
    const { project, state } = await setup();
    let current = key;
    const h = createHandlers({ project, state, auth: () => ({ key: current, port: 3000 }) });
    expect((await h.initiatives(req("/x"), {})).status).toBe(200);
    current = "b".repeat(64);
    expect((await h.initiatives(req("/x"), {})).status).toBe(401);
  });
});

describe("events", () => {
  async function read(reader, until) {
    const dec = new TextDecoder();
    let text = "";
    const deadline = Date.now() + 5_000;
    while (!until(text) && Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      text += dec.decode(value);
    }
    return text;
  }

  it("opens with a comment, then reports a change of the folder", async () => {
    const { h, demo } = await setup();
    const ctl = new AbortController();
    const res = await h.events(req("/x", { signal: ctl.signal }), { slug: "demo" });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = res.body.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe(": open\n\n");
    await writeFile(join(demo, "notes.txt"), "someone else wrote this");
    const text = await read(reader, (t) => t.includes("data: "));
    expect(text).toContain('data: {"type":"changed"');
    ctl.abort();
  });

  it("the initiatives stream reports a new initiative, even in a project with no .claude/sddflow yet", async () => {
    const project = await mkdtemp(join(tmpdir(), "page-bare-"));
    const state = await mkdtemp(join(tmpdir(), "page-state-"));
    const h = createHandlers({ project, state, auth: () => ({ key, port: 3000 }) });
    const ctl = new AbortController();
    const res = await h.initiativesEvents(req("/x", { signal: ctl.signal }), {});
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = res.body.getReader();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe(": open\n\n");
    await initInitiative(project, "billing", [], "Billing");
    expect(await read(reader, (t) => t.includes("data: "))).toContain('data: {"type":"changed"');
    ctl.abort();
  });

  it("answers 404 for an unknown slug and opens no stream", async () => {
    const { h } = await setup();
    const res = await h.events(req("/x"), { slug: "nope" });
    expect(res.status).toBe(404);
  });

  it("sends a ping line every 25 seconds", async () => {
    mock.timers.enable({ apis: ["setInterval"] });
    try {
      const { h } = await setup();
      const ctl = new AbortController();
      const res = await h.events(req("/x", { signal: ctl.signal }), { slug: "demo" });
      const reader = res.body.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(": open\n\n");
      mock.timers.tick(25_000);
      expect(new TextDecoder().decode((await reader.read()).value)).toBe(": ping\n\n");
      ctl.abort();
    } finally {
      mock.timers.reset();
    }
  });
});
