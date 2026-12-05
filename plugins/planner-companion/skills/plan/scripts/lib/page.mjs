// Renders the plan review page: state loading, diagram specs and the HTML. Everything is inlined
// (CSS, diagram CSS, client JS); the page makes no outbound request. Every source string is escaped.
import fs from 'node:fs';
import path from 'node:path';
import { buildIndex, CODE_RE } from './source.mjs';
import { renderDiagram } from './diagrams.mjs';
import { planPaths, readJson } from './store.mjs';
import { unanswered } from './queue.mjs';
import { missingHeader } from './changes.mjs';

const CSS = fs.readFileSync(new URL('../page/page.css', import.meta.url), 'utf8');
// The colour tokens (light and dark) at the head of page.css: the server's small pages use them too.
export const TOKEN_CSS = CSS.slice(0, CSS.indexOf('*{box-sizing'));
const CLIENT_JS = new URL('../page/client.js', import.meta.url);
const FIRST_RULES = 5;
const OPTIONAL_SLOTS = [['userSees', 'User sees'], ['names', 'Names'], ['dragsAlong', 'Drags along'], ['terms', 'Terms']];
const HEADER_LABELS = [['goal', 'Goal'], ['architecture', 'Architecture'], ['techStack', 'Tech stack']];
const NOTE_CODES = 5; // open decisions named next to the Create button before "and N more"

const live = list => (Array.isArray(list) ? list : []).filter(e => !e.removed);
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const num = id => Number(String(id).slice(1));

// A domain goes by one name everywhere (tab, tile, heading, Index): its id, as written (a slug such as
// "api" or "ui" must not be respelled). Its title, the question it answers, is written out under the heading.
const domainName = id => String(id);

// A decision is settled only when its state says so; anything else reads as open, which is what plan.md
// writes for it ("**Open.** Recommended: ...").
const isOpen = d => d?.state !== 'settled';

// "D2–D4" for a run of decision ids, "D2, D5" for a gap: the one phrasing for a set of decisions. Numbers
// decide adjacency, but the ids print as written ("D04" stays "D04").
function codeRuns(ids) {
  const byNum = new Map();
  for (const id of ids) if (!byNum.has(num(id))) byNum.set(num(id), String(id));
  const runs = [];
  for (const n of [...byNum.keys()].sort((a, b) => a - b)) {
    const last = runs[runs.length - 1];
    if (last && n === last.n + 1) { last.hi = byNum.get(n); last.n = n; } else runs.push({ lo: byNum.get(n), hi: byNum.get(n), n });
  }
  return runs;
}
const runsText = ids => codeRuns(ids).map(({ lo, hi }) => (lo === hi ? lo : `${lo}–${hi}`)).join(', ');
const decisionCount = (ids, link = code => code) => {
  const runs = codeRuns(ids).map(({ lo, hi }) => (lo === hi ? link(lo) : `${link(lo)}–${link(hi)}`)).join(', ');
  return `${ids.length} decision${ids.length === 1 ? '' : 's'}${runs ? ` · ${runs}` : ''}`;
};

/** The client script shipped next to the page, or '' until it exists. */
export function loadClientJs() {
  try { return fs.readFileSync(CLIENT_JS, 'utf8'); } catch { return ''; }
}

// The plan file as the user would find it: relative to the folder the server runs in, else absolute.
function displayPath(file) {
  const rel = path.relative(process.cwd(), file);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : file;
}

export function loadPageState(dir) {
  const p = planPaths(dir);
  return {
    planFile: displayPath(p.md),
    planDir: displayPath(dir),
    source: readJson(p.working),
    changes: readJson(p.changes),
    threads: readJson(p.threads),
    pending: unanswered(dir),
    hasReal: fs.existsSync(p.real),
  };
}

// One workflow node per live task (id t<n>), one edge per `after`.
function taskGraphRows(tasks) {
  const ids = new Set(tasks.map(t => t.id));
  const node = id => `t${num(id)}`;
  return [
    ...tasks.map(t => [node(t.id), `${t.id} ${t.title}`]),
    ...tasks.flatMap(t => (t.after || []).filter(a => ids.has(a)).map(a => [`${node(a)} > ${node(t.id)}`])),
  ];
}

