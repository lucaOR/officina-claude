import { initiativeConfirmed, isCriterionItem, unknownCriteria } from "../core/model.mjs";
import { addFinding, closeFinding, FINDING_KINDS } from "../store/findings.mjs";
import { loadItems } from "../store/imports.mjs";
import { assignCodes, idOfRef } from "../core/codes.mjs";
import { labeller } from "../core/labels.mjs";
import { validateClusters } from "../core/clusters.mjs";
import { loadModel, mutateModel } from "../store/model.mjs";
import { loadSnapshot } from "../store/snapshot.mjs";
import { scopeOf } from "../store/scope.mjs";
import { listEpics } from "../store/epics.mjs";
import { readBrief } from "../store/brief.mjs";
import { appendMemlog } from "../store/memlog.mjs";
import { recordDecision } from "../store/decisions.mjs";
import { activeRequirementIds, proposeSpec, writeSpec } from "../store/requirements.mjs";
import { addTicketWithLinks } from "../store/ticketWithLinks.mjs";
import { recordUnknown } from "../store/tickets.mjs";
import { proposeEstimate } from "../store/time.mjs";
import { recordVerdict, verifyBatch } from "../store/verify.mjs";
import { bool, list, nullable, num, oneOf, opt, shape, str } from "../actions/check.mjs";
import { tool, } from "./tool.mjs";

/** `counters` holds what one run has filed so far; the writer loads it from the run record and saves it back, so the caps survive a rebuild of the tools. Omitted, a fresh one is used. */

/** Object inputs ignore keys they do not name. */
const STRIP = { strip: true };
const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const RULING_SHAPE = /^[PC][1-9]\d*:/;
const RESERVED = ["Decision:", "Deferred:", "Verified:", "Source conflict:", "Unknown:", "imported"];
const LOCKED = { ok: false, locked: true, error: "the initiative is not confirmed: confirm it before creating tickets or recording verdicts" };

const KIND_NAME = { C: "Criterion", T: "ticket", K: "check", R: "requirement" };
const BARE_CODE = /^([CTKR])[1-9][0-9]*$/;
const EPIC_CODE = /^(E[1-9][0-9]*)\.([CTKR])[1-9][0-9]*$/;

/**
 * The one code table agents work in, built from the snapshot: the same function that gives the UI and the prompt their labels
 * (loadSnapshot assigns codes the model has not stored yet, in memory). The prompt names Criteria by C<n> and tickets by the
 * label the board shows, so every tool takes those labels and answers in them. `toId` turns a code back into a stored id
 * (a code wins over an id that looks the same); `toTicket` does the same for a ticket id, where a ticket made from point P3
 * is shown as the point's code C3. A reference that matches nothing is returned as it is.
 *
 * In an epic every code the screens show is qualified (E1.C3, E1.T4, E1.K2, E1.R1), and both functions map those to stored ids and
 * throw on a bare code of any of those kinds or on a code of another epic; a tool turns the throw into `{ ok: false, error }`.
 * At the initiative `E1.C3` names an epic Criterion and is kept as `E1.<stored id>`; `epicRefs` holds those that exist.
 */
export async function codeTable(dir) {
  const s = await loadSnapshot(dir);
  const label = labeller(s);
  const epic = s.level === "epic" ? s.up?.epic.id : undefined;
  if (epic === undefined) {
    const epicIds = new Map(s.epics.flatMap((e) => e.criteria.map((c) => [c.code, `${e.id}.${c.id}`])));
    return {
      toId: (ref) => epicIds.get(ref) ?? idOfRef(ref, s.view.codeOf),
      toTicket: (ref) => s.tickets.find((t) => label(t.id) === ref)?.id ?? ref,
      show: label,
      epicRefs: new Set(epicIds.values()),
    };
  }
  const resolver = (ids, kind) => {
    const byLabel = new Map(ids.map((id) => [label(id), id]));
    return (ref) => {
      const known = byLabel.get(ref);
      if (known !== undefined) return known;
      const other = EPIC_CODE.exec(ref);
      if (other) {
        if (other[1] !== epic) throw new Error(`${ref} is not a ${kind ?? KIND_NAME[other[2]]} of ${epic}`);
        return ref;
      }
      const bare = BARE_CODE.exec(ref);
      if (bare) throw new Error(`name an epic ${kind ?? KIND_NAME[bare[1]]} as ${epic}.${ref}`);
      return ref;
    };
  };
  return {
    toId: resolver([...s.items.map((i) => i.id), ...s.tickets.map((t) => t.id), ...s.model.checks.map((c) => c.id), ...s.model.reqs.map((r) => r.id)]),
    toTicket: resolver(s.tickets.map((t) => t.id), "ticket"),
    show: label,
    epicRefs: new Set(),
  };
}

