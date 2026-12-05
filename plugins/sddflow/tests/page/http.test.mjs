import { request, createServer } from "node:http";
import { mock } from "node:test";
import { afterEach, describe, expect, it } from "../helpers/expect.mjs";
import { HttpError, sendResponse, sse, toRequest } from "../../src/page/http.mjs";

const servers = [];
afterEach(() => {
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    s.close();
  }
  mock.restoreAll();
});

async function serve(handler) {
  const s = createServer(handler);
  servers.push(s);
  await new Promise((done) => s.listen(0, "127.0.0.1", done));
  return (s.address()).port;
}

function post(port, size) {
  return new Promise((done, fail) => {
    const r = request({ host: "127.0.0.1", port, method: "POST" }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => done({ status: res.statusCode ?? 0, body }));
    });
    r.on("error", fail);
    r.end("x".repeat(size));
  });
}

describe("toRequest", () => {
  const echo = (port) => async (req, res) => {
    try {
      const r = await toRequest(req, port?.n ?? 1);
      await sendResponse(res, new Response(`${r.url}|${(await r.text()).length}`));
    } catch (e) {
      await sendResponse(res, new Response("too big", { status: e instanceof HttpError ? e.status : 500 }));
    }
  };

  it("gives 413 for a body of 65,537 bytes and passes one of 65,536", async () => {
    const port = await serve(echo());
    expect((await post(port, 65_537)).status).toBe(413);
    const ok = await post(port, 65_536);
    expect(ok.status).toBe(200);
    expect(ok.body).toBe(`http://127.0.0.1:${port}/|65536`);
  });

  it("answers 400 to a target that would replace the host", async () => {
    const port = await serve(echo());
    const status = (path) =>
      new Promise((done) => {
        request({ host: "127.0.0.1", port, path }, (res) => {
          res.resume();
          done(res.statusCode ?? 0);
        }).end();
      });
    expect(await status("//other.host/x")).toBe(400);
    expect(await status("/\\other.host/x")).toBe(400);
    expect(await status("/")).toBe(200);
    expect(await status("/a//b")).toBe(200);
  });

  it("builds the URL from the Host header", async () => {
    const port = await serve(echo());
    const body = await new Promise((done) => {
      request({ host: "127.0.0.1", port, path: "/a?b=1", headers: { host: `localhost:${port}` } }, (res) => {
        let t = "";
        res.on("data", (d) => (t += d));
        res.on("end", () => done(t));
      }).end();
    });
    expect(body).toBe(`http://localhost:${port}/a?b=1|0`);
  });
});

describe("sendResponse", () => {
  it("cancels the body reader when the client disconnects", async () => {
    let cancelled = () => undefined;
    const wasCancelled = new Promise((done) => (cancelled = done));
    const port = await serve(async (_req, res) => {
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode(": open\n\n"));
        },
        cancel: () => cancelled(),
      });
      await sendResponse(res, new Response(body, { headers: { "content-type": "text/event-stream" } }));
    });
    await new Promise((done) => {
      const r = request({ host: "127.0.0.1", port }, (res) => {
        res.once("data", () => {
          r.destroy();
          done();
        });
      });
      r.on("error", () => undefined);
      r.end();
    });
    await wasCancelled;
  });

  it("keeps every Set-Cookie header", async () => {
    const port = await serve((_req, res) => {
      const h = new Headers();
      h.append("set-cookie", "a=1");
      h.append("set-cookie", "b=2");
      void sendResponse(res, new Response("x", { headers: h }));
    });
    const cookies = await new Promise((done) => {
      request({ host: "127.0.0.1", port }, (res) => {
        res.resume();
        done(res.headers["set-cookie"] ?? []);
      }).end();
    });
    expect(cookies).toEqual(["a=1", "b=2"]);
  });
});

describe("sse", () => {
  it("does nothing for a request that is already aborted", async () => {
    const timer = mock.method(globalThis, "setInterval");
    const source = mock.fn(async () => undefined);
    const res = sse(new Request("http://127.0.0.1/x", { signal: AbortSignal.abort() }), source);
    expect(await res.text()).toBe("");
    expect(source).not.toHaveBeenCalled();
    expect(timer).not.toHaveBeenCalled();
  });
});