export function pageDiagrams(source) {
  const specs = [];
  if (source.flow?.rows?.length) specs.push({ id: 'flow', type: 'sequence', title: source.flow.title, rows: source.flow.rows });
  for (const d of source.domains || []) {
    if (d.diagram?.rows?.length) specs.push({ ...d.diagram, id: `domain-${d.id}` });
  }
  if (source.entities?.rows?.length) specs.push({ id: 'entities', type: 'erd', title: source.entities.title, rows: source.entities.rows });
  const tasks = live(source.tasks);
  if (tasks.length) specs.push({ id: 'tasks', type: 'workflow', title: 'Task order', rows: taskGraphRows(tasks) });
  return specs;
}

// ---- context shared by the renderers -------------------------------------------------------

function makeContext(state, diagrams) {
  const { source } = state;
  const firstTouch = new Map();
  for (const change of state.changes.log) {
    for (const t of change.touched) if (!firstTouch.has(t.code)) firstTouch.set(t.code, t);
  }
  const domains = source.domains || [];
  return {
    source, diagrams, index: buildIndex(source), firstTouch, domains,
    flat: domains.length <= 1,
    threads: state.threads.threads,
    // An undo or update notice has no target: it marks no element.
    pendingTargets: new Set(state.pending.map(q => q.target).filter(t => typeof t === 'string')),
    pendingThreads: new Set(state.pending.map(q => q.thread).filter(Boolean)),
    placed: new Set(),
    tasks: live(source.tasks),
  };
}

const pendingAttr = (c, match) => ([...c.pendingTargets].some(match) ? ' data-pending' : '');

function codeLink(code, c, extraClass = '') {
  const entry = c.index.get(code);
  return `<a class="code${extraClass}" data-code="${code}" href="#${code}" title="${esc(`${code}: ${entry.title}`)}">${code}</a>`;
}

// Escape first, then link codes: a code is plain ASCII so escaping cannot split one.
const prose = (text, c) => esc(text).replace(CODE_RE, m => (c.index.has(m) ? codeLink(m, c) : m));
const codeList = (codes, c) => (codes || []).map(code => (c.index.has(code) ? codeLink(code, c) : esc(code))).join(' ');
const tabLink = (tab, label) => `<a data-tab-link="${esc(tab)}" href="#${esc(tab)}">${esc(label)}</a>`;

// An Ask button names what it asks about; the visible text stays "Ask". `stepOf` ties a button that sits
// outside its host (a step's row) to the host's target.
const askName = label => `Ask about ${String(label).replaceAll(' · ', ', ')}`;
const askButton = (label, stepOf = '') => `<button type="button" class="ask" aria-label="${esc(askName(label))}"${stepOf ? ` data-ask-for="${esc(stepOf)}"` : ''}>Ask</button>`;
const askAttrs = (c, target, label) => `data-ask-target="${esc(target)}" data-ask-label="${esc(label)}"${pendingAttr(c, t => t === target)}`;

// ---- threads -------------------------------------------------------------------------------

function threadHtml(t, c) {
  c.placed.add(t.id);
  const msgs = t.messages.map(m => `<div class="msg by-${esc(m.by)}"><span class="who">${m.by === 'claude' ? 'Claude' : 'You'}</span> ${prose(m.text, c)}</div>`).join('');
  const head = `data-thread="${esc(t.id)}" data-kind="${esc(t.kind)}" data-state="${esc(t.state)}"`;
  if (t.state !== 'open') {
    const first = t.messages[0]?.text ?? t.target;
    return `<details class="thread resolved" ${head}><summary>Resolved: ${esc(first.slice(0, 80))}</summary>${msgs}</details>`;
  }
  const suggested = t.messages.some(m => m.by === 'claude' && m.suggestChange);
  const toChange = t.kind === 'comment'
    ? `<button type="button" class="${suggested ? 'suggested' : ''}" data-action="to-change">Make this a change request</button>` : '';
  const waiting = c.pendingThreads.has(t.id) ? '<div class="wait">Waiting for Claude.</div>' : '';
  return `<div class="thread" tabindex="-1" ${head}><div class="tkind">${t.kind === 'change' ? 'Change request' : 'Comment'}</div>${msgs}${waiting}`
    + `<div class="tactions"><button type="button" data-action="resolve">Resolve</button>${toChange}</div></div>`;
}