/** Read-only tools shared by the persona agents and the pages' agents. None of them writes. */
export function listItemsTool(initDir) {
  return tool("list_items", "List the imported items (points and criteria) with their state. Items are named by code.", shape({}, STRIP), async () => {
    const { show } = await codeTable(initDir);
    return { ok: true, items: (await loadItems(initDir)).map((i) => ({ ...i, id: show(i.id) })) };
  });
}
export function readModelTool(initDir) {
  return tool("readModel", "Read the model: links, requirement relations and checks. Read only.", shape({}, STRIP), async () => {
    const m = await loadModel(initDir);
    const { show } = await codeTable(initDir);
    return {
      ok: true,
      links: m.links.map((l) => ({ ...l, criterion: show(l.criterion) })),
      reqs: m.reqs.map((q) => ({ ...q, id: show(q.id), criterion: show(q.criterion) })),
      checks: m.checks.map((c) => ({ ...c, id: show(c.id), refs: c.refs.map(show) })),
    };
  });
}
/** The tool set of a persona agent: reading only. */
export const buildReadTools = (initDir) => [listItemsTool(initDir), readModelTool(initDir)];

const nextId = (prefix, ids) => {
  let max = 0;
  for (const x of ids) {
    const m = new RegExp(`^${prefix}([1-9][0-9]*)$`).exec(x);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${max + 1}`;
};
const text1 = str({ trim: true, min: 1, max: 500 });

export function buildTools(ctx) {
  const { initDir } = ctx;
  const approved = new Set(ctx.approvedSpecIds ?? []);
  /** Locked until the initiative is confirmed. It is read from disk on every call, so a change made mid-run counts. */
  const isLocked = async () => !initiativeConfirmed(await loadModel(scopeOf(initDir).initDir));
  /** A ticket whose Criterion changed after its confirmation is paused and takes no verdict. */
  const isTicketPaused = async (id) => {
    const s = await loadSnapshot(initDir);
    return s.view.paused.includes(id);
  };

  const proposeEst = tool(
    "propose_estimate", "Propose an estimate in hours for a ticket. It takes effect only when the user accepts it.",
    shape({ ticket: str({ min: 1 }), hours: num({ positive: true }), reason: opt(str()) }, STRIP),
    async (i) => {
      const { toTicket } = await codeTable(initDir);
      await proposeEstimate(initDir, { ticket: toTicket(i.ticket), hours: i.hours, by: "agent", reason: i.reason ?? "" });
      return { ok: true, accepted: false };
    },
  );

  // Tools are built per run, so this counts the findings one review has filed. The cap keeps a review from
  // questioning every sentence; it is checked and bumped after the last await, so parallel calls cannot slip past it.
  const MAX_FINDINGS_PER_RUN = 3;
  const counters = ctx.counters ?? { findings: 0, checks: 0 };
  const clarifier = [
    listItemsTool(initDir),
    tool("add_finding", `Record an open finding about the initiative Brief, at most ${MAX_FINDINGS_PER_RUN} per run. refs name where in the Brief: description, R<n> for a reference or N<n> for a note.`,
      shape({ kind: oneOf(FINDING_KINDS), text: str({ min: 1 }), refs: opt(list(str())) }, STRIP),
      async (i) => {
        const brief = await readBrief(initDir);
        const valid = (ref) => {
          if (ref === "description") return true;
          const m = /^([RN])([1-9]\d*)$/.exec(ref);
          return m !== null && Number(m[2]) <= (m[1] === "R" ? brief.references.length : brief.notes.length);
        };
        const bad = (i.refs ?? []).find((r) => !valid(r));
        if (bad !== undefined) return { ok: false, error: `no such ref "${bad}": use description, R<n> for a reference or N<n> for a note, within the Brief as it stands now` };
        if (counters.findings >= MAX_FINDINGS_PER_RUN) return { ok: false, error: `a review files at most ${MAX_FINDINGS_PER_RUN} findings and this run has filed ${counters.findings}: file no more` };
        counters.findings++;
        return { ok: true, finding: await addFinding(initDir, i) };
      }),
    tool("close_finding", "Close a finding with a reason.", shape({ id: str({ min: 1 }), reason: str({ min: 1 }) }, STRIP), async (i) => {
      await closeFinding(initDir, i.id, i.reason);
      return { ok: true };
    }),
    proposeEst,
  ];

  const spec = [
    tool("propose_spec", "Derive proposed requirement ids from the memlog. Read only.", shape({}, STRIP), async () => ({
      ok: true, proposal: await proposeSpec(initDir),
    })),
    tool("write_spec", "Write requirements the user approved in the run request.", shape({ ids: list(str({ min: 1 }), { min: 1 }) }, STRIP), async (i) => {
      const refused = i.ids.filter((id) => !approved.has(id));
      if (refused.length > 0) return { ok: false, error: `not approved by the user: ${refused.join(", ")}` };
      return { ok: true, written: await writeSpec(initDir, i.ids) };
    }),
    proposeEst,
  ];

  const tickets = [
    tool("add_ticket", "Add a ticket. criteria: the Criteria the ticket serves, by qualified code (E1.C3), as the screens show them; covers: the active requirement ids exactly as propose_spec lists them (R<n>, not qualified), only when the epic has requirements.",
      shape({
        title: str({ min: 1 }), type: oneOf(["story", "spike", "bug"]),
        description: opt(str()), verify: opt(str()), unknown: opt(str()),
        covers: opt(list(str())), criteria: opt(list(str({ min: 1 }))), after: opt(list(str())), hitl: opt(bool()),
        risk: opt(oneOf(["low", "medium", "high"])), companions: opt(list(str())),
      }, STRIP),
      async (i) => {
        if (await isLocked()) return LOCKED;
        const active = await activeRequirementIds(initDir);
        const bad = (i.covers ?? []).filter((c) => !active.has(c));
        if (bad.length > 0) return { ok: false, error: `covers refers to unknown or superseded requirement(s): ${bad.join(", ")}` };
        const { toTicket, toId } = await codeTable(initDir);
        const { criteria: asked = [], ...rest } = i;
        const ids = [...new Set(asked.map(toId))];
        // Every code is checked before anything is written, and the error names them as the agent gave them.
        const unknown = new Set(unknownCriteria(await loadSnapshot(initDir), ids));
        const missing = asked.filter((c) => unknown.has(toId(c)));
        if (missing.length > 0) return { ok: false, error: `criteria refers to unknown or removed Criterion(s): ${missing.join(", ")}` };
        const made = {
          ...rest,
          ...(i.after ? { after: i.after.map(toTicket) } : {}), ...(i.companions ? { companions: i.companions.map(toTicket) } : {}), description: i.description ?? "", verify: i.verify ?? "", unknown: i.unknown ?? "",
        };
        return { ok: true, id: await addTicketWithLinks(initDir, made, ids) };
      }),
    tool("record_unknown", "Record what is unknown about a ticket that has no unknown yet. Only the user changes or clears one.",
      shape({ id: str({ min: 1 }), unknown: text1 }, STRIP), async (i) => {
      if (await isLocked()) return LOCKED;
      await recordUnknown(initDir, (await codeTable(initDir)).toTicket(i.id), i.unknown);
      return { ok: true };
    }),
    proposeEst,
  ];

  const verify = [
    tool("list_unverified", "List ids of items still unverified, in the order to check them.", shape({ n: opt(num({ int: true, positive: true })) }, STRIP), async (i) => {
      const ids = await verifyBatch(initDir, i.n ?? 10);
      const items = await loadItems(initDir);
      const { show } = await codeTable(initDir);
      return { ok: true, items: ids.map((id) => items.find((x) => x.id === id)).filter((x) => x !== undefined).map((x) => ({ ...x, id: show(x.id) })) };
    }),
    tool("record_verdict", "Record a verdict for an item with file:line evidence.",
      shape({ id: str({ min: 1 }), verdict: oneOf(["confirmed", "contradicted", "unknowable"]), evidence: opt(str()) }, STRIP),
      async (i) => {
        if (await isLocked()) return LOCKED;
        const id = (await codeTable(initDir)).toId(i.id);
        if (await isTicketPaused(id)) return { ok: false, error: `${i.id} is paused: its Criterion changed since it was confirmed, so only the user can resume it` };
        await recordVerdict(initDir, id, i.verdict, i.evidence ?? "");
        return { ok: true };
      }),
    proposeEst,
  ];

  const replan = [
    tool("record_decision", "Record a dated decision, optionally against a ticket.",
      shape({ text: str({ min: 1 }), date: opt(str()), ticketId: opt(str()) }, STRIP),
      async (i) => {
        if (RULING_SHAPE.test(i.text.trim())) return { ok: false, error: "a decision text must not look like a ruling (C5: ...): only the user rules on a criterion" };
        return { ok: true, id: await recordDecision(initDir, i.text, i.date ?? today(), { ticketId: i.ticketId ? (await codeTable(initDir)).toTicket(i.ticketId) : undefined }) };
      }),
    tool("append_memlog", "Append an entry to the append-only log.",
      shape({
        type: oneOf(["constraint", "requirement", "assumption", "question", "direction", "note", "event"]),
        text: str({ min: 1 }), source: str({ min: 1 }), date: opt(str()), supersedes: opt(nullable(str())),
      }, STRIP),
      async (i) => {
        const text = i.text.trim();
        if (RESERVED.some((p) => text.startsWith(p))) return { ok: false, error: `text must not start with a reserved prefix (${RESERVED.join(" ")}): the app writes those` };
        return { ok: true, entry: await appendMemlog(initDir, { type: i.type, text: i.text, source: i.source, date: i.date ?? today(), supersedes: i.supersedes ?? null }) };
      }),
    proposeEst,
  ];

  /**
   * Proposal tools for the model. They check the named ids against the saved items and tickets, write under the
   * initiative lock, and let a model.toml error reach the agent as `{ ok: false, error }`. None confirms anything.
   */
  const write = async (
    check,
    fn,
  ) => {
    const s = await loadSnapshot(initDir);
    const criteria = s.items.filter(isCriterionItem).map((i) => i.id);
    const bad = check(new Set(criteria), new Set(s.tickets.map((t) => t.id)));
    if (bad) return { ok: false, error: bad };
    let out;
    await mutateModel(initDir, (m) => {
      m.codes = assignCodes(criteria, m.codes);
      out = fn(m);
    });
    return out;
  };
  const readModel = readModelTool(initDir);
  // Like the clarifier's cap: tools are built per run, so this counts one run's new checks. It is checked and
  // bumped inside the model write, which runs under the initiative lock, so parallel calls cannot slip past it.
  const MAX_CHECKS_PER_RUN = 3;
  const addCheck = tool("addCheck", `Record an open check finding (a hole, a conflict or not-enough), at most ${MAX_CHECKS_PER_RUN} per run. It only proposes; resolveCheck or the user closes it once answered.`,
    shape({ kind: oneOf(["hole", "conflict", "not-enough"]), text: text1, refs: list(str({ min: 1 }), { max: 20 }) }, STRIP),
    async (i) => {
      const { toId, epicRefs } = await codeTable(initDir);
      const refs = i.refs.map(toId);
      return write(
        (c, t) => {
          const bad = i.refs.filter((_r, n) => !c.has(refs[n]) && !t.has(refs[n]) && !epicRefs.has(refs[n]));
          return bad.length ? `unknown ref(s): ${bad.join(", ")}` : null;
        },
        (m) => {
          if (counters.checks >= MAX_CHECKS_PER_RUN) return { ok: false, error: `a run files at most ${MAX_CHECKS_PER_RUN} checks and this run has filed ${counters.checks}: file no more` };
          counters.checks++;
          const id = nextId("K", m.checks.map((c) => c.id));
          m.checks.push({ id, kind: i.kind, text: i.text, refs, status: "open", closedReason: "" });
          return { ok: true, id };
        },
      );
    });
  const resolveCheck = tool("resolveCheck", "Close an open check that the Criteria now answer, with a reason that says where the answer is. The stored reason is marked as the checker's.",
    shape({ id: str({ min: 1 }), reason: text1 }, STRIP),
    async (i) => {
      const id = (await codeTable(initDir)).toId(i.id);
      return write(
        () => null,
        (m) => {
          const c = m.checks.find((x) => x.id === id);
          if (!c) return { ok: false, error: `no such check ${i.id}` };
          if (c.status === "closed") return { ok: false, error: `check ${i.id} is already closed` };
          c.status = "closed";
          c.closedReason = `checker: ${i.reason}`;
          return { ok: true };
        },
      );
    });
  const proposeRequirement = tool("proposeRequirement", "Propose a requirement relation to a Criterion: it implements it or contradicts it.",
    shape({ criterion: str({ min: 1 }), relation: oneOf(["implements", "contradicts"]), text: text1 }, STRIP),
    async (i) => {
      const crit = (await codeTable(initDir)).toId(i.criterion);
      return write(
        (c) => (c.has(crit) ? null : `unknown Criterion ${i.criterion}`),
        (m) => {
          const id = nextId("Q", m.reqs.map((r) => r.id));
          m.reqs.push({ id, criterion: crit, relation: i.relation, text: i.text });
          return { ok: true, id };
        },
      );
    });
  spec.push(proposeRequirement);
  /** Checks a grouping and hands it back; it writes nothing. The runClustering action applies the last accepted one. */
  const proposeAreas = tool("proposeAreas", "Propose the grouping of every Criterion into named areas. It is checked and not written here; the user's action applies it.",
    shape({ areas: list(shape({ name: text1, criteria: list(str({ min: 1 }), { max: 500 }) }, STRIP), { min: 1, max: 100 }) }, STRIP),
    async (i) => {
      const s = await loadSnapshot(initDir);
      const ids = s.items.filter(isCriterionItem).map((x) => x.id);
      const { toId, show } = await codeTable(initDir);
      const r = validateClusters({ areas: i.areas.map((a) => ({ name: a.name, criteria: a.criteria.map(toId) })) }, ids, show);
      return r.ok ? { ok: true, areas: r.areas.length } : { ok: false, error: r.error };
    });
  /** Checks a set of Criteria for one ticket and hands it back; it writes nothing. The linkCriteria action writes the links. */
  const proposeLinks = tool("proposeLinks", "Propose the Criteria this ticket serves, by code. It is checked and not written here; the app writes the links.",
    shape({ criteria: list(str({ min: 1 }), { max: 500 }) }, STRIP),
    async (i) => {
      const { toId } = await codeTable(initDir);
      const ids = [...new Set(i.criteria.map(toId))];
      const unknown = new Set(unknownCriteria(await loadSnapshot(initDir), ids));
      const missing = i.criteria.filter((c) => unknown.has(toId(c)));
      if (missing.length > 0) return { ok: false, error: `unknown Criterion ${missing.join(", ")}` };
      return { ok: true, criteria: ids.length };
    });

  /** Checks the proposals the splitter makes for one Criterion and hands them back; it writes nothing. The proposeSplit action returns the last accepted set and acceptSplit writes one. */
  const proposeEpicCriteria = tool("proposeEpicCriteria", "Propose epic Criteria for the Criterion in view. Each names an existing epic (epic) or the title of a new one (newEpic), never both. It is checked and not written here; the user accepts each proposal.",
    shape({ criteria: list(shape({
      text: str({ trim: true, min: 1, max: 500, oneLine: true }),
      epic: nullable(str({ min: 1 })),
      newEpic: nullable(text1),
    }, STRIP), { min: 1, max: 50 }) }, STRIP),
    async (i) => {
      const known = new Set((await listEpics(scopeOf(initDir).initDir)).map((e) => e.id));
      for (const c of i.criteria) {
        if (c.epic !== null && c.newEpic !== null) return { ok: false, error: "give epic or newEpic, not both" };
        if (c.epic === null && c.newEpic === null) return { ok: false, error: "give epic or newEpic" };
        if (c.epic !== null && !known.has(c.epic)) return { ok: false, error: `unknown epic ${c.epic}` };
      }
      return { ok: true, proposals: i.criteria.length };
    });

  return { clarifier, spec, tickets, verify, replan, checker: [addCheck, resolveCheck, readModel], splitter: [proposeEpicCriteria, readModel], clusterer: [proposeAreas, readModel], linker: [proposeLinks, readModel] };
}
