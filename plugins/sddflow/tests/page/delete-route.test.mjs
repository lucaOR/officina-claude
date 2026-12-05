import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { cookieName } from "../../src/page/auth.mjs";
import { createHandlers } from "../../src/page/handlers.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const key = "a".repeat(64);
const ORIGIN = "http://127.0.0.1:3000";
const H = { host: "127.0.0.1:3000", cookie: `${cookieName(3000)}=${key}`, origin: ORIGIN, "content-type": "application/json" };
const post = (path) => new Request(`${ORIGIN}${path}`, { method: "POST", body: "{}", headers: H });

async function setup() {
  const project = tempDir("delete-route-project-");
  const state = tempDir("delete-route-state-");
  const demo = (await initInitiative(project, "demo", [], "Demo")).dir;
  await createEpic(demo, "Import");
  return { h: createHandlers({ project, state, auth: () => ({ key, port: 3000 }) }), state, demo };
}

describe("delete route", () => {
  it("deleteInitiative hands the state folder to the action and archives the initiative", async () => {
    const { h, state, demo } = await setup();
    const res = await h.action(post("/x"), { slug: "demo", name: "deleteInitiative" });
    expect(res.status).toBe(200);
    expect(existsSync(demo)).toBe(false);
    const [entry] = readdirSync(join(state, "archive", "initiatives"));
    expect(entry.startsWith("demo-")).toBe(true);
  });

  it("deleteEpic archives the epic named by ?epic=", async () => {
    const { h, state, demo } = await setup();
    const res = await h.action(post("/x?epic=E1"), { slug: "demo", name: "deleteEpic" });
    expect(res.status).toBe(200);
    expect(existsSync(join(demo, "epics", "E1"))).toBe(false);
    expect(readdirSync(join(state, "archive", "epics"))[0].startsWith("demo-E1-")).toBe(true);
  });

  it("a delete at the wrong level is a 400 that moves nothing", async () => {
    const { h, demo } = await setup();
    expect((await h.action(post("/x"), { slug: "demo", name: "deleteEpic" })).status).toBe(400);
    expect(existsSync(demo)).toBe(true);
  });
});