const threadsWhere = (c, match) => {
  const found = c.threads.filter(t => !c.placed.has(t.id) && match(t.target));
  return found.length ? `<div class="notes">${found.map(t => threadHtml(t, c)).join('')}</div>` : '';
};
const threadsFor = (c, target) => threadsWhere(c, t => t === target);

// ---- diagrams ------------------------------------------------------------------------------

// The SVG keeps its drawn width as a floor on a phone (--dg-w, see page.css), so the figure scrolls
// instead of shrinking the text past reading. Its nodes are made operable by the client, which
// also replaces the img role that would hide them.
function diagramSvg(svg) {
  const width = /^<svg[^>]*\swidth="(\d+(?:\.\d+)?)"/.exec(svg)?.[1];
  return width ? svg.replace(/^<svg /, `<svg style="--dg-w:${width}px" `) : svg;
}

// The caption is dropped when the heading right above the figure already says the same thing.
function figure(id, title, c, above = '') {
  const result = c.diagrams[id];
  const mark = pendingAttr(c, t => t.startsWith(`node:${id}.`));
  const body = result?.ok
    ? `<div class="pl-diagram">${diagramSvg(result.svg)}</div>`
    : `<div class="diagram-error" role="alert">The ${esc(title || id)} diagram could not be drawn: ${esc(result?.error || 'not rendered')}</div>`;
  const caption = title && title.trim().toLowerCase() !== String(above).trim().toLowerCase() ? `<figcaption>${esc(title)}</figcaption>` : '';
  return `<figure class="diagram" data-diagram="${esc(id)}" aria-label="${esc(title || id)}"${mark}>${body}${caption}`
    + `${threadsWhere(c, t => t.startsWith(`node:${id}.`))}</figure>`;
}

// ---- cards ---------------------------------------------------------------------------------

function badges(el, c) {
  const changed = c.firstTouch.has(el.id) ? '<span class="changed">changed</span>' : '';
  const recheck = el.recheck ? '<span class="recheck">re-check</span>' : '';
  return changed + recheck;
}

function oldPick(d, c) {
  const before = c.firstTouch.get(d.id)?.before?.pick;
  if (!before || before === d.pick) return null;
  return (d.options || []).find(o => o.key === before) ?? { label: before };
}

function optionRow(d, o, c) {
  const open = isOpen(d);
  const picked = !open && o.key === d.pick;
  const recommended = o.key === d.recommended;
  const old = picked ? oldPick(d, c) : null;
  const button = open
    ? `<button type="button" class="pickbtn" data-pick="${d.id}" data-option="${esc(o.key)}" data-option-label="${esc(o.label)}" aria-label="${esc(`Pick ${o.label} for ${d.id}`)}">Pick</button>` : '';
  const tag = picked ? '<span class="tag">picked</span>' : open && recommended ? '<span class="suggest">Claude suggests</span>' : '';
  const was = old ? `<s class="old-pick">${esc(old.label)}</s> ` : '';
  const why = open && o.why ? `<div class="owhy">${prose(o.why, c)}</div>` : '';
  const kind = picked ? 'picked' : open ? 'open' : 'alt';
  const suggested = open && recommended ? ' data-suggested' : '';
  const label = `${d.id} · option ${o.key} · ${o.label}`;
  return `<div class="opt ${picked ? 'pick' : open ? '' : 'alt'}" data-opt-state="${kind}"${suggested} ${askAttrs(c, `option:${d.id}.${o.key}`, label)}>`
    + `<div class="olabel">${was}${esc(o.label)}${tag}</div>${why}${button}${askButton(label)}${threadsFor(c, `option:${d.id}.${o.key}`)}</div>`;
}

