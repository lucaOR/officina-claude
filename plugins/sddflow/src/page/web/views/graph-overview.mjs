import { CRITERION_STROKE, INITIATIVE_ID, initiativeTitle, LABEL_LINE, overviewLayout, wedgeLabel, wedgePath } from "../../../core/overview-layout.mjs";
import { html, raw } from "../html.mjs";
import { dimmedBy } from "../logic/graph-state.mjs";
import { codeOf, criteriaOf, epicCriterionHref, epicRequirementsHref } from "../logic/helpers.mjs";
import { hrefFor } from "../router.mjs";
import { graphFrame, ringOfState } from "./graph-parts.mjs";
import { RING, renderLegend } from "./graph-legend.mjs";

const KIND_NAME = { initiative: "initiative", epic: "epic", criterion: "Criterion", "epic-criterion": "epic Criterion", ticket: "ticket" };
const edgeKey = (from, to) => `${from}>${to}`;

/** The text of a line of markdown without its marks: links keep their text, emphasis, code and heading marks go. */
const plain = (line) => line.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>~]/g, "").trim();

/** The first non-empty line of the brief description, as plain text and cut to fit a tooltip. */
function firstLine(text) {
  const line = text.split("\n").map(plain).find((l) => l !== "") ?? "";
  return line.length > 100 ? `${line.slice(0, 100)}...` : line;
}

/**
 * What each node shows, read from the snapshot: initiative Criteria by code, epic Criteria by their qualified code (`E1.C3`), never
 * raw item ids. An epic Criterion hangs from every initiative Criterion it refines; one that refines none the snapshot holds hangs
 * from the initiative and is drawn in the tray.
 */
function describe(slug, s) {
  const info = new Map();
  const areaOf = new Map();
  const criteria = criteriaOf(s);
  const idToCode = new Map(criteria.map((c) => [c.id, codeOf(s, c.id)]));
  for (const a of s.model.areas) for (const id of a.criteria) if (idToCode.has(id)) areaOf.set(idToCode.get(id), a.name);
  const title = s.title.trim() || "Initiative";
  const lead = firstLine(s.brief.description);
  info.set(INITIATIVE_ID, {
    label: title, kind: "initiative", parents: [], href: hrefFor({ slug, view: "initiative" }),
    ring: { colour: s.view.gates.criteriaGreen && criteria.length > 0 ? RING.ok : RING.none },
    tip: [title, ...(lead === "" ? [] : [lead]), `${criteria.length} Criteria`, `${s.epics.length} epics`],
  });
  for (const c of criteria) {
    const code = idToCode.get(c.id);
    const state = s.view.states[c.id] ?? "draft";
    info.set(code, {
      label: code, kind: "criterion", ring: ringOfState(state), parents: [INITIATIVE_ID], href: hrefFor({ slug, view: "criterion", code }),
      tip: [`${code} · Criterion`, `State: ${state}`, ...(areaOf.has(code) ? [`Area: ${areaOf.get(code)}`] : [])],
    });
  }
  const epicCriteria = [];
  for (const e of s.epics) {
    for (const c of e.criteria) {
      const refined = [...new Set(c.refines.map((r) => idToCode.get(r)).filter((x) => x !== undefined))];
      epicCriteria.push({ id: c.code, criteria: refined });
      info.set(c.code, {
        label: c.code, kind: "epic-criterion", ring: ringOfState(c.state), parents: refined.length > 0 ? refined : [INITIATIVE_ID], href: epicCriterionHref(slug, c.code),
        tip: [`${c.code} · epic Criterion`, `State: ${c.state}`, refined.length > 0 ? `Refines ${refined.join(", ")}` : "Refines no Criterion here"],
      });
    }
  }
  return { info, areaOf, epicCriteria };
}

const BUTTONS = [{ zoom: "in", y: 486, text: "+", name: "Zoom in" }, { zoom: "out", y: 520, text: "−", name: "Zoom out" }, { zoom: "reset", y: 554, text: "⤢", name: "Reset view" }];

/**
 * The radial overview: the initiative, its Criteria by area, and the epic Criteria refining them. `hidden` holds the nodes whose
 * leaves are collapsed, `focus` the key of the focused line, `selected` the node the bar below names, `search` the text that dims
 * every node whose label does not hold it. They are keyed by node and line id, so a refreshed snapshot redraws the same picture.
 */
