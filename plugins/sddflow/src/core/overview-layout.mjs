/** `tray` marks the line from the initiative to a ticket that serves no Criterion: it stays so hide and focus reach the ticket, but it is not drawn. */
/** A wedge spans angles in radians, measured as atan2 does from the centre, clockwise on screen. */
/** What sits on the outer rings, each at the mean angle of the Criteria in `criteria`: tickets, and epic Criteria (their `criteria` are the ones they refine). */
/**
 * `tray` is the anchor of the tray label, with the number of outer nodes that join no Criterion; null when there are none.
 * `rings` are the radii the Criteria sit on, innermost first, for the guide circles.
 */

export const BOX = { w: 900, h: 600 };
export const INITIATIVE_ID = "initiative";
const CX = BOX.w / 2;
const CY = BOX.h / 2;
export const R_CRITERION = 125;
/** Above this many slots (Criteria plus the gaps between areas) one ring is too tight, so Criteria alternate between two sub-radii. */
export const SINGLE_RING_MAX = 16;
export const R_SUB = [105, 138];
const RADIUS = { initiative: 38, criterion: 24, ticket: 16 };
/** A Criterion ring's stroke width; the stroke is centred on r, so it reaches half of this outside the node. */
export const CRITERION_STROKE = 2.5;
/** The paper left between the outer edges of two neighbouring Criterion rings. */
const RING_GAP = 3;
const TWO_PI = Math.PI * 2;
/** Outer rings for tickets, 34 apart so two rings never touch; the last one still fits the 600 high box. */
const TICKET_RINGS = [180, 214, 248, 282];
const SLOT_ARC = 36;
/** Tray pitch: a ticket reaches r + 1 with its ring, so 2 * 17 plus a 4px gap. */
const GRID = 38;
/**
 * Where the legend is drawn, in the graph's own units, as the three blocks measured in the browser: the size line
 * (to x 318), the colour rows (to x 170) and the dashed-line note beside them (x 190 to 387). Nothing is placed here,
 * so the legend never covers a node or a label.
 */
export const LEGEND_RECTS = [
  { x0: 16, y0: 428, x1: 322, y1: 461 },
  { x0: 16, y0: 468, x1: 175, y1: 572 },
  { x0: 186, y0: 485, x1: 390, y1: 503 },
];
/** The zoom buttons at the bottom right. */
export const CONTROLS_RECT = { x0: 840, y0: 486, x1: 870, y1: 584 };

const hitsRect = (x, y, r, k) =>
  Math.hypot(Math.max(k.x0 - x, 0, x - k.x1), Math.max(k.y0 - y, 0, y - k.y1)) < r + 2;
/** The floating toolbar covers about the top 48 units of the picture at the common sizes, so no label sits there. */
export const TOOLBAR_CLEAR = 48;
/**
 * The tray at the top right: its label is anchored at the end of the first line, with its top edge (baseline - 11) below the toolbar,
 * and tickets fill columns from the right edge down to `bottom`, starting below the label.
 */
export const TRAY = { labelX: 884, labelY: TOOLBAR_CLEAR + 14, top: 90, bottom: CONTROLS_RECT.y0 - 34 };
export const TRAY_LABEL_RECT = { x0: 640, y0: TRAY.labelY - 11, x1: 890, y1: TRAY.labelY + 6 };

const hitsReserved = (x, y, r) =>
  LEGEND_RECTS.some((k) => hitsRect(x, y, r, k)) || hitsRect(x, y, r, CONTROLS_RECT) || hitsRect(x, y, r, TRAY_LABEL_RECT);

/**
 * The radial overview in a 900 by 600 box: the initiative at the centre, Criteria on the middle ring grouped by
 * area so each area is one wedge, epic Criteria and tickets on the outer rings at the mean angle of the Criteria they
 * refine or serve, and those that join none in a tray at the top right. Pure: the same input always gives the same picture.
 */
