// Entry point of the writer: `node src/mcp/server.mjs`. Only protocol messages go to stdout; logs go to stderr.
import { readFile } from "node:fs/promises";
import { serveStdio } from "./jsonrpc.mjs";
import { makeHandler } from "./protocol.mjs";
import { projectOf, stateDir } from "../state/paths.mjs";
import { buildRegistry, toolDefs } from "./registry.mjs";

async function readVersion() {
  const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
  const version = typeof pkg === "object" && pkg !== null ? (pkg).version : undefined;
  return typeof version === "string" ? version : "0.0.0";
}

export async function main(env, input, output) {
  const project = projectOf(env, process.cwd());
  const tools = toolDefs(buildRegistry({ project, state: stateDir(project, env), now: Date.now }));
  const handler = makeHandler(tools, { name: "sddflow-writer", version: await readVersion() });
  await serveStdio(handler, {
    input,
    write: (line) => output.write(line + "\n"),
    log: (s) => process.stderr.write(s),
  });
}

if (import.meta.main === undefined) {
  process.stderr.write(`sddflow needs Node ^22.18.0 || >=24.2.0 (import.meta.main), running ${process.version}\n`);
  process.exitCode = 1;
}

if (import.meta.main) {
  main(process.env, process.stdin, process.stdout).catch((error) => {
    process.stderr.write(`sddflow-writer failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exitCode = 1;
  });
}