export function renderOverview(d) {
  return drawGraph(d, overviewModel(d));
}

/** What the overview draws, read from the initiative snapshot: the node info and the input of `overviewLayout`. */
function overviewModel(d) {
  const slug = d.route.slug;
  const { info, areaOf, epicCriteria } = describe(slug, d.snapshot);
  const layoutInput = { criteria: criteriaOf(d.snapshot).map((c) => { const code = codeOf(d.snapshot, c.id); return { code, area: areaOf.get(code) ?? "" }; }), epicCriteria };
  return { info, layoutInput, ariaLabel: "Overview graph", zoomKey: `${slug}/graph` };
}

/**
 * Draws a radial graph from a model: `info` holds each node's label, kind, ring, parents, href and tooltip (the centre is keyed `INITIATIVE_ID`),
 * `layoutInput` is what `overviewLayout` takes, `sizes` and `trayLabel` are optional legend and tray texts, `ariaLabel` names the picture and `zoomKey` keys its zoom state.
 */
export function drawGraph(d, model) {
  const slug = d.route.slug;
  const { info, ariaLabel, zoomKey } = model;
  const layout = overviewLayout(model.layoutInput);
  const title = initiativeTitle((info.get(INITIATIVE_ID)).label, layout);
  const pos = new Map(layout.nodes.map((n) => [n.id, n]));
  const visible = (id) => id === INITIATIVE_ID || (info.get(id)?.parents ?? []).some((p) => p !== id && visible(p) && !d.hidden.has(p));
  const kids = (id) => layout.edges.filter((e) => e.from === id).map((e) => e.to);
  const sel = d.selected === null ? undefined : info.get(d.selected);
  const shown = layout.edges.filter((e) => !e.tray && visible(e.from) && visible(e.to) && !d.hidden.has(e.from));

  const drawEdge = (e) => {
    const a = pos.get(e.from);
    const b = pos.get(e.to);
    const key = edgeKey(e.from, e.to);
    const focused = d.focus === key;
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const [x1, y1, x2, y2] = [a.x + ux * (a.r + 2), a.y + uy * (a.r + 2), b.x - ux * (b.r + 2), b.y - uy * (b.r + 2)];
    return html`<g class="graph-hit" data-edge="${key}" ${focused ? raw("data-edge-focused") : ""} role="button" tabindex="0" aria-label="Line ${e.from === INITIATIVE_ID ? (model.info.get(INITIATIVE_ID)?.kind === "epic" ? model.info.get(INITIATIVE_ID).label : "initiative") : e.from} to ${e.to}" aria-pressed="${focused}">
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="transparent" stroke-width="12"></line>
      <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${focused ? "var(--focus)" : "var(--border-strong)"}" stroke-width="1" ${focused ? "" : raw('stroke-dasharray="4 5"')}></line></g>`;
  };

  const drawNode = (n) => {
    const i = info.get(n.id);
    const sw = n.kind === "initiative" ? 3 : n.kind === "criterion" ? CRITERION_STROKE : 2;
    const behind = kids(n.id).filter((k) => !visible(k)).length;
    const dot = n.r < 14;
    const br = Math.min(9, Math.max(5, n.r));
    const dim = dimmedBy(d.search, i.label);
    const away = Math.hypot(n.x - 450, n.y - 300) || 1;
    const inside = dot ? html`<circle data-hit cx="${n.x}" cy="${n.y}" r="${Math.max(n.r, 10)}" fill="transparent"></circle>
      <text class="dot-label" data-dot-label x="${n.x + (n.x - 450) / away * (n.r + 10)}" y="${n.y + (n.y - 300) / away * (n.r + 10) + 4}" text-anchor="middle" fill="var(--text)" font-size="12" font-weight="600" pointer-events="none">${i.label}</text>`
      : n.kind === "initiative" ? html`<text data-initiative-title text-anchor="middle" fill="var(--text)" font-size="13" font-weight="600" pointer-events="none">${title.map((t) => html`<tspan x="${t.x}" y="${t.y}">${t.text}</tspan>`)}</text>`
      : html`<text x="${n.x}" y="${n.y + 4}" text-anchor="middle" fill="var(--text)" font-size="${n.kind === "criterion" ? 12 : 10}" font-weight="600">${i.label}</text>`;
    return html`<g class="graph-node graph-hit" data-node="${n.id}" data-open="${i.href}" ${d.selected === n.id ? raw("data-selected") : ""} role="button" tabindex="0" aria-label="${i.label} ${KIND_NAME[i.kind]}" ${kids(n.id).length > 0 ? html`aria-expanded="${!d.hidden.has(n.id)}"` : ""} opacity="${dim ? 0.2 : 1}">
      <title>${i.tip.join("\n")}</title>
      <circle cx="${n.x}" cy="${n.y}" r="${n.r}" fill="var(--bg)" stroke="${i.ring.colour}" stroke-width="${sw}" ${i.ring.dash === true ? raw('stroke-dasharray="5 4"') : ""}></circle>
      ${d.selected === n.id ? html`<circle cx="${n.x}" cy="${n.y}" r="${n.r + 6}" fill="none" stroke="var(--focus)" stroke-width="1" stroke-dasharray="2 3"></circle>` : ""}
      ${inside}
      ${d.hidden.has(n.id) && behind > 0 ? html`<g pointer-events="none"><circle cx="${n.x + n.r * 0.75}" cy="${n.y + n.r * 0.75}" r="${br}" fill="var(--info)"></circle><text x="${n.x + n.r * 0.75}" y="${n.y + n.r * 0.75 + br * 0.4}" text-anchor="middle" font-size="${br + 1}" font-weight="700" fill="var(--bg)">+${behind}</text></g>` : ""}</g>`;
  };

  const svg = html`<svg role="application" aria-label="${ariaLabel}" tabindex="0" viewBox="0 0 900 600" class="graph-svg" data-zoom="${zoomKey}">
    <rect width="900" height="600" fill="var(--surface)"></rect>
    <g data-world transform="translate(0 0) scale(1)">
      ${layout.rings.map((r) => html`<circle data-guide="${r}" cx="450" cy="300" r="${r}" fill="none" stroke="var(--border)" stroke-dasharray="3 6"></circle>`)}
      <circle cx="450" cy="300" r="214" fill="none" stroke="var(--border)" stroke-dasharray="3 6"></circle>
      ${layout.wedges.map((w) => {
        const l = wedgeLabel(w);
        return html`<g class="graph-area" data-area="${w.area}"><path d="${raw(wedgePath(w))}" pointer-events="none" fill="var(--text)" fill-opacity="0.02" stroke="var(--border)" stroke-dasharray="6 6"></path>
          <g data-area-label="${w.area}"><rect x="${l.x0 - 4}" y="${l.y0 - 2}" width="${l.x1 - l.x0 + 8}" height="${l.y1 - l.y0 + 4}" fill="transparent"></rect>
          <text x="${l.x}" y="${l.y}" text-anchor="${l.anchor}" fill="var(--text-muted)" font-size="11">${l.lines.map((line, k) => html`<tspan x="${l.x}" dy="${k === 0 ? 0 : LABEL_LINE}">${line}</tspan>`)}</text></g></g>`;
      })}
      ${shown.filter((e) => edgeKey(e.from, e.to) !== d.focus).map(drawEdge)}
      ${shown.filter((e) => edgeKey(e.from, e.to) === d.focus).map(drawEdge)}
      ${layout.nodes.filter((n) => visible(n.id)).map(drawNode)}
      ${layout.tray === null ? "" : html`<text class="chrome" x="${layout.tray.x}" y="${layout.tray.y}" text-anchor="end">${model.trayLabel ?? "Epic Criteria refining no Criterion"} · ${layout.tray.count}</text>`}
    </g>
    ${renderLegend(model.sizes)}
    <g data-ctl class="graph-hit">${BUTTONS.map((b) => html`<g data-zoom-act="${b.zoom}" role="button" tabindex="0" aria-label="${b.name}"><rect x="840" y="${b.y}" width="30" height="30" rx="6" fill="var(--raised)" stroke="var(--border-strong)"></rect><text x="855" y="${b.y + 21}" fill="var(--text)" font-size="16" text-anchor="middle">${b.text}</text></g>`)}</g>
  </svg>`;

  const bar = html`<div class="graph-bar"><span>${sel ? sel.tip[0] : "Click a node to hide or show its leaves, double-click to open its page."}</span>${sel ? html`<a href="${sel.href}">Open page</a>` : ""}${sel?.kind === "epic-criterion" ? html`<a href="${epicRequirementsHref(slug, sel.label)}">Requirements graph</a>` : ""}</div>`;
  return graphFrame(d.search, html`${svg}${bar}`);
}
