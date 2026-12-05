import { homedir } from "node:os";
import { projectOf, stateBase, stateDir } from "../state/paths.mjs";
import { readRun, runTimeoutMs } from "../state/records.mjs";
import { decide } from "./policy.mjs";

async function readStdin(input) {
  let text = "";
  for await (const chunk of input) text += chunk.toString();
  return text;
}

/** The PreToolUse answer for a payload: the deny JSON, or null for no decision. Throws on a payload that is not JSON. */
export async function run(stdin, env, now) {
  const parsed = JSON.parse(stdin);
  if (!parsed || typeof parsed !== "object" || typeof (parsed).tool_name !== "string") throw new Error("the payload has no tool_name");
  const input = parsed;
  const project = projectOf(env, input.cwd || process.cwd());
  const state = stateDir(project, env);
  const verdict = await decide(input, {
    project,
    env,
    stateBase: stateBase(env),
    home: env.HOME || homedir(),
    readRun: (id) => readRun(state, id),
    nowMs: now,
    timeoutMs: runTimeoutMs(env),
  });
  if (!verdict) return null;
  return JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: verdict.deny } });
}

if (import.meta.main === undefined) {
  process.stderr.write(`sddflow needs Node ^22.18.0 || >=24.2.0 (import.meta.main), running ${process.version}\n`);
  // An unsupported Node cannot run the guard, so it fails closed too.
  process.exitCode = 2;
}

// Any exit code other than 0 or 2 lets the call through, so every error of our own exits 2.
if (import.meta.main) {
  try {
    const out = await run(await readStdin(process.stdin), process.env, Date.now());
    if (out) process.stdout.write(out + "\n");
  } catch (error) {
    process.stderr.write(`sddflow guard failed: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}
