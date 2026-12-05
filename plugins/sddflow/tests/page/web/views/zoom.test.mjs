import { describe, expect, it } from "../../../helpers/expect.mjs";
import { HOME, attachZoom, transformOf, zoomAt } from "../../../../src/page/web/views/zoom.mjs";

/** An svg stand-in: it keeps the listeners attached, a world element that records its transform, and a 900 wide box. */
function fakeSvg(key) {
  const handlers = new Map();
  const world = { transform: "", setAttribute(name, v) { if (name === "transform") this.transform = v; } };
  const svg = {
    getAttribute: (n) => (n === "data-zoom" ? key : null),
    querySelector: (sel) => (sel === "[data-world]" ? world : null),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 900 }),
    addEventListener: (type, h) => void handlers.set(type, h),
    removeEventListener: (type) => void handlers.delete(type),
    setPointerCapture: () => undefined,
  };
  const fire = (type, e = {}) => {
    const out = { prevented: false };
    handlers.get(type)?.({ preventDefault: () => { out.prevented = true; }, target: { closest: () => null }, ...e });
    return out;
  };
  return { svg: svg, world, handlers, fire };
}

describe("zoomAt", () => {
  it("keeps the point under the pointer where it is", () => {
    const v = zoomAt(HOME, 2, 300, 200);
    expect(v.s).toBe(2);
    expect(300 * v.s + v.x).toBe(300);
    expect(200 * v.s + v.y).toBe(200);
  });

  it("stops at the smallest and the largest scale", () => {
    let v = HOME;
    for (let i = 0; i < 40; i++) v = zoomAt(v, 1.25, 450, 300);
    expect(v.s).toBe(4);
    for (let i = 0; i < 80; i++) v = zoomAt(v, 0.8, 450, 300);
    expect(v.s).toBe(0.4);
  });
});

describe("attachZoom", () => {
  it("the wheel zooms, stops the page scrolling, and 0 puts the view back; the arrows pan", () => {
    const { svg, world, fire } = fakeSvg("a/graph");
    attachZoom(svg);
    expect(world.transform).toBe(transformOf(HOME));
    expect(fire("wheel", { deltaY: -100, clientX: 100, clientY: 100 }).prevented).toBe(true);
    const zoomed = world.transform;
    expect(zoomed).not.toBe(transformOf(HOME));
    fire("keydown", { key: "ArrowLeft" });
    expect(world.transform).not.toBe(zoomed);
    fire("keydown", { key: "0" });
    expect(world.transform).toBe(transformOf(HOME));
  });

  it("a drag on the background pans, and a press on a node does not start one", () => {
    const { svg, world, fire } = fakeSvg("b/graph");
    attachZoom(svg);
    fire("pointerdown", { button: 0, clientX: 10, clientY: 10, target: { closest: () => ({}) } });
    fire("pointermove", { clientX: 50, clientY: 50 });
    expect(world.transform).toBe(transformOf(HOME));
    fire("pointerdown", { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fire("pointermove", { clientX: 50, clientY: 30 });
    expect(world.transform).toBe("translate(40 20) scale(1)");
    fire("pointerup");
    fire("pointermove", { clientX: 90, clientY: 90 });
    expect(world.transform).toBe("translate(40 20) scale(1)");
  });

  it("a press with another button does not drag, and pointercancel ends a drag", () => {
    const { svg, world, fire } = fakeSvg("b2/graph");
    attachZoom(svg);
    fire("pointerdown", { button: 2, clientX: 10, clientY: 10, pointerId: 1 });
    fire("pointermove", { clientX: 50, clientY: 30 });
    expect(world.transform).toBe(transformOf(HOME));
    fire("pointerdown", { button: 0, clientX: 10, clientY: 10, pointerId: 1 });
    fire("pointermove", { clientX: 30, clientY: 10 });
    fire("pointercancel");
    fire("pointermove", { clientX: 90, clientY: 90 });
    expect(world.transform).toBe("translate(20 0) scale(1)");
  });

  it("leaves Ctrl, Meta and Alt keys to the browser, and still handles + typed with Shift", () => {
    const { svg, world, fire } = fakeSvg("k/graph");
    attachZoom(svg);
    for (const mod of ["ctrlKey", "metaKey", "altKey"]) {
      for (const key of ["0", "-", "=", "ArrowLeft"]) {
        expect(fire("keydown", { key, [mod]: true }).prevented, `${mod}+${key}`).toBe(false);
      }
    }
    expect(world.transform).toBe(transformOf(HOME));
    expect(fire("keydown", { key: "+", shiftKey: true }).prevented).toBe(true);
    expect(world.transform).toContain("scale(1.25)");
  });

  it("the buttons zoom in and out and reset", () => {
    const { svg, world, fire } = fakeSvg("c/graph");
    attachZoom(svg);
    const press = (what) => void fire("click", { target: { closest: () => ({ getAttribute: () => what }) } });
    press("in");
    expect(world.transform).toContain("scale(1.25)");
    press("out");
    expect(world.transform).toContain("scale(1)");
    press("in");
    press("reset");
    expect(world.transform).toBe(transformOf(HOME));
  });

  it("a redraw of the same graph keeps the view it was left in, and the cleanup removes every listener", () => {
    const first = fakeSvg("d/graph");
    const detach = attachZoom(first.svg);
    first.fire("keydown", { key: "ArrowRight" });
    const left = first.world.transform;
    detach();
    expect(first.handlers.size).toBe(0);
    const second = fakeSvg("d/graph");
    attachZoom(second.svg);
    expect(second.world.transform).toBe(left);
    expect(fakeSvg("other/graph").world.transform).toBe("");
  });

  it("does nothing on an svg with no zoom layer", () => {
    const { svg } = fakeSvg("e");
    (svg).querySelector = () => null;
    expect(() => attachZoom(svg)()).not.toThrow();
  });
});