export function overviewLayout(input) {
  const nodes = [{ id: INITIATIVE_ID, kind: "initiative", x: CX, y: CY, r: RADIUS.initiative }];
  const edges = [];
  const wedges = [];

  // Criteria ordered by area (areas in order of first appearance), then evenly spread round the ring.
  const areaOrder = [];
  for (const c of input.criteria) if (!areaOrder.includes(c.area)) areaOrder.push(c.area);
  const ordered = areaOrder.flatMap((a) => input.criteria.filter((c) => c.area === a));
  const n = ordered.length;
  // With more than one area, one empty slot sits between areas and each wedge border runs through its middle,
  // so the areas read as clusters and no border passes next to a node (the padAngle of a d3 pie).
  const gaps = areaOrder.length > 1 ? areaOrder.length : 0;
  const places = n + gaps;
  const step = places === 0 ? 0 : TWO_PI / places;
  const twoRings = places > SINGLE_RING_MAX;
  // The ring starts at the west so every angle, and every wedge, stays within (-PI, PI] and none wraps the seam.
  const angles = [];
  let slot = gaps > 0 ? 0.5 : 0;
  for (const area of areaOrder) {
    const first = angles.length;
    for (const c of ordered) if (c.area === area) angles.push(-Math.PI + (slot++ + 0.5) * step);
    const pad = gaps > 0 ? step : step / 2;
    if (area !== "") wedges.push({ area, from: angles[first] - pad, to: angles[angles.length - 1] + pad });
    if (gaps > 0) slot++;
  }
  const angleOf = new Map();
  // With an odd count and no gaps the last node would sit next to the first on the same ring, so it takes the radius between the two.
  const radiusAt = (i) =>
    !twoRings ? R_CRITERION : gaps === 0 && n % 2 === 1 && i === n - 1 ? ((R_SUB[0]) + (R_SUB[1])) / 2 : (R_SUB[i % 2]);
  const xy = (i) => [CX + radiusAt(i) * Math.cos(angles[i]), CY + radiusAt(i) * Math.sin(angles[i])];
  // Each node is as large as the tightest pair allows (24 at most, 4 at least), so a crowded ring shrinks its nodes
  // instead of letting them touch: the ring's stroke plus a little paper must fit between two outer edges.
  let tightest = Infinity;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const [ax, ay] = xy(i);
      const [bx, by] = xy(j);
      tightest = Math.min(tightest, Math.hypot(ax - bx, ay - by));
    }
  const rc = Math.max(4, Math.min(RADIUS.criterion, Math.floor((tightest - CRITERION_STROKE - RING_GAP) / 2)));
  ordered.forEach((c, i) => {
    angleOf.set(c.code, angles[i]);
    const [x, y] = xy(i);
    nodes.push({ id: c.code, kind: "criterion", x, y, r: rc });
    edges.push({ from: INITIATIVE_ID, to: c.code });
  });
  // Outer nodes: each wants the circular mean angle of the Criteria it joins. They take the nearest free slot on one
  // of several outer rings (so a crowded Criterion spreads into neighbouring slots and outward, never overlapping),
  // and what no ring slot can hold, with the unassigned tickets, fills the tray, column by column from the right edge.
  const outer = [
    ...(input.tickets ?? []).map((t) => ({ ...t, kind: "ticket" })),
    ...(input.epicCriteria ?? []).map((t) => ({ ...t, kind: "epic-criterion" })),
  ];
  const kindOf = new Map(outer.map((t) => [t.id, t.kind]));
  const wants = [];
  const loose = [];
  for (const t of outer) {
    const serves = t.criteria.filter((c) => angleOf.has(c));
    if (serves.length === 0) {
      loose.push(t.id);
      continue;
    }
    const sx = serves.reduce((s, c) => s + Math.cos(angleOf.get(c)), 0);
    const sy = serves.reduce((s, c) => s + Math.sin(angleOf.get(c)), 0);
    wants.push({ id: t.id, angle: Math.hypot(sx, sy) < 1e-6 ? angleOf.get(serves[0]) : Math.atan2(sy, sx) });
  }
  wants.sort((a, b) => a.angle - b.angle);

  const tr = RADIUS.ticket;
  const slots = TICKET_RINGS.flatMap((R, ring) => {
    const n = Math.floor((TWO_PI * R) / SLOT_ARC);
    return Array.from({ length: n }, (_, k) => {
      const angle = -Math.PI + ((k + 0.5) * TWO_PI) / n;
      return { ring, R, angle, x: CX + R * Math.cos(angle), y: CY + R * Math.sin(angle), taken: false };
    }).filter((sl) => !hitsReserved(sl.x, sl.y, tr));
  });
  const wrapDiff = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const overflow = [];
  for (const w of wants) {
    let best = null;
    let bestCost = Infinity;
    for (const sl of slots) {
      if (sl.taken) continue;
      const cost = wrapDiff(sl.angle, w.angle) * sl.R + sl.ring * 14;
      if (cost < bestCost) {
        bestCost = cost;
        best = sl;
      }
    }
    if (best === null) {
      overflow.push(w.id);
      continue;
    }
    best.taken = true;
    nodes.push({ id: w.id, kind: kindOf.get(w.id), x: best.x, y: best.y, r: tr });
  }
  for (const t of outer) for (const c of t.criteria) if (angleOf.has(c)) edges.push({ from: c, to: t.id });

  // Tray candidates, column by column from the right edge; one is taken only where nothing already sits.
  const grid = [];
  for (let x = BOX.w - 34; x >= 30; x -= GRID) for (let y = TRAY.top; y <= TRAY.bottom; y += GRID) grid.push({ x, y });
  grid.sort((a, b) => b.x - a.x || a.y - b.y);
  const free = (x, y) =>
    !hitsReserved(x, y, tr) && nodes.every((n) => Math.hypot(n.x - x, n.y - y) >= n.r + tr + 6);
  for (const id of [...loose, ...overflow]) {
    const spot = grid.find((g) => free(g.x, g.y)) ?? { x: tr, y: tr };
    nodes.push({ id, kind: kindOf.get(id), x: spot.x, y: spot.y, r: tr });
    if (loose.includes(id)) edges.push({ from: INITIATIVE_ID, to: id, tray: true });
  }
  const tray = loose.length > 0 ? { x: TRAY.labelX, y: TRAY.labelY, count: loose.length } : null;
  return { nodes, edges, wedges, tray, rings: twoRings ? [...R_SUB] : [R_CRITERION] };
}

