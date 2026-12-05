import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { pageAlive, readPageInfo } from "../state/page-info.mjs";
import { PAGE_INFO, PAGE_KEY, projectOf, stateDir } from "../state/paths.mjs";
import { checkAuth, checkHost, hostHeaderOk, keyLanding } from "./auth.mjs";
import { createHandlers } from "./handlers.mjs";
import { HttpError, json, sendResponse, toRequest } from "./http.mjs";
import { queueHandlers } from "./queue-routes.mjs";
import { notFound, serveStatic, STATIC_HEADERS } from "./static.mjs";

const LAST_PORT = "last-port";
const DEFAULT_IDLE_MS = 14_400_000;
const MAX_BODY = 65_536;
const srcRoot = resolve(import.meta.dirname, "..");

const randomPort = () => 49_152 + Math.floor(Math.random() * 16_384);

/** Writes a file readable by the owner only; the rename makes it appear whole. */
async function writeSecret(path, text) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, text, { mode: 0o600 });
  await rename(tmp, path);
}

function listen(server, port) {
  return new Promise((done, fail) => {
    server.once("error", fail);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", fail);
      done((server.address()).port);
    });
  });
}

const portIn = (text) => (text !== undefined && /^\d{1,5}$/.test(text.trim()) && Number(text) <= 65_535 ? Number(text) : null);

/** The first port to try: the env override (0 lets the OS pick), else the last port used, else a random one. */
async function firstPort(state, env) {
  if (env.SDDFLOW_PAGE_PORT !== undefined && env.SDDFLOW_PAGE_PORT !== "") return portIn(env.SDDFLOW_PAGE_PORT) ?? "bad";
  return portIn(await readFile(join(state, LAST_PORT), "utf8").catch(() => undefined)) || randomPort();
}

/**
 * Runs the page server for one project until SIGTERM, SIGINT or the idle timeout, and resolves with the exit code.
 * It listens on 127.0.0.1 only, makes a new key on every launch and writes `page.json` last, so a launcher that sees it can rely on the port.
 */
