import { withInitiativeLock } from "./fsx.mjs";
import { readItems, rewriteItems } from "./imports.mjs";
import { appendMemlog } from "./memlog.mjs";
import { getStatus, markStatus } from "./status.mjs";
import { loadTickets, setUnknown } from "./tickets.mjs";

const VERDICTS = ["confirmed", "contradicted", "unknowable"];
const EVIDENCE = /^[^\s:]+:([1-9][0-9]*)(?:-([1-9][0-9]*))?$/;

const today = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const note = (initDir, text, source) =>
  appendMemlog(initDir, { type: "note", date: today(), source, supersedes: null, text });

/** Ids of the items still imported-unverified: open or in-progress points and criteria in file order, then done points newest first. */
export async function verifyBatch(initDir, n) {
  if (!Number.isInteger(n) || n < 1) throw new Error("n must be a positive integer");
  const cand = (await readItems(initDir)).filter((i) => i.state === "imported-unverified");
  const first = cand.filter((i) => i.kind === "criterion" || i.status !== "done");
  const done = cand.filter((i) => i.kind === "point" && i.status === "done");
  done.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)); // stable: ties keep import order
  return [...first, ...done].slice(0, n).map((i) => i.id);
}

/**
 * Checks everything cheap before the first write, then writes the memlog and ticket effects
 * and imports.toml last. Not transactional: a failure midway can leave effects without the
 * state change, so a retry may repeat a note.
 */
export function recordVerdict(initDir, id, verdict, evidence = "") {
  return withInitiativeLock(initDir, async () => {
    const item = (await readItems(initDir)).find((i) => i.id === id);
    if (!item) throw new Error("unknown id");
    if (!VERDICTS.includes(verdict)) throw new Error("verdict must be confirmed, contradicted or unknowable");
    if (item.state !== "imported-unverified") throw new Error("item was already verified");
    if (typeof evidence !== "string") throw new Error("evidence must be file:line or file:line-line");
    const bad = new Error("evidence must be file:line or file:line-line (required unless the verdict is unknowable)");
    if (evidence) {
      const m = EVIDENCE.exec(evidence);
      if (!m || (m[2] !== undefined && Number(m[2]) < Number(m[1]))) throw bad;
    } else if (verdict !== "unknowable") throw bad;
    if (item.kind === "point") {
      if (!(await loadTickets(initDir)).some((t) => t.id === id)) throw new Error("point has no ticket row");
      if (verdict === "confirmed" && item.status === "done") await getStatus(initDir, id); // throws "plan" if mark would
    }
    await apply(initDir, item, verdict, evidence);
  });
}

async function apply(initDir, item, verdict, evidence) {
  const { id, source } = item;
  const point = item.kind === "point";
  if (verdict === "confirmed") {
    await note(initDir, `Verified: ${id} at ${evidence}`, source);
    if (point) {
      if (item.status === "done") await markStatus(initDir, id, "built", "agent");
      await setUnknown(initDir, id, "");
    } else {
      await appendMemlog(initDir, { type: "requirement", date: item.date, source, supersedes: null, text: item.text });
    }
  } else if (verdict === "contradicted") {
    await note(initDir, `Source conflict: ${id} contradicted at ${evidence}`, source);
    if (point) await setUnknown(initDir, id, `Source conflict: contradicted at ${evidence}`);
  } else {
    await note(initDir, `Unknown: ${id} cannot be settled from the code${evidence ? ` (${evidence})` : ""}`, source);
    if (point) await setUnknown(initDir, id, "Unknown: cannot be settled from the code");
  }
  await rewriteItems(initDir, (all) => all.map((i) => (i.id === id ? { ...i, state: verdict, evidence } : i)));
}

async function openCriterion(initDir, id) {
  const item = (await readItems(initDir)).find((i) => i.id === id);
  if (!item) throw new Error(`unknown id: ${id}`);
  if (item.kind !== "criterion") throw new Error(`${id} is not a criterion`);
  if (item.state !== "contradicted" && item.state !== "unknowable") {
    throw new Error(`${id} is not open (state ${item.state}); only contradicted or unknowable criteria can be decided or deferred`);
  }
  return item;
}

/** Record a ruling in the memlog only; the item state stays as it is. */
export function decide(initDir, id, ruling) {
  return withInitiativeLock(initDir, async () => {
    if (typeof ruling !== "string" || !ruling.trim()) throw new Error("text: the ruling sentence is empty");
    const item = await openCriterion(initDir, id);
    await appendMemlog(initDir, {
      type: "decision", date: today(), source: item.source, supersedes: null, text: `Decision: ${id}: ${ruling}`,
    });
  });
}

/** Record that the ruling was put off; the item state stays as it is. */
export function defer(initDir, id) {
  return withInitiativeLock(initDir, async () => {
    const item = await openCriterion(initDir, id);
    await note(initDir, `Deferred: ${id}`, item.source);
  });
}
