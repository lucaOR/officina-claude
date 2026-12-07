// The stub adapter's levers and its ControlStubs ability. A stub is any server that answers a control
// plane under `/__scn/`: `GET` and `DELETE` `/__scn/requests` for its journal, `POST` and `DELETE`
// `/__scn/fail` for its faults. Every call goes through the http adapter's `scnFetch`, so the
// adapter requires http.
import { Blocked } from './errors.mjs';
import { scnFetch } from './http.mjs';
import { Ability, Interaction, Question, leverContext, drainCleanups } from './screenplay.mjs';

// --- stub: the request journal ---

// The request journal of one stub.

export function stub(reg, stubName) {
  const base = reg.raw.stubs?.[stubName];
  if (!base) throw new Blocked(`unknown stub: ${stubName} (add infra.env_registry.stubs.${stubName})`);
  return {
    async requests() {
      const res = await scnFetch(`${base}/__scn/requests`);
      if (!res.ok) {
        throw new Blocked(
          `stub ${stubName} journal returned ${res.status} — its __scn control plane is not `
          + `answering at ${base}/__scn/requests`,
        );
      }
      return res.json();
    },
    // A script that pushes its own requests against a stub needs to start from an empty journal.
    // The journal has no per-scenario reset of its own, so an entry left by an earlier solo
    // rehearsal would otherwise let a later find()-style assert match the wrong run's request.
    async clear() {
      const res = await scnFetch(`${base}/__scn/requests`, { method: 'DELETE' });
      if (!res.ok) {
        throw new Blocked(
          `stub ${stubName} journal clear returned ${res.status} — its __scn control plane is not `
          + `answering DELETE ${base}/__scn/requests`,
        );
      }
    },
  };
}

// --- stubFault ---

export function stubFault(reg, stubName) {
  const base = reg.raw.stubs?.[stubName];
  if (!base) throw new Blocked(`unknown stub: ${stubName}`);
  return {
    async fail({ path, status = 500, times = Infinity }) {
      const res = await scnFetch(`${base}/__scn/fail`, {
        method: 'POST',
        body: JSON.stringify({ path, status, times: times === Infinity ? null : times }),
      });
      if (!res.ok) throw new Blocked(`stub ${stubName} fault injection returned ${res.status}`);
    },
    // Symmetric with fail(): a silently failed clear leaves a fault live for the NEXT scenario,
    // which then fails in code that is not its own, so a bad response is never swallowed.
    async clear() {
      const res = await scnFetch(`${base}/__scn/fail`, { method: 'DELETE' });
      if (!res.ok) throw new Blocked(`stub ${stubName} fault clear returned ${res.status}`);
    },
  };
}


// --- the Screenplay surface ---

// The ability to read and control the stubs. The Stage builds one per scope per attempt and gives it
// to every actor with that scope. It holds a private lever context, so a fault an actor arms is
// cleared when the ability is discarded, in reverse order, however the script ended.
export class ControlStubs extends Ability {
  static adapter = 'stub';

  static using({ reg, row }) { return new ControlStubs(reg, row); }

  #ctx;

  constructor(reg, row) {
    super();
    this.reg = reg;
    this.#ctx = leverContext({ epic: reg?.epic, id: row?.id });
  }

  // Keeps the undo of a fault until the ability is discarded.
  undoOnDiscard(undo) { this.#ctx.cleanups.push(undo); }

  async discard() { await drainCleanups(this.#ctx); }
}

export const StubRequests = {
  of: name => Question.about(`the requests the ${name} stub received`,
    actor => stub(ControlStubs.as(actor).reg, name).requests()),
};

export const ClearStub = {
  named: name => Interaction.where(`clear the journal of the ${name} stub`,
    actor => stub(ControlStubs.as(actor).reg, name).clear()),
};

// `FailStub.named(name).with({ path, status, times })`. The undo is registered before the fault is
// armed, so a fault that was half applied is still cleared.
export const FailStub = {
  named: name => ({
    with: ({ path, status, times }) => Interaction.where(`fail ${path} on the ${name} stub`, async (actor) => {
      const stubs = ControlStubs.as(actor);
      const fault = stubFault(stubs.reg, name);
      stubs.undoOnDiscard(() => fault.clear());
      await fault.fail({ path, status, times });
    }),
  }),
};
