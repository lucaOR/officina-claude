// The stub adapter's contribution module: the `stubs` and `stubs_internal` registry keys, the
// `stubInternal` accessor, the `stub` (request journal) and `stubFault` drivers, and the selftest
// probes. The levers live in stubs.mjs beside the ControlStubs ability. The keys of `drivers` equal
// the `drivers` array of adapter.json.
//
// A stub is any server that answers a control plane under `/__scn/`: `GET` and `DELETE`
// `/__scn/requests` for its journal, `POST` and `DELETE` `/__scn/fail` for its faults. Every call
// goes through the http adapter's `scnFetch`, so the adapter requires http.
import { Blocked } from './errors.mjs';
import { scnFetch } from './http.mjs';
import { stub, stubFault, ControlStubs } from './stubs.mjs';

export const name = 'stub';

const isMapping = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// --- environment ---

// Every actor in an attempt gets the ability to control the stubs.
export const environment = (scope, { reg, row }) => ControlStubs.using({ reg, row, scope });

// --- registry: stubs, stubs_internal ---

const urlMap = what => ({
  validate(value) {
    if (!isMapping(value)) return `must be a mapping of stub name to ${what}`;
    for (const [stub, url] of Object.entries(value)) {
      if (typeof url !== 'string' || url === '') return `${stub} must be a non-empty URL (${what})`;
    }
    return null;
  },
});

export const registry = {
  keys: {
    stubs: urlMap('the URL the harness reaches the stub at'),
    stubs_internal: urlMap('the URL the stub is reachable at from inside the stack'),
  },
  accessors: raw => ({
    // The in-stack address of a stub, for a fixture value the PRODUCT itself dereferences. It is a
    // separate accessor because the caller is not talking to the stub at all: it writes a string
    // into a fixture that some service fetches later. Anything the harness itself fetches keeps
    // using reg.raw.stubs[name], the address Node on the host can reach.
    stubInternal(stubName) {
      const url = raw?.stubs_internal?.[stubName];
      if (!url) {
        throw new Blocked(`unknown stub address: ${stubName} `
          + `(add infra.env_registry.stubs_internal.${stubName} with the URL the stub is reachable at `
          + 'from inside the stack)');
      }
      return url;
    },
  }),
};

export const drivers = { stub, stubFault };

// --- selftest ---

// Neither probe's path sits under `/__scn/`: that namespace is the control plane, matched before the
// journal sees a request, so a path under it would journal by accident today and stop doing so the
// day the control plane claims the whole namespace.
export const selftest = [
  {
    name: 'stub journal: records a request',
    needs: ['adapters.stub.selftest.name'],
    run: async (reg, cfg) => {
      const stubName = cfg.adapters.stub.selftest.name;
      const journal = stub(reg, stubName);
      const before = (await journal.requests()).length;
      await scnFetch(`${reg.raw.stubs[stubName]}/scn-selftest-ping`).catch(() => {});
      return (await journal.requests()).length > before;
    },
  },
  {
    // Clears in a `finally`: a fault this probe armed must never outlive it, because the next
    // scenario to touch that stub would fail in code that is not its own.
    name: 'stub fault: injects then clears',
    needs: ['adapters.stub.selftest.name'],
    run: async (reg, cfg) => {
      const stubName = cfg.adapters.stub.selftest.name;
      const base = reg.raw.stubs[stubName];
      const fault = stubFault(reg, stubName);
      try {
        await fault.fail({ path: '/scn-selftest-boom', status: 503, times: 1 });
        const hot = await scnFetch(`${base}/scn-selftest-boom`);
        await fault.clear();
        const cold = await scnFetch(`${base}/scn-selftest-boom`);
        return hot.status === 503 && cold.status !== 503;
      } finally {
        await fault.clear().catch(() => {});
      }
    },
  },
];
