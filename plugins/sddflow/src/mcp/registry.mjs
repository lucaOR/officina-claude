// The writer's tool table: every tool carries the class the role guard and the tests read it by.
import { readTools } from "./read-tools.mjs";
import { roleTools } from "./role-tools.mjs";
import { controlTools } from "./runs.mjs";
import { textTools } from "./text-tools.mjs";

/** What the tools of one writer process act on: the project, the state folder of that project, and the clock. */

/** Read tools, text tools, the two control tools, then the role tools. */
export function buildRegistry(ctx) {
  return [...readTools(ctx), ...textTools(ctx), ...controlTools(ctx), ...roleTools(ctx)];
}

/** The tools as the protocol layer takes them, without the class. */
export function toolDefs(registry) {
  return registry.map(({ name, description, inputSchema, call }) => ({ name, description, inputSchema, call }));
}