function slotBox(label, text, c, optional = false) {
  return `<div class="box${optional ? ' optional' : ''}"><div class="lbl">${label}</div><p>${prose(text, c)}</p></div>`;
}

function moreHtml(d, c) {
  const more = d.more || {};
  const parts = [];
  if (more.why) parts.push(`<div class="box"><div class="lbl">Why this decision exists</div><p>${prose(more.why, c)}</p></div>`);
  if (more.touches?.length) parts.push(`<div class="box"><div class="lbl">Touches</div><ul class="touches">${more.touches.map(t => `<li><code>${esc(t)}</code></li>`).join('')}</ul></div>`);
  if (more.related?.length) parts.push(`<div class="box"><div class="lbl">Related</div><p>${codeList(more.related, c)}</p></div>`);
  return parts.length ? `<details class="more"><summary>More context</summary>${parts.join('')}</details>` : '';
}

function decisionCard(d, c, level = 3) {
  const implementers = c.tasks.filter(t => (t.decisions || []).includes(d.id)).map(t => codeLink(t.id, c, ' chip'));
  const slots = d.slots || {};
  const shown = OPTIONAL_SLOTS.filter(([key]) => slots[key]);
  const hidden = OPTIONAL_SLOTS.filter(([key]) => !slots[key]).map(([, label]) => label);
  const nodes = (d.nodes || []).length ? ` data-nodes="${esc(d.nodes.join(' '))}"` : '';
  const why = !isOpen(d) ? `<p class="why">Why: ${prose(d.whyPick, c)}</p>` : '';
  const label = `${d.id} · ${d.title}`;
  return `<article class="card" id="${d.id}" tabindex="-1" data-state="${isOpen(d) ? 'open' : 'settled'}"${nodes} ${askAttrs(c, d.id, label)}>`
    + `<header><span class="did">${d.id}</span><h${level} class="ctitle">${prose(d.title, c)}</h${level}>${isOpen(d) ? '<span class="openmark">Open · pick one</span>' : ''}`
    + `${badges(d, c)}${implementers.join('')}${askButton(label)}</header>`
    + `<div class="box"><div class="lbl">Options</div>${(d.options || []).map(o => optionRow(d, o, c)).join('')}${why}</div>`
    + slotBox('At scale / if it fails', slots.scale, c) + slotBox('Data from', slots.dataFrom, c)
    + shown.map(([key, label]) => slotBox(label, slots[key], c, true)).join('')
    + (hidden.length ? `<div class="hidden-list">Left empty: ${hidden.join(', ')}</div>` : '')
    + moreHtml(d, c) + threadsFor(c, d.id) + '</article>';
}

// A step opens itself while a question about it is waiting or one of its threads is open.
const stepOpen = (c, target) => c.pendingTargets.has(target) || c.threads.some(th => th.target === target && th.state === 'open');

function stepHtml(t, s, n, c) {
  const target = `step:${t.id}.${n}`;
  const body = (s.body ? `<p>${prose(s.body, c)}</p>` : '')
    + (s.code ? `<pre><code>${esc(s.code.text)}</code></pre>` : '')
    + (s.run ? `<p class="srun">Run: <code>${esc(s.run)}</code></p>` : '')
    + (s.expect ? `<p class="sexpect">Expected: ${prose(s.expect, c)}</p>` : '');
  const label = `${t.id} · step ${n} · ${s.title}`;
  return `<div class="step-item"><details class="step" ${askAttrs(c, `step:${t.id}.${n}`, label)}${stepOpen(c, target) ? ' open' : ''}>`
    + `<summary><span class="snum">${n}</span> <span class="stitle">${prose(s.title, c)}</span></summary>`
    + `${body}${threadsFor(c, target)}</details>${askButton(label, target)}</div>`;
}

