import { parseInput, } from "../actions/check.mjs";

/** One tool a role can call: its input is a check, so the same source gives the validation and the JSON Schema. */

const msg = (e) => (e instanceof Error ? e.message : String(e));

/** Build a tool: parse the input with the check, turn any failure into `{ ok: false, error }`. */
export function tool(name, description, input, fn) {
  return {
    name, description, input,
    async run(raw) {
      let parsed;
      try {
        parsed = parseInput(input, raw);
      } catch (e) {
        return { ok: false, error: msg(e) };
      }
      try {
        return await fn(parsed);
      } catch (e) {
        return { ok: false, error: msg(e) };
      }
    },
  };
}
