/** Pan and zoom of the overview graph: the wheel at the pointer, drag the background, the arrows, `+`, `-` and `0`, and the three buttons drawn in the graph. */

export const HOME = { x: 0, y: 0, s: 1 };
const MIN = 0.4;
const MAX = 4;
const PAN = 40;
const WIDTH = 900;
const clamp = (s) => Math.min(MAX, Math.max(MIN, s));

/** Zoom by `factor` keeping the point (px, py), in the graph's own units, where it is. */
export function zoomAt(v, factor, px, py) {
  const s = clamp(v.s * factor);
  const k = s / v.s;
  return { s, x: px - (px - v.x) * k, y: py - (py - v.y) * k };
}

export const transformOf = (v) => `translate(${v.x} ${v.y}) scale(${v.s})`;

/** The view a graph was left in, by its `data-zoom` key, so a redraw of the same graph keeps its zoom and pan. */
const saved = new Map();

/** Wires zoom and pan onto a drawn overview svg. Returns the function that unwires it. */
export function attachZoom(svg) {
  const key = svg.getAttribute("data-zoom") ?? "";
  const world = svg.querySelector("[data-world]");
  if (world === null) return () => undefined;
  let view = saved.get(key) ?? HOME;
  let drag = null;
  const apply = (v) => {
    view = v;
    saved.set(key, v);
    world.setAttribute("transform", transformOf(v));
  };
  const units = (clientX, clientY) => {
    const r = svg.getBoundingClientRect();
    const k = r.width > 0 ? WIDTH / r.width : 1;
    return { x: (clientX - r.left) * k, y: (clientY - r.top) * k, k };
  };
  const act = (what) => {
    if (what === "in") apply(zoomAt(view, 1.25, WIDTH / 2, 300));
    else if (what === "out") apply(zoomAt(view, 0.8, WIDTH / 2, 300));
    else apply(HOME);
  };
  const pan = (dx, dy) => apply({ ...view, x: view.x + dx, y: view.y + dy });

  const onWheel = (e) => {
    e.preventDefault();
    const p = units(e.clientX, e.clientY);
    apply(zoomAt(view, e.deltaY < 0 ? 1.15 : 1 / 1.15, p.x, p.y));
  };
  const onDown = (e) => {
    if (e.button !== 0) return; // only the primary button drags
    if ((e.target).closest("[data-node],[data-edge],[data-ctl]")) return; // a press on a node, line or button is a click, not a drag
    drag = { x: e.clientX, y: e.clientY };
    try {
      svg.setPointerCapture?.(e.pointerId);
    } catch {
      /* a synthetic pointer has nothing to capture */
    }
  };
  const onMove = (e) => {
    if (drag === null) return;
    const k = units(0, 0).k;
    const dx = (e.clientX - drag.x) * k;
    const dy = (e.clientY - drag.y) * k;
    drag = { x: e.clientX, y: e.clientY };
    pan(dx, dy);
  };
  const onUp = () => {
    drag = null;
  };
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return; // Ctrl+0, Ctrl+- and Ctrl+= are the browser's own zoom
    const button = (e.target).closest("[data-zoom-act]");
    if (button !== null && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      act(button.getAttribute("data-zoom-act") ?? "");
      return;
    }
    switch (e.key) {
      case "ArrowLeft": pan(-PAN, 0); break;
      case "ArrowRight": pan(PAN, 0); break;
      case "ArrowUp": pan(0, -PAN); break;
      case "ArrowDown": pan(0, PAN); break;
      case "+": case "=": act("in"); break;
      case "-": act("out"); break;
      case "0": act("reset"); break;
      default: return;
    }
    e.preventDefault();
  };
  const onClick = (e) => {
    const button = (e.target).closest("[data-zoom-act]");
    if (button !== null) act(button.getAttribute("data-zoom-act") ?? "");
  };

  apply(view);
  svg.addEventListener("wheel", onWheel, { passive: false });
  svg.addEventListener("pointerdown", onDown);
  svg.addEventListener("pointermove", onMove);
  svg.addEventListener("pointerup", onUp);
  svg.addEventListener("pointercancel", onUp);
  svg.addEventListener("keydown", onKey);
  svg.addEventListener("click", onClick);
  return () => {
    svg.removeEventListener("wheel", onWheel);
    svg.removeEventListener("pointerdown", onDown);
    svg.removeEventListener("pointermove", onMove);
    svg.removeEventListener("pointerup", onUp);
    svg.removeEventListener("pointercancel", onUp);
    svg.removeEventListener("keydown", onKey);
    svg.removeEventListener("click", onClick);
  };
}