function stepsHtml(t, c) {
  const steps = t.steps || [];
  if (!steps.length) return '';
  const open = steps.some((s, i) => stepOpen(c, `step:${t.id}.${i + 1}`));
  return `<details class="steps"${open ? ' open' : ''}><summary>Steps (${steps.length})</summary>`
    + steps.map((s, i) => stepHtml(t, s, i + 1, c)).join('') + '</details>';
}

function taskCard(t, c, level = 3) {
  const files = [['Create', t.files?.create], ['Modify', t.files?.modify], ['Test', t.files?.test]].filter(([, list]) => list?.length);
  const detail = [
    ...files.map(([kind, list]) => `<div class="box"><div class="lbl">${kind}</div><ul class="touches">${list.map(f => `<li><code>${esc(f)}</code></li>`).join('')}</ul></div>`),
    t.interfaces?.consumes ? slotBox('Consumes', t.interfaces.consumes, c) : '',
    t.interfaces?.produces ? slotBox('Produces', t.interfaces.produces, c) : '',
  ].join('');
  const links = [['Implements', t.decisions], ['After', t.after]].filter(([, list]) => list?.length)
    .map(([label, list]) => `<span>${label} ${codeList(list, c)}</span>`).join(' · ');
  const label = `${t.id} · ${t.title}`;
  return `<article class="card task" id="${t.id}" tabindex="-1" data-nodes="t${num(t.id)}" ${askAttrs(c, t.id, label)}>`
    + `<header><span class="did">${t.id}</span><h${level} class="ctitle">${prose(t.title, c)}</h${level}>${badges(t, c)}${askButton(label)}</header>`
    + (links ? `<div class="meta">${links}</div>` : '')
    + (detail ? `<details class="more"><summary>Files and interfaces</summary>${detail}</details>` : '')
    + stepsHtml(t, c) + threadsFor(c, t.id) + '</article>';
}

function scenarioRow(s, c) {
  const label = `${s.id} · ${s.title}`;
  return `<div class="mini" id="${s.id}" tabindex="-1" ${askAttrs(c, s.id, label)}>`
    + `<span class="did">${s.id}</span><span class="t">${prose(s.title, c)}</span>${badges(s, c)}`
    + `<span class="p">${prose(s.expected, c)} ${codeList(s.tasks, c)}</span>${askButton(label)}${threadsFor(c, s.id)}</div>`;
}

// ---- panels --------------------------------------------------------------------------------

const decisionsOf = (c, domainId) => live(c.source.decisions).filter(d => (domainId === null ? !d.domain : d.domain === domainId));

function domainBody(d, c, level = 3, above = domainName(d.id)) {
  const checks = (d.checks || []).map((text, i) => `<li ${askAttrs(c, `check:${d.id}.${i + 1}`, `Check ${i + 1} · ${d.title}`)}>${prose(text, c)}${askButton(`Check ${i + 1} · ${d.title}`)}${threadsFor(c, `check:${d.id}.${i + 1}`)}</li>`).join('');
  const scenarios = live(c.source.scenarios).filter(s => s.domain === d.id);
  return (c.diagrams[`domain-${d.id}`] || d.diagram ? figure(`domain-${d.id}`, d.diagram?.title, c, above) : '')
    + `<div class="cards">${decisionsOf(c, d.id).map(x => decisionCard(x, c, level)).join('')}</div>`
    + (checks ? `<h3>What the review must check</h3><ol class="checks">${checks}</ol>` : '')
    + (scenarios.length ? `<h3>Scenarios</h3>${scenarios.map(s => scenarioRow(s, c)).join('')}` : '');
}

function domainPanel(d, c) {
  const ids = decisionsOf(c, d.id).map(x => x.id);
  return `<section data-tab-panel="${esc(d.id)}" hidden><h2>${esc(domainName(d.id))}</h2><div class="meta">${prose(d.title, c)} · ${decisionCount(ids)}</div>${domainBody(d, c)}</section>`;
}

