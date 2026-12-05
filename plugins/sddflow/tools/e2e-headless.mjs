// Manual end-to-end probe, not part of the gate: one queued job, processed by a real headless Claude session
// that loads this checkout as a plugin. It spends the signed-in CLI's usage, so run it by hand.
//
//   node tools/e2e-headless.mjs [--keep] [--via-page]
//   node tools/e2e-headless.mjs --check
//
// By default the job is queued straight into the state folder. With --via-page the probe starts the page server, queues the
// job through the page's own route (the probe is the owner's harness, not a Claude session, so it may read the key), lets the
// session serve it, then polls the page until the job is done and checks that the epic's snapshot lists the new area.
// --check validates the arguments and the imports and exits 0, without starting claude or spending usage.
//
// Exits 0 when the job ended done (via the page: and the area is listed), or failed with a reason; 1 when it is still queued
// or claimed, or the page does not show the result; 2 on a usage or setup error.
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { clearTimeout, setTimeout } from "node:timers";
import { join, resolve } from "node:path";
import { addCriterion } from "../src/actions/text.mjs";
import { confirmInitiative } from "../src/actions/signoff.mjs";
import { checkDigest, isCriterionItem, relatedOf } from "../src/core/model.mjs";
import { createEpic } from "../src/store/epics.mjs";
import { initInitiative } from "../src/store/initiative.mjs";
import { recordCheckRun } from "../src/store/model.mjs";
import { loadSnapshot } from "../src/store/snapshot.mjs";
import { stateDir } from "../src/state/paths.mjs";
import { enqueue, jobStatus } from "../src/state/queue.mjs";
import { listRuns } from "../src/state/records.mjs";

const repo = resolve(import.meta.dirname, "..");
const pageScript = join(repo, "skills/sddflow/scripts/page.mjs");
const USAGE = "usage: node tools/e2e-headless.mjs [--keep] [--via-page] | --check";
const OPTIONS = ["--keep", "--via-page", "--check"];
const TIMEOUT_MS = 15 * 60_000;
const POLL_MS = 500;
const POLL_WAIT_MS = 60_000;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log(`${USAGE}\nRuns one queued job through a headless Claude session with this checkout as the plugin.\nNeeds the claude CLI on PATH and signed in. --keep leaves the temp folders in place.\n--via-page queues the job through the page server and checks the result on the page.\n--check only validates the arguments and imports; it starts nothing and spends no usage.`);
  process.exit(0);
}
if (args.some((a) => !OPTIONS.includes(a))) {
  console.error(USAGE);
  process.exit(2);
}
const keep = args.includes("--keep");
const viaPage = args.includes("--via-page");

if (args.includes("--check")) {
  const loaded = [addCriterion, confirmInitiative, checkDigest, createEpic, initInitiative, recordCheckRun, loadSnapshot, stateDir, enqueue, jobStatus, listRuns];
  if (loaded.some((f) => typeof f !== "function") || !existsSync(pageScript)) {
    console.error("e2e-headless: --check failed: an import did not load or page.mjs is missing");
    process.exit(2);
  }
  console.log("e2e-headless: check ok");
  process.exit(0);
}

const version = spawnSync("claude", ["--version"], { encoding: "utf8" });
if (version.error || version.status !== 0) {
  console.error("e2e-headless: the claude CLI is not on PATH (or does not run); install it and sign in first");
  process.exit(2);
}

const root = realpathSync(mkdtempSync(join(tmpdir(), "sddflow-e2e-")));
const project = join(root, "project");
const stateBase = join(root, "state");
const env = { ...process.env, CLAUDE_PROJECT_DIR: project, SDDFLOW_STATE_DIR: stateBase };
delete env.NODE_OPTIONS;
// The run may be started from inside a Claude Code session; the child must not think it is nested in it.
for (const k of Object.keys(env)) if (k === "CLAUDECODE" || k.startsWith("CLAUDE_CODE_")) delete env[k];

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const prompt = "Use the sddflow skill and process the queued job: watch the queue, open the job it reports with start_run and queue_job, run it through the dispatch protocol, and report in one line.";

