import { once } from "node:events";
import { ActionError } from "../actions/error.mjs";
import { BriefError } from "../store/brief.mjs";
import { checkAuth, } from "./auth.mjs";

/** One route: the request and the `:name` parts of its path. */

export const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** An error as the response the page shows: a refusal keeps its status, a Brief limit is a 400, anything else is a 500. */
export function fail(err) {
  if (err instanceof ActionError) return json(err.status, { error: err.message });
  if (err instanceof BriefError) return json(400, { error: err.message });
  return json(500, { error: err instanceof Error ? err.message : String(err) });
}

/** Every route goes through this: the shared auth check first, then errors turned into responses. */
export const guarded = (auth, fn) => async (req, params) => {
  const denied = checkAuth(req, auth());
  if (denied) return denied;
  try {
    return await fn(req, params);
  } catch (err) {
    return fail(err);
  }
};

/** A refusal that has its own status and is raised outside a route, such as a body over the cap. */
export class HttpError extends Error {
  status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const NO_BODY = ["GET", "HEAD"];

/**
 * A Node request as a web Request. The URL is built from the Host header, so a redirect keeps the host the cookie was set
 * for; a Host that does not parse falls back to the loopback address and the header itself still reaches the host check.
 * A target that does not start with a single `/` throws HttpError(400); a body over `maxBody` bytes throws HttpError(413). `signal` aborts the Request when the client goes away.
 */
export async function toRequest(req, port, maxBody = 65_536, signal) {
  const host = req.headers.host ?? "";
  // A target such as //other.host/x or /\other.host/x would replace the host when it is parsed against the Host header.
  if (!/^\/(?![/\\])/.test(req.url ?? "")) throw new HttpError(400, "bad request target");
  let url;
  try {
    url = new URL(req.url ?? "/", `http://${host}`);
  } catch {
    url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  }
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const v of value) headers.append(name, v);
    else if (value !== undefined) headers.set(name, value);
  }
  const method = req.method ?? "GET";
  let body;
  if (!NO_BODY.includes(method)) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk).length;
      if (size > maxBody) throw new HttpError(413, `body is over ${maxBody} bytes`);
      chunks.push(chunk);
    }
    body = new Uint8Array(Buffer.concat(chunks));
  }
  return new Request(url, { method, headers, body, signal });
}

/** Writes a web Response to the socket, streaming its body. When the client closes the connection the reader is cancelled, which stops an SSE source. */
export async function sendResponse(res, r) {
  const headers = {};
  r.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value;
  });
  const cookies = r.headers.getSetCookie();
  if (cookies.length > 0) headers["set-cookie"] = cookies;
  res.writeHead(r.status, headers);
  if (!r.body) {
    res.end();
    return;
  }
  const reader = r.body.getReader();
  const closed = new Promise((done) => res.once("close", done));
  void closed.then(() => reader.cancel().catch(() => undefined));
  res.flushHeaders();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await Promise.race([once(res, "drain"), closed]);
    }
  } catch {
    /* the source failed: the stream ends where it is */
  }
  if (!res.destroyed) res.end();
}

/** The JSON body of a request; anything else is a 400. */
export async function readJson(req) {
  try {
    return await req.json();
  } catch {
    throw new ActionError("body must be JSON");
  }
}

const PING_MS = 25_000;

/** Server-sent events from an async source. A `: ping` comment every 25 s keeps an idle stream from being cut. */
export function sse(req, source) {
  const ctl = new AbortController();
  const enc = new TextEncoder();
  let ping;
  const stream = new ReadableStream({
    start(c) {
      if (req.signal.aborted) {
        c.close();
        return;
      }
      const write = (text) => {
        if (!ctl.signal.aborted) c.enqueue(enc.encode(text));
      };
      req.signal.addEventListener("abort", () => ctl.abort());
      write(": open\n\n");
      ping = setInterval(() => write(": ping\n\n"), PING_MS);
      void source((data) => write(`data: ${data}\n\n`), ctl.signal)
        .catch(() => undefined)
        .finally(() => {
          ctl.abort();
          clearInterval(ping);
          try {
            c.close();
          } catch {
            /* already closed by the client */
          }
        });
    },
    cancel() {
      ctl.abort();
      clearInterval(ping);
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}

/** Settles when the client goes away. */
export const gone = (signal) => new Promise((r) => (signal.aborted ? r() : signal.addEventListener("abort", () => r())));