function entitiesPanel(c) {
  const body = c.source.entities?.rows?.length ? figure('entities', c.source.entities.title, c, 'Entities') : '<p class="stubnote">This plan lists no entities.</p>';
  return `<section data-tab-panel="entities" hidden><h2>Entities</h2>${body}</section>`;
}

function indexPanel(c) {
  const order = { D: 0, T: 1, S: 2 };
  const rows = [...c.index.entries()].sort(([a], [b]) => order[a[0]] - order[b[0]] || num(a) - num(b)).map(([code, e]) => {
    const used = e.uses.map(u => (c.index.has(u) ? codeLink(u, c) : esc(u))).join(' ') || '<span class="muted">nowhere</span>';
    const link = codeLink(code, c);
    const where = tabLink(e.tab, e.tab === 'overview' ? 'Overview' : domainName(e.tab));
    const state = e.removed ? '<span class="muted">Removed</span>'
      : e.kind !== 'decision' ? '' : e.state === 'settled' ? '<span class="settledmark">Settled</span>' : '<span class="openmark">Open</span>';
    if (!e.removed) return `<tr><td>${link}</td><td>${prose(e.title, c)}</td><td>${state}</td><td>${where}</td><td>${used}</td></tr>`;
    const by = e.replacedBy.length ? ` replaced by ${codeList(e.replacedBy, c)}` : ' removed';
    return `<tr id="${code}" class="removed"><td><s>${link}</s></td><td><s>${esc(e.title)}</s>${by}</td><td>${state}</td><td>${where}</td><td>${used}</td></tr>`;
  });
  return `<section data-tab-panel="index" hidden><h2>Index</h2><div class="table-scroll" role="region" aria-label="Index of codes" tabindex="0"><table><tr><th>Code</th><th>Meaning</th><th>State</th><th>Defined in</th><th>Used in</th></tr>${rows.join('')}</table></div></section>`;
}

function summaryHtml(c) {
  const s = c.source;
  const lines = (s.summary || []).map((t, i) => `<li ${askAttrs(c, `summary:${i + 1}`, `Summary line ${i + 1}`)}>${prose(t, c)}${askButton(`Summary line ${i + 1}`)}${threadsFor(c, `summary:${i + 1}`)}</li>`);
  const first = (s.checkFirst || []).filter(code => c.index.has(code))
    .map(code => `${codeLink(code, c)} ${esc(c.index.get(code).title)}`);
  if (first.length) lines.push(`<li><b>Check first:</b> ${first.join('; ')}</li>`);
  const focus = (s.reviewFocus || []).map((f, i) => `<li ${askAttrs(c, `focus:${i + 1}`, `Review focus ${i + 1}`)}>${prose(f.text, c)} ${f.test && c.index.has(f.test) ? codeLink(f.test, c) : ''}${askButton(`Review focus ${i + 1}`)}${threadsFor(c, `focus:${i + 1}`)}</li>`);
  return `<ul class="lede">${lines.join('')}</ul>`
    + (focus.length ? `<details class="more"><summary>What the review must check (${focus.length})</summary><ol class="checks">${focus.join('')}</ol></details>` : '');
}

function flowHtml(c) {
  const flow = c.source.flow;
  if (!flow?.rows?.length) return '';
  const phases = flow.rows.filter(r => r[0] === 'phase').map(r => r[1]);
  const links = phases.map(name => {
    const domain = (flow.phaseDomains || {})[name];
    if (!c.domains.some(d => d.id === domain)) return `<span class="phase-link">${esc(name)}</span>`;
    const tab = c.flat ? 'overview' : domain;
    return `<a class="phase-link" data-tab-link="${esc(tab)}" href="#${esc(tab)}">${esc(name)}</a>`;
  });
  const heading = flow.title || 'How it runs, end to end';
  return `<h3>${esc(heading)}</h3>${figure('flow', flow.title, c, heading)}`
    + (links.length ? `<p class="phases">Decided in: ${links.join(' ')}</p>` : '');
}