/** Runs page.mjs and returns its one JSON line. */
function pageCommand(cmd) {
  const r = spawnSync(process.execPath, [pageScript, cmd, "--project", project], { env, encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0 || !r.stdout.trim()) throw new Error(`page.mjs ${cmd} failed (${r.status}): ${r.stderr || r.stdout}`);
  return JSON.parse(r.stdout);
}

/** One request to the page, with the cookie and, on a write, the Origin the page requires. */
async function pageFetch(base, key, path, body) {
  const res = await globalThis.fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: `sddflow_key_${new globalThis.URL(base).port}=${key}`, ...(body === undefined ? {} : { origin: base, "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!res.ok) throw new Error(`${path} answered ${res.status}: ${await res.text()}`);
  return res.json();
}

/** Runs the headless session and resolves with its exit status (null when it could not start or was killed). */
function runClaude() {
  return new Promise((done) => {
    const c = spawn(
      "claude",
      ["--plugin-dir", repo, "-p", prompt, "--allowedTools", "mcp__plugin_sddflow_writer__*", "Agent", "Bash", "--output-format", "json"],
      { cwd: project, env, stdio: ["ignore", "pipe", "inherit"] },
    );
    let out = "";
    c.stdout.on("data", (d) => (out += d));
    const timer = setTimeout(() => c.kill("SIGTERM"), TIMEOUT_MS);
    c.on("error", (e) => {
      clearTimeout(timer);
      console.error(`e2e-headless: claude could not run: ${e.message}`);
      done(null);
    });
    c.on("close", (status) => {
      clearTimeout(timer);
      console.log(`claude exited ${status}; transcript tail:\n${out.slice(-1500)}`);
      done(status);
    });
  });
}

/** The temp project: one initiative, one epic, one Criterion at each level, the initiative confirmed. Returns the folders. */
async function setup() {
  const init = (await initInitiative(project, "probe", [], "Probe initiative")).dir;
  const epic = join(init, "epics", (await createEpic(init, "Login")).id);
  await addCriterion(init, { text: "Users can log in" });
  await addCriterion(epic, { text: "A login form exists", refines: ["C1"] });
  const s = await loadSnapshot(init);
  await recordCheckRun(init, new Date().toISOString(), checkDigest(s.items.filter(isCriterionItem), relatedOf(s)));
  const { digest, openFindings } = (await loadSnapshot(init)).view.readiness;
  await confirmInitiative(init, { digest, openFindings });
  return { init, epic };
}

/** The probe itself. Returns the exit code. */
async function probe() {
  let epic;
  try {
    ({ epic } = await setup());
  } catch (e) {
    console.error(`e2e-headless: setup failed: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
  const epicId = epic.split("/").pop();
  const state = stateDir(project, env);
  let job;
  let page = null;
  try {
    if (viaPage) {
      const started = pageCommand("start");
      const base = new globalThis.URL(started.url).origin;
      const key = readFileSync(join(state, "page-key"), "utf8").trim();
      page = { base, key };
      job = (await pageFetch(base, key, "/api/initiative/probe/jobs", { action: "runClustering", epic: epicId })).job;
    } else {
      job = await enqueue(state, { action: "runClustering", initiative: "probe", epic: epicId });
    }
    console.log(`queued job ${job.id}${viaPage ? " through the page" : ""}; starting claude`);
  } catch (e) {
    console.error(`e2e-headless: could not queue the job: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  const code = await runClaude();
  const status = await jobStatus(state, job.id);
  console.log("job:", JSON.stringify(status));
  console.log("runs:", JSON.stringify(await listRuns(state), null, 2));
  for (const f of readdirSync(epic).filter((n) => n === "model.toml")) console.log(`--- ${f}\n${readFileSync(join(epic, f), "utf8")}`);
  const ended = status?.status === "done" || (status?.status === "failed" && Boolean(status.note));
  if (!ended) console.error(`e2e-headless: the job is ${status?.status ?? "missing"}, claude exit ${code}`);
  if (!viaPage || !ended) return ended ? 0 : 1;

  // Through the page: the job must read done there, and the epic's snapshot must list the area the clusterer proposed.
  let listed = null;
  for (let waited = 0; waited <= POLL_WAIT_MS; waited += POLL_MS) {
    listed = (await pageFetch(page.base, page.key, "/api/jobs")).find((j) => j.id === job.id) ?? null;
    if (listed?.status === "done" || listed?.status === "failed") break;
    await sleep(POLL_MS);
  }
  console.log("page job:", JSON.stringify(listed));
  if (listed?.status !== "done") {
    console.error(`e2e-headless: the page shows the job as ${listed?.status ?? "missing"}, not done`);
    return 1;
  }
  const snap = await pageFetch(page.base, page.key, `/api/initiative/probe/snapshot?epic=${epicId}`);
  const areas = snap.model?.areas ?? [];
  console.log("page areas:", JSON.stringify(areas));
  if (areas.length === 0) {
    console.error("e2e-headless: the epic's snapshot on the page lists no area");
    return 1;
  }
  return 0;
}

try {
  process.exitCode = await probe();
} catch (e) {
  console.error(`e2e-headless: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  // The skill's Setup step starts the page in the probe's folder in either mode, so it is stopped in either mode; stopping nothing is fine.
  try {
    pageCommand("stop");
  } catch (e) {
    console.error(`e2e-headless: could not stop the page: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (keep) console.log(`kept ${root}`);
  else rmSync(root, { recursive: true, force: true });
}
