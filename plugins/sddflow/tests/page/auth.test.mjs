import { describe, expect, it } from "../helpers/expect.mjs";
import { checkAuth, keyLanding, cookieName } from "../../src/page/auth.mjs";

const cfg = { key: "k".repeat(64), port: 3000 };
const req = (path, init = {}) =>
  new Request(`http://127.0.0.1:3000${path}`, { ...init, headers: { host: "127.0.0.1:3000", ...(init.headers ?? {}) } });
const withKey = { cookie: `${cookieName(3000)}=${cfg.key}` };

describe("auth", () => {
  it("a request without the key gets 401", () => {
    expect(checkAuth(req("/api/projects"), cfg)?.status).toBe(401);
    expect(checkAuth(req("/api/projects", { headers: { cookie: `${cookieName(3000)}=${"x".repeat(64)}` } }), cfg)?.status).toBe(401);
    expect(checkAuth(req("/api/projects", { headers: { cookie: `${cookieName(3000)}=short` } }), cfg)?.status).toBe(401);
  });
  it("accepts the right cookie, ignores a ?key= query on API calls", () => {
    expect(checkAuth(req("/api/projects", { headers: withKey }), cfg)).toBeNull();
    expect(checkAuth(req(`/api/projects?key=${cfg.key}`), cfg)?.status).toBe(401);
  });
  it("rejects a bad Host header (DNS rebinding)", () => {
    expect(checkAuth(req("/api/projects", { headers: { ...withKey, host: "evil.example:3000" } }), cfg)?.status).toBe(403);
    expect(checkAuth(req("/api/projects", { headers: { ...withKey, host: "127.0.0.1:4000" } }), cfg)?.status).toBe(403);
    expect(checkAuth(req("/api/projects", { headers: { ...withKey, host: "localhost:3000" } }), cfg)).toBeNull();
  });
  it("state-changing methods need a matching Origin, and a missing one is refused", async () => {
    const h = { ...withKey, origin: "http://evil.example" };
    expect(checkAuth(req("/x", { method: "POST", headers: h }), cfg)?.status).toBe(403);
    expect(checkAuth(req("/x", { method: "POST", headers: { ...withKey, origin: "http://127.0.0.1:3000" } }), cfg)).toBeNull();
    const none = checkAuth(req("/x", { method: "POST", headers: withKey }), cfg);
    expect(none?.status).toBe(403);
    expect(await none?.json()).toEqual({ error: "origin" });
    expect(checkAuth(req("/x", { headers: h }), cfg)).toBeNull();
  });
  it("keyLanding sets an HttpOnly SameSite=Strict cookie for a valid ?key=", () => {
    const r = keyLanding(req(`/?key=${cfg.key}`), cfg);
    expect(r?.status).toBe(307);
    const c = r?.headers.get("set-cookie") ?? "";
    expect(c).toContain(`${cookieName(3000)}=${cfg.key}`);
    expect(c).toMatch(/HttpOnly/i);
    expect(c).toMatch(/SameSite=Strict/i);
    expect(c).toMatch(/Path=\//);
    expect(r?.headers.get("location")).toBe("http://127.0.0.1:3000/");
    expect(keyLanding(req(`/?key=wrong`), cfg)).toBeNull();
    expect(keyLanding(req(`/`), cfg)).toBeNull();
  });
  it("names the cookie by port, so two servers on one host each accept only their own", () => {
    const other = { key: "o".repeat(64), port: 3001 };
    const reqOn = (port, cookie) =>
      new Request(`http://127.0.0.1:${port}/api/x`, { headers: { host: `127.0.0.1:${port}`, cookie } });
    expect(cookieName(3000)).not.toBe(cookieName(3001));
    expect(checkAuth(reqOn(3000, `${cookieName(3000)}=${cfg.key}`), cfg)).toBeNull();
    expect(checkAuth(reqOn(3001, `${cookieName(3001)}=${other.key}`), other)).toBeNull();
    // Both cookies live in one jar: each server still finds its own.
    const jar = `${cookieName(3000)}=${cfg.key}; ${cookieName(3001)}=${other.key}`;
    expect(checkAuth(reqOn(3000, jar), cfg)).toBeNull();
    expect(checkAuth(reqOn(3001, jar), other)).toBeNull();
    // A cookie for the other port does not authenticate.
    expect(checkAuth(reqOn(3001, `${cookieName(3000)}=${other.key}`), other)?.status).toBe(401);
    expect(keyLanding(new Request(`http://127.0.0.1:3001/?key=${other.key}`, { headers: { host: "127.0.0.1:3001" } }), other)?.headers.get("set-cookie")).toContain(`${cookieName(3001)}=`);
  });
});