function tilesHtml(c) {
  if (c.flat) return '';
  const tiles = c.domains.map(d => {
    const ds = decisionsOf(c, d.id);
    const open = ds.filter(isOpen).length;
    return `<div class="tile"><div class="name"><a data-tab-link="${esc(d.id)}" href="#${esc(d.id)}">${esc(domainName(d.id))}</a>${open ? `<span class="badge">${open} open</span>` : ''}</div>`
      + `<div class="q">${prose(d.title, c)}</div><div class="m">${decisionCount(ds.map(x => x.id), code => codeLink(code, c))}</div></div>`;
  });
  return tiles.length ? `<h3>Domains</h3><div class="tiles">${tiles.join('')}</div>` : '';
}

function rulesHtml(c) {
  const rules = (c.source.constraints || []).map((text, i) => `<li ${askAttrs(c, `rule:${i + 1}`, `Rule ${i + 1}`)}>${prose(text, c)}${askButton(`Rule ${i + 1}`)}${threadsFor(c, `rule:${i + 1}`)}</li>`);
  if (!rules.length) return '';
  const rest = rules.slice(FIRST_RULES);
  return `<h3>Rules for every task</h3><ol class="rules">${rules.slice(0, FIRST_RULES).join('')}</ol>`
    + (rest.length ? `<details class="more"><summary>${rest.length} more rule${rest.length === 1 ? '' : 's'}</summary><ol class="rules" start="${FIRST_RULES + 1}">${rest.join('')}</ol></details>` : '');
}

// The plan.md header fields that are written so far.
function planHeadHtml(c) {
  const rows = HEADER_LABELS.filter(([key]) => typeof c.source[key] === 'string' && c.source[key].trim())
    .map(([key, label]) => `<dt>${label}</dt><dd>${prose(c.source[key], c)}</dd>`);
  return rows.length ? `<dl class="plan-head">${rows.join('')}</dl>` : '';
}

function overviewPanel(c) {
  const s = c.source;
  const cross = decisionsOf(c, null);
  const flatDomain = c.flat && c.domains[0] ? `<h3>${prose(c.domains[0].title, c)}</h3>${domainBody(c.domains[0], c, 4, c.domains[0].title)}` : '';
  const open = live(s.decisions).filter(isOpen).length;
  const parts = [
    `<h2>Overview</h2><div class="meta">${live(s.decisions).length} decisions (${open} open) in ${c.domains.length} domain${c.domains.length === 1 ? '' : 's'} · ${c.tasks.length} tasks</div>`,
    planHeadHtml(c), summaryHtml(c), flowHtml(c), tilesHtml(c),
    cross.length ? `<h3>Decisions that cross domains</h3><div class="cards">${cross.map(d => decisionCard(d, c, 4)).join('')}</div>` : '',
    flatDomain, rulesHtml(c),
    c.tasks.length ? `<h3>Task order</h3>${figure('tasks', 'Task order', c, 'Task order')}<div class="cards">${c.tasks.map(t => taskCard(t, c, 4)).join('')}</div>` : '',
  ];
  const html = parts.join('');
  const stray = c.threads.filter(t => !c.placed.has(t.id));
  const other = stray.length ? `<h3>Other threads</h3><div class="other-threads">${stray.map(t => `<div class="where">On ${esc(t.target)}</div>${threadHtml(t, c)}`).join('')}</div>` : '';
  return `<section data-tab-panel="overview">${html}${other}</section>`;
}

// ---- chrome --------------------------------------------------------------------------------

function tabsHtml(c) {
  const tabs = [['overview', 'Overview', '']];
  if (!c.flat) {
    for (const d of c.domains) {
      const ds = decisionsOf(c, d.id).map(x => x.id);
      const range = ds.length ? ` <span class="sub">${runsText(ds)}</span>` : '';
      const open = decisionsOf(c, d.id).filter(isOpen).length;
      tabs.push([d.id, esc(domainName(d.id)), range + (open ? `<span class="badge">${open} open</span>` : '')]);
    }
  }
  tabs.push(['entities', 'Entities', ''], ['index', 'Index', '']);
  return `<nav class="tabs" aria-label="Plan sections">${tabs.map(([id, label, extra], i) => `<a data-tab="${esc(id)}" href="#${esc(id)}"${i === 0 ? ' class="on" aria-current="page"' : ''}>${label}${extra}</a>`).join('')}</nav>`;
}