const WEDGE_R = 270;
const pt = (a, r) => [CX + r * Math.cos(a), CY + r * Math.sin(a)];

/** The outline of one area: a circular sector from the centre, so a wedge of any span is filled and none runs outside the ring. */
export function wedgePath(w) {
  const [fx, fy] = pt(w.from, WEDGE_R);
  const span = w.to - w.from;
  if (span >= TWO_PI - 1e-9) {
    const [mx, my] = pt(w.from + Math.PI, WEDGE_R);
    return `M${CX} ${CY} L${fx} ${fy} A${WEDGE_R} ${WEDGE_R} 0 0 1 ${mx} ${my} A${WEDGE_R} ${WEDGE_R} 0 0 1 ${fx} ${fy} Z`;
  }
  const [tx, ty] = pt(w.to, WEDGE_R);
  return `M${CX} ${CY} L${fx} ${fy} A${WEDGE_R} ${WEDGE_R} 0 ${span > Math.PI ? 1 : 0} 1 ${tx} ${ty} Z`;
}

/** An area's name as one or two lines: `x`, `y` is the first line's anchor and baseline, the box covers every line. */
const LABEL_PAD = 4;
export const LABEL_LINE = 13;
const clearOf = (l, k) =>
  l.x1 + LABEL_PAD < k.x0 || l.x0 - LABEL_PAD > k.x1 || l.y1 + LABEL_PAD < k.y0 || l.y0 - LABEL_PAD > k.y1;

/** "AREA ·" and the name's words split into two lines at the word break that keeps the longer line shortest. */
function twoLines(text) {
  const words = ["AREA ·", ...text.slice("AREA · ".length).split(" ")];
  let best = [text];
  for (let k = 1; k < words.length; k++) {
    const lines = [words.slice(0, k).join(" "), words.slice(k).join(" ")];
    if (best.length === 1 || Math.max(...lines.map((l) => l.length)) < Math.max(...best.map((l) => l.length))) best = lines;
  }
  return best;
}

