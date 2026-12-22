// Backend observation: log slices. Core keeps what
// names no technology: the slice mark, the source lookup, the
// grep filtering and the negative assert. Reading a source is a driver, one per
// source kind (`logSource.<kind>`), contributed by an adapter. A driver `logSource.<kind>` is an object:
//
//   read(reg, src, opts)         -> Promise<string>  the source's text
//   capture(reg, src, dir, opts) -> Promise<void>    writes <dir>/<src.service>.log
//
// `src` is what the registry returns for the service, plus `service`, on both
// objects passed to read() and capture(). `opts` reach the driver untouched.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { driver } from './ext.mjs';
import { REPO } from './paths.mjs';
import { Ko, Blocked } from './errors.mjs';
import { Ability, Interaction, Question, judge } from './screenplay.mjs';

// A stdout-style log source cannot be truncated between rows, so its slice is
// time-based: scenario() records the start of each attempt through
// markLogSlice(), and a driver reads it back with logSliceStart().
//
// The mark is pulled back by SLICE_MARGIN_MS because the timestamps a source
// compares against may come from another clock than this process's. A margin
// of a second can leak a previous row's last lines into this slice, which is
// harmless for evidence and for a positive logs() assert. The reverse error,
// losing this row's first lines, would make noLog() pass vacuously, so the
// margin errs this way.
const SLICE_MARGIN_MS = 1000;
let sliceStart = null;

export function markLogSlice(now = Date.now()) {
  sliceStart = new Date(now - SLICE_MARGIN_MS).toISOString();
  return sliceStart;
}

export const logSliceStart = () => sliceStart;

const sourceDriver = (src) => driver(`logSource.${src.kind}`);

export async function logs(reg, service, opts = {}) {
  const src = reg.logSource(service);
  const raw = await sourceDriver(src).read(reg, { ...src, service }, opts);
  const lines = String(raw).split('\n').filter(Boolean);
  const { grep = null } = opts;
  if (!grep) return lines;
  const re = grep instanceof RegExp ? grep : new RegExp(grep);
  return lines.filter(l => re.test(l));
}

// Why the source fails the negative assert, or null when no line matches.
async function whyLogged(reg, service, pattern, opts = {}) {
  const hits = await logs(reg, service, { ...opts, grep: pattern });
  if (hits.length === 0) return null;
  return `expected no log line matching ${pattern}, got ${hits.length}: ${hits[0].slice(0, 200)}`;
}

export async function noLog(reg, service, pattern, opts) {
  const why = await whyLogged(reg, service, pattern, opts);
  if (why) throw new Ko(why);
}

// The ability to read log sources. It carries the registry, so a script names
// only the source: `LogLines.of('api')` and `NoLogLine.in('api', /ERROR/)`.
export class ReadLogs extends Ability {
  static using(reg) { return new ReadLogs(reg); }

  constructor(reg) {
    super();
    this.reg = reg;
  }
}

export const LogLines = {
  of: (source, opts) => Question.about(`the log lines of ${source}`, actor => logs(ReadLogs.as(actor).reg, source, opts)),
};

export const NoLogLine = {
  in: (source, pattern, opts) => {
    const description = `check ${source} holds no log line matching ${pattern}`;
    return Interaction.where(description, async (actor) => {
      const why = await whyLogged(ReadLogs.as(actor).reg, source, pattern, opts);
      judge(why === null, () => description, () => why);
    });
  },
};

// Every registered log source's slice, written to <dir>/logs/<service>.log on
// a failing attempt, so a KO or BLOCKED row carries the server side of the
// story next to its other evidence without the script asking for it. Best
// effort per source: a source this run never started is recorded in
// _sources.txt and skipped, and one unreadable source never costs the others.
export async function captureLogs(reg, dir, opts = {}) {
  // Names first: a registry that cannot list its sources writes nothing.
  const names = reg.logSourceNames();
  const target = join(isAbsolute(dir) ? dir : join(REPO, dir), 'logs');
  mkdirSync(target, { recursive: true });
  const index = [];
  for (const service of names) {
    try {
      const src = reg.logSource(service);
      await sourceDriver(src).capture(reg, { ...src, service }, target, opts);
      const text = readFileSync(join(target, `${service}.log`), 'utf8');
      index.push(`${service}\t${text.split('\n').filter(Boolean).length} line(s)`);
    } catch (err) {
      index.push(`${service}\tskipped: ${String(err?.message ?? err).split('\n')[0].slice(0, 200)}`);
    }
  }
  writeFileSync(join(target, '_sources.txt'), `slice since ${sliceStart ?? '(unmarked)'}\n${index.join('\n')}\n`);
  return target;
}
