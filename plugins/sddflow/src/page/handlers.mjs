import { initiativeStage } from "../core/stage.mjs";
import { mkdir } from "node:fs/promises";
import { isOldFormat, lastChange, listInitiatives, readTitle, sddflowDir } from "../store/initiative.mjs";
import { readBrief } from "../store/brief.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { watchInitiative } from "../store/watch.mjs";
import { runPageAction } from "./actions.mjs";
import { gone, guarded, json, readJson, sse, } from "./http.mjs";
import { folderOf, resolveInitiativeDir } from "./initiative-dir.mjs";

/**
 * What the page server hands the handlers: the project root, the state folder, the key and port (read on every request so
 * a launcher can set them late) and a clock the queue routes use.
 */

/** The `?epic=` of a request, or null. */
const epicOf = (req) => new URL(req.url).searchParams.get("epic");

export function createHandlers(deps) {
  const route = (fn) => guarded(deps.auth, fn);

  return {
    /** One row per initiative of the project: its stage and when it last changed. A broken initiative still gets a row, an old-format one is listed but never loaded. */
    initiatives: route(async () => {
      const rows = await Promise.all((await listInitiatives(deps.project)).map(async (i) => {
        let stage = null;
        let title = i.slug;
        let changedAt = null;
        const old = await isOldFormat(i.dir);
        try {
          title = await readTitle(i.dir);
          if (!old) stage = initiativeStage(await loadSnapshot(i.dir));
          changedAt = await lastChange(i.dir);
        } catch {
          /* the row shows no state rather than failing the list */
        }
        return { slug: i.slug, title, stage, changedAt, old };
      }));
      return json(200, rows);
    }),

    snapshot: route(async (req, p) => json(200, await loadSnapshot(await folderOf(deps.project, p.slug ?? "", epicOf(req))))),

    brief: route(async (_req, p) => json(200, await readBrief(await folderOf(deps.project, p.slug ?? "", null)))),

    /** Runs one sign-off, view or delete action; any other name is a 404, so the page cannot write text or start an agent. */
    action: route(async (req, p) => {
      const dir = await folderOf(deps.project, p.slug ?? "", epicOf(req));
      const result = await runPageAction(dir, p.name ?? "", await readJson(req), {
        state: deps.state, now: () => (deps.now ?? Date.now)(),
      });
      return json(200, { ok: true, result: result ?? null });
    }),

    /**
     * Pushes "changed" when an initiative is added, or a file in any initiative changes, so the page's list stays current
     * (a new initiative comes from the writer, never from the page). The folder is made first, so a project that has no
     * initiative yet is watched too.
     */
    initiativesEvents: route(async (req) => {
      const base = sddflowDir(deps.project);
      await mkdir(base, { recursive: true });
      return sse(req, async (send, signal) => {
        const stop = watchInitiative(base, (external) => send(JSON.stringify({ type: "changed", external })));
        await gone(signal);
        stop();
      });
    }),

    events: route(async (req, p) => {
      const dir = await resolveInitiativeDir(deps.project, p.slug ?? "");
      return sse(req, async (send, signal) => {
        const stop = watchInitiative(dir, (external) => send(JSON.stringify({ type: "changed", external })));
        await gone(signal);
        stop();
      });
    }),
  };
}