/**
 * Where an area's name goes: just outside the ring at the wedge's middle angle, as the mockup has it. When that box would
 * cover the legend or the zoom controls, or the toolbar, or leave the picture, the label slides along the ring (2 degrees at a time, staying
 * inside the wedge) to the nearest angle where it does not. When no angle holds it on one line, it tries two lines the same way.
 * A label above the centre grows upward, so its last line sits where one line would. The box is an estimate: 11px text is
 * about 6.6 wide per letter.
 */
export function wedgeLabel(w) {
  const text = `AREA · ${w.area.toUpperCase()}`;
  const at = (angle, lines) => {
    const width = Math.max(...lines.map((l) => l.length)) * 6.6;
    const [x, base] = pt(angle, 285);
    const y = Math.sin(angle) < 0 ? base - (lines.length - 1) * LABEL_LINE : base;
    const anchor = Math.cos(angle) > 0.3 ? "start" : Math.cos(angle) < -0.3 ? "end" : "middle";
    const x0 = anchor === "start" ? x : anchor === "end" ? x - width : x - width / 2;
    return { lines, x, y, anchor, angle, x0, x1: x0 + width, y0: y - 11, y1: y + 3 + (lines.length - 1) * LABEL_LINE };
  };
  const ok = (l) => l.x0 >= 0 && l.x1 <= BOX.w && l.y0 >= TOOLBAR_CLEAR && l.y1 <= BOX.h && LEGEND_RECTS.every((k) => clearOf(l, k)) && clearOf(l, CONTROLS_RECT);
  const mid = (w.from + w.to) / 2;
  const step = (2 * Math.PI) / 180;
  const half = (w.to - w.from) / 2;
  const search = (lines) => {
    for (let d = 0; d <= half + 1e-9; d += step)
      for (const sign of d === 0 ? [1] : [-1, 1]) {
        const l = at(mid + sign * d, lines);
        if (ok(l)) return l;
      }
    return null;
  };
  const two = twoLines(text);
  return search([text]) ?? search(two) ?? at(mid, two);
}

/** One line of the initiative's title: `x`, `y` is its middle and baseline, `w` its estimated width. */
/** 13px semibold title text: under 7 wide per letter, lines 15 apart, the first baseline 14 below the node. */
const TITLE = { char: 7, first: 14, line: 15, lines: 2 };

/**
 * The initiative's title under its node, inside the free disc the Criteria ring leaves: up to two lines broken at spaces,
 * each as wide as the disc allows at its depth. A title longer than that is cut, and its last line ends with an ellipsis.
 */
export function initiativeTitle(title, layout) {
  const init = layout.nodes.find((n) => n.kind === "initiative");
  const rc = layout.nodes.find((n) => n.kind === "criterion")?.r ?? RADIUS.criterion;
  const free = (layout.rings[0]) - rc - 4;
  // How many letters each line holds: its bottom edge is the part farthest from the centre, so that sets the width.
  const caps = [];
  for (let i = 0; i < TITLE.lines; i++) {
    const y = init.y + init.r + TITLE.first + i * TITLE.line;
    const far = y + 3 - init.y;
    if (far >= free) break;
    const max = Math.floor((2 * Math.sqrt(free * free - far * far)) / TITLE.char);
    if (max < 4) break;
    caps.push({ y, max });
  }
  const words = title.trim().split(/\s+/).filter((x) => x !== "");
  const lines = [];
  let k = 0;
  for (const { max } of caps) {
    if (k >= words.length) break;
    let line = words[k].slice(0, max);
    const whole = line === words[k];
    k++;
    while (whole && k < words.length && `${line} ${words[k]}`.length <= max) line = `${line} ${words[k++]}`;
    lines.push(line);
    if (!whole) {
      k = Infinity; // a word longer than the line: cut here
      break;
    }
  }
  if (k < words.length || k === Infinity) {
    const last = lines.length - 1;
    const max = caps[last].max;
    lines[last] = `${lines[last].slice(0, max - 1).trimEnd()}…`;
  }
  return lines.map((text, i) => ({ text, x: init.x, y: caps[i].y, w: text.length * TITLE.char }));
}