function drawerHtml(state, c) {
  const log = [...state.changes.log].reverse();
  const rows = log.map(ch => {
    const codes = [...new Set(ch.touched.map(t => t.code))].map(code => (c.index.has(code) ? codeLink(code, c) : `<code>${esc(code)}</code>`)).join(' ');
    return `<li data-change="${esc(ch.id)}"><div><b>${prose(ch.summary, c)}</b> <time datetime="${esc(ch.at)}">${esc(ch.at.slice(0, 16).replace('T', ' '))} UTC</time></div>`
      + `<div class="touched">${codes}</div><button type="button" data-action="undo">Undo</button></li>`;
  });
  const empty = state.hasReal ? 'No changes since the real plan.' : 'No changes yet.';
  const body = rows.length ? `<ul class="changes">${rows.join('')}</ul>` : `<p class="stubnote">${empty}</p>`;
  const count = log.length ? ` <span class="badge">${log.length}</span>` : '';
  const last = '<div class="lastact" data-lastact role="group" aria-label="Last action"></div><div class="sr" data-announce role="status" aria-live="polite"></div>';
  return `${last}<details class="drawer"><summary>Changes${count}</summary>${body}</details>`;
}

// The Create/Update button is primary only once every decision is settled and the header is written;
// until then it is secondary, next to a note naming what is still open.
function createHtml(state, c) {
  const open = live(c.source.decisions).filter(isOpen).map(d => d.id);
  const missing = missingHeader(c.source);
  const label = state.hasReal ? 'Update the real plan' : 'Create the real plan';
  const named = open.slice(0, NOTE_CODES).map(code => codeLink(code, c)).join(', ')
    + (open.length > NOTE_CODES ? ` and ${open.length - NOTE_CODES} more` : '');
  const note = open.length ? `<p class="open-note">${open.length} open decision${open.length === 1 ? '' : 's'}: ${named}</p>`
    : missing.length ? '<p class="open-note">Claude hasn\'t written the plan header yet</p>' : '';
  const kind = open.length || missing.length ? 'secondary' : 'primary';
  return `<div class="create">${note}<button type="button" class="${kind}" data-action="update-real" data-plan-file="${esc(state.planFile || 'plan.md')}"`
    + ` data-open="${open.join(' ')}" data-missing="${missing.join(' ')}">${label}</button></div>`;
}

export function renderPage(state, diagrams, opts = {}) {
  const c = makeContext(state, diagrams);
  const panels = [
    ...(c.flat ? [] : c.domains.map(d => domainPanel(d, c))),
    entitiesPanel(c), indexPanel(c),
  ];
  const overview = overviewPanel(c);
  const css = [...new Set(Object.values(diagrams).filter(r => r?.ok).map(r => r.css))].join('\n');
  const js = (opts.clientJs || '').replace(/<\/script/gi, '<\\/script');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">`
    + `<title>${esc(c.source.title)}</title><style>${CSS}</style><style id="diagram-css">${css}</style></head><body data-plan-dir="${esc(state.planDir || path.dirname(state.planFile || ''))}">`
    + `<div class="wrap top"><div class="titlebar"><h1>${esc(c.source.title)}</h1>${createHtml(state, c)}</div>`
    + `${tabsHtml(c)}${drawerHtml(state, c)}</div><main class="wrap">${overview}${panels.join('')}</main>`
    + (js ? `<script>${js}</script>` : '') + '</body></html>';
}

/** The whole review page for a plan folder: state, every diagram (a failed one becomes an error box) and the HTML. */
export async function renderPlanPage(dir) {
  const state = loadPageState(dir);
  const diagrams = {};
  for (const spec of pageDiagrams(state.source)) diagrams[spec.id] = renderDiagram(spec);
  return renderPage(state, diagrams, { clientJs: loadClientJs() });
}
