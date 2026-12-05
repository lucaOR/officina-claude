import { timingSafeEqual } from "node:crypto";

/** The cookie is named by the server's port, because cookies are not isolated by port and two projects' pages share the 127.0.0.1 jar. */
export const cookieName = (port) => `sddflow_key_${port}`;

/** Constant-time string comparison that tolerates different lengths. */
export function safeEqual(a, b) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const json = (status, error) =>
  new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

function hostOk(host, cfg) {
  if (!host) return false;
  const m = /^(127\.0\.0\.1|localhost):(\d{1,5})$/.exec(host);
  if (!m) return false;
  return Number(m[2]) === cfg.port;
}

/** True when a raw Host header names the loopback address on our port; the check that runs before a request is built. */
export const hostHeaderOk = (host, cfg) => hostOk(host ?? null, cfg);

const hostOf = (req) => req.headers.get("host") ?? new URL(req.url).host;

function cookieValue(req, name) {
  for (const part of (req.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/**
 * The one guard every route uses. Returns a Response to send instead of handling the request, or null to go on.
 * Host must be 127.0.0.1 or localhost on our port (DNS rebinding); a state-changing method needs an Origin header
 * from that same host (cross-site POST; a missing Origin is refused too); the key is read from the cookie only and
 * compared in constant time.
 */
export function checkHost(req, cfg) {
  return hostOk(hostOf(req), cfg) ? null : json(403, "bad host");
}

export function checkAuth(req, cfg) {
  const badHost = checkHost(req, cfg);
  if (badHost) return badHost;
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.get("origin");
    if (origin === null) return json(403, "origin");
    let u = null;
    try {
      u = new URL(origin);
    } catch {
      /* falls through to the rejection */
    }
    if (!u || u.protocol !== "http:" || !hostOk(u.host, cfg)) return json(403, "bad origin");
  }
  const got = cookieValue(req, cookieName(cfg.port));
  if (got === null || !safeEqual(got, cfg.key)) return json(401, "missing or wrong key");
  return null;
}

/** Opening the page with ?key= sets the cookie and redirects to the same URL without the key. Null when there is nothing to do. */
export function keyLanding(req, cfg) {
  const url = new URL(req.url);
  const given = url.searchParams.get("key");
  if (given === null || !hostOk(hostOf(req), cfg) || !safeEqual(given, cfg.key)) return null;
  url.searchParams.delete("key");
  return new Response(null, {
    status: 307,
    headers: { location: url.toString(), "set-cookie": `${cookieName(cfg.port)}=${cfg.key}; HttpOnly; SameSite=Strict; Path=/` },
  });
}
