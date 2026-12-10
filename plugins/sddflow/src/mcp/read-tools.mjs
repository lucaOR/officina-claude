// Reading tools: they change no initiative file, and any run (or the main session) may call them. get_context notes on its run that it was read.
import { ActionError } from "../actions/error.mjs";
import { schemaOf } from "../actions/check.mjs";
import { codeTable, listItemsTool, readModelTool } from "../roles/tools.mjs";
import { describeBrief, describeSnapshot, roleContext } from "../roles/context.mjs";
import { readTitle, listInitiatives } from "../store/initiative.mjs";
import { updateRun } from "../state/records.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { onlyKeys, openRun, resolveTarget, TARGET_PROPERTIES } from "./target.mjs";

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const asRecord = (args) => (isRecord(args) ? args : {});

const object = (properties, required = []) => ({
  type: "object", properties, ...(required.length > 0 ? { required } : {}), additionalProperties: false,
});
const { run, initiative, epic } = TARGET_PROPERTIES;

/** list_items and readModel: the role tools of the same name, run on a run's folder or on an initiative or epic. */
function existingRead(ctx, make, name) {
  const probe = make("");
  return {
    name, class: "read", description: `${probe.description} Give run, or initiative (with an optional epic).`,
    inputSchema: { ...(schemaOf(probe.input) ?? { type: "object" }), properties: { ...((schemaOf(probe.input)?.properties) ?? {}), run, initiative, epic } },
    async call(args) {
      const { dir } = await resolveTarget(ctx, asRecord(args));
      return await make(dir).run({});
    },
  };
}

export function readTools(ctx) {
  return [
    {
      name: "list_initiatives", class: "read", description: "List the initiatives of this project: slug and title.",
      inputSchema: object({}),
      async call(args) {
        onlyKeys(asRecord(args), []);
        return await Promise.all((await listInitiatives(ctx.project)).map(async (i) => ({ slug: i.slug, title: await readTitle(i.dir), level: "initiative" })));
      },
    },
    {
      name: "get_snapshot", class: "read", description: "A short text digest of an initiative, or of one of its epics: readiness, counts, open findings, Criteria and tickets.",
      inputSchema: object({ initiative, epic }, ["initiative"]),
      async call(args) {
        const a = asRecord(args);
        onlyKeys(a, ["initiative", "epic"]);
        return describeSnapshot(await loadSnapshot((await resolveTarget(ctx, a)).dir));
      },
    },
    {
      name: "get_brief", class: "read", description: "The initiative's Brief as the owner wrote it: the whole description, the references and the notes. Read it before editBrief, which replaces the whole description.",
      inputSchema: object({ initiative }, ["initiative"]),
      async call(args) {
        const a = asRecord(args);
        onlyKeys(a, ["initiative"]);
        return describeBrief((await loadSnapshot((await resolveTarget(ctx, a)).dir)).brief, { numbered: true }) || "The Brief is empty.";
      },
    },
    {
      name: "get_item", class: "read", description: "One Criterion, ticket, check or requirement, by the code the screens show (C1, E1.T2, K1, R1).",
      inputSchema: object({ initiative, epic, code: { type: "string", description: "The code, for example C1 or E1.C1." } }, ["initiative", "code"]),
      async call(args) {
        const a = asRecord(args);
        onlyKeys(a, ["initiative", "epic", "code"]);
        if (typeof a.code !== "string" || a.code === "") throw new ActionError("code: expected a code such as C1");
        const { dir } = await resolveTarget(ctx, { initiative: a.initiative, epic: a.epic });
        const s = await loadSnapshot(dir);
        let id;
        try {
          id = (await codeTable(dir)).toId(a.code);
        } catch (error) {
          throw new ActionError(error instanceof Error ? error.message : String(error));
        }
        const found =
          s.items.find((i) => i.id === id) ?? s.tickets.find((t) => t.id === id) ?? s.model.checks.find((c) => c.id === id) ?? s.model.reqs.find((r) => r.id === id) ??
          s.epics.flatMap((e) => e.criteria).find((c) => c.code === a.code);
        if (!found) throw new ActionError(`unknown code ${a.code}`);
        return { ...found, id: a.code };
      },
    },
    {
      name: "get_context", class: "read", description: "What a run starts from: the digest of its folder as its role reads it. Needs an open run.",
      inputSchema: object({ run }, ["run"]),
      async call(args) {
        const a = asRecord(args);
        onlyKeys(a, ["run"]);
        const record = await openRun(ctx, a.run);
        // A checker or a Brief review ends with a marker that vouches for what the agent read, so the read is recorded.
        if (record.contextRead !== true) await updateRun(ctx.state, record.run, (r) => { r.contextRead = true; });
        return roleContext(record.role, await loadSnapshot(record.dir), record.focus);
      },
    },
    existingRead(ctx, listItemsTool, "list_items"),
    existingRead(ctx, readModelTool, "readModel"),
  ];
}