export async function main(argv, env) {
  let project;
  try {
    const { values } = parseArgs({ args: argv, options: { project: { type: "string" } }, strict: true, allowPositionals: false });
    project = resolve(values.project ?? projectOf(env, process.cwd()));
  } catch (e) {
    process.stderr.write(`page: ${(e).message.split("\n")[0]}\n`);
    return 2;
  }
  const state = stateDir(project, env);
  await mkdir(state, { recursive: true, mode: 0o700 });
  if (await pageAlive(state)) {
    process.stderr.write(`page: a page server already runs for ${project}\n`);
    return 1;
  }
  const idleText = env.SDDFLOW_PAGE_IDLE_MS;
  const idleMs = idleText && Number(idleText) > 0 ? Number(idleText) : DEFAULT_IDLE_MS;

  const key = randomBytes(32).toString("hex");
  let port = 0;
  const auth = () => ({ key, port });
  const deps = { project, state, auth };
  const h = createHandlers(deps);
  const q = queueHandlers(deps);
  const routes = [
    ["GET", /^\/api\/page$/, q.page],
    ["GET", /^\/api\/initiatives$/, h.initiatives],
    ["GET", /^\/api\/initiatives\/events$/, h.initiativesEvents],
    ["GET", /^\/api\/initiative\/(?<slug>[^/]+)\/snapshot$/, h.snapshot],
    ["GET", /^\/api\/initiative\/(?<slug>[^/]+)\/brief$/, h.brief],
    ["GET", /^\/api\/initiative\/(?<slug>[^/]+)\/events$/, h.events],
    ["POST", /^\/api\/initiative\/(?<slug>[^/]+)\/actions\/(?<name>[^/]+)$/, h.action],
    ["POST", /^\/api\/initiative\/(?<slug>[^/]+)\/jobs$/, q.enqueueJob],
    ["GET", /^\/api\/jobs$/, q.jobs],
    ["GET", /^\/api\/jobs\/(?<id>[^/]+)\/runs$/, q.jobRuns],
    ["POST", /^\/api\/jobs\/(?<id>[^/]+)\/retry$/, q.retryJob],
  ];

  let lastActivity = Date.now();
  let openStreams = 0;

  async function respond(req) {
    const badHost = checkHost(req, auth());
    if (badHost) return badHost;
    const url = new URL(req.url);
    const path = url.pathname;
    if (checkAuth(req, auth()) === null) lastActivity = Date.now();
    if (path === "/" && url.searchParams.has("key")) {
      return keyLanding(req, auth()) ?? json(403, { error: "wrong key" });
    }
    if (path.startsWith("/api/")) {
      let allowed = false;
      for (const [method, pattern, handler] of routes) {
        const m = pattern.exec(path);
        if (!m) continue;
        allowed = true;
        if (method !== req.method) continue;
        const params = {};
        try {
          for (const [name, value] of Object.entries(m.groups ?? {})) params[name] = decodeURIComponent(value);
        } catch {
          return json(400, { error: "bad path" });
        }
        return handler(req, params);
      }
      return allowed ? json(405, { error: "method not allowed" }) : json(404, { error: "no such route" });
    }
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("method not allowed", { status: 405, headers: STATIC_HEADERS });
    return (await serveStatic(path, srcRoot)) ?? notFound();
  }

  const server = createServer((req, res) => {
    const gone = new AbortController();
    res.once("close", () => gone.abort());
    void (async () => {
      let response;
      try {
        // The Host check comes before the body is read, so a foreign page cannot make the server buffer anything.
        response = hostHeaderOk(req.headers.host, auth()) ? await respond(await toRequest(req, port, MAX_BODY, gone.signal)) : json(403, { error: "bad host" });
      } catch (e) {
        response = e instanceof HttpError ? json(e.status, { error: e.message }) : json(500, { error: "internal error" });
      }
      if (response.headers.get("content-type")?.startsWith("text/event-stream")) {
        openStreams += 1;
        res.once("close", () => (openStreams -= 1));
      }
      await sendResponse(res, response);
    })().catch(() => res.destroy());
  });

  const first = await firstPort(state, env);
  if (first === "bad") {
    process.stderr.write("page: SDDFLOW_PAGE_PORT must be a port number\n");
    return 1;
  }

  let stopping = false;
  const idle = {};
  let startup = Promise.resolve();
  let finish = () => undefined;
  const finished = new Promise((done) => (finish = done));
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(idle.timer);
    // A signal during startup waits for it, so the files it writes are the ones removed.
    await startup.catch(() => undefined);
    process.off("SIGTERM", shutdown);
    process.off("SIGINT", shutdown);
    // Another server may own the file by now; only this process's own record goes.
    if ((await readPageInfo(state))?.pid === process.pid) await rm(join(state, PAGE_INFO), { force: true });
    server.close(() => finish(0));
    server.closeAllConnections();
  }
  // Registered before anything is written, so no signal can leave a half-started server behind.
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);

  startup = (async () => {
    try {
      port = await listen(server, first);
    } catch (e) {
      if ((e).code !== "EADDRINUSE") throw e;
      port = await listen(server, randomPort());
    }
    await writeSecret(join(state, PAGE_KEY), key);
    await writeSecret(join(state, LAST_PORT), String(port));
    const url = `http://127.0.0.1:${port}/?key=${key}`;
    await writeSecret(join(state, PAGE_INFO), JSON.stringify({ pid: process.pid, port, url, project, startedAt: new Date().toISOString() }));
  })();
  try {
    await startup;
  } catch (e) {
    process.stderr.write(`page: cannot start: ${(e).message}\n`);
    // No page.json was written, so a key left behind would belong to no server.
    await rm(join(state, PAGE_KEY), { force: true });
    process.off("SIGTERM", shutdown);
    process.off("SIGINT", shutdown);
    server.close();
    return 1;
  }

  idle.timer = setInterval(() => {
    if (openStreams > 0) lastActivity = Date.now();
    if (Date.now() - lastActivity >= idleMs) void shutdown();
  }, Math.min(60_000, Math.max(50, idleMs / 4)));
  if (stopping) clearInterval(idle.timer);
  return finished;
}

if (import.meta.main === undefined) {
  process.stderr.write(`sddflow needs Node ^22.18.0 || >=24.2.0 (import.meta.main), running ${process.version}\n`);
  process.exitCode = 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
