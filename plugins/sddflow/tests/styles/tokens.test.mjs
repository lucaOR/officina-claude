import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";

const root = resolve(import.meta.dirname, "../..");
const dir = join(root, "src/page/web/styles");
const files = readdirSync(dir).filter((f) => f.endsWith(".css"));
const read = (f) => readFileSync(join(dir, f), "utf8");
const tokens = read("tokens.css");

function block(css, selector) {
  const m = selector.exec(css);
  if (!m) return {};
  const open = css.indexOf("{", m.index);
  const close = css.indexOf("}", open);
  const out = {};
  for (const d of css.slice(open + 1, close).split(";")) {
    const i = d.indexOf(":");
    if (i > 0 && d.trim().startsWith("--")) out[d.slice(0, i).trim()] = d.slice(i + 1).trim();
  }
  return out;
}

const light = block(tokens, /(?:^|\n):root\s*\{/);
const darkMedia = block(tokens, /:root:not\(\[data-theme="light"\]\)/);
const darkAttr = block(tokens, /:root\[data-theme="dark"\]/);

describe("index.html", () => {
  it("links every stylesheet and loads the module, with no inline script or style", () => {
    const page = readFileSync(join(root, "src/page/web/index.html"), "utf8");
    for (const f of files) expect(page, f).toContain(`<link rel="stylesheet" href="/web/styles/${f}">`);
    expect(page).toContain('<script type="module" src="/web/main.mjs"></script>');
    expect(page).not.toMatch(/<script(?![^>]*\ssrc=)/);
    expect(page).not.toMatch(/<style|\sstyle=|\son[a-z]+=/);
  });
});

describe("stylesheet tokens", () => {
  it("every var() used is defined", () => {
    const all = files.map(read).join("\n");
    const used = new Set([...all.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]));
    for (const name of used) expect(all, name).toContain(`${name}:`);
  });
  it("the two dark blocks match", () => {
    expect(Object.keys(darkMedia).length).toBeGreaterThan(0);
    expect(darkMedia).toEqual(darkAttr);
  });
  it("dark redefines every colour", () => {
    for (const [k, v] of Object.entries(light)) if (v.startsWith("#")) expect(darkAttr, k).toHaveProperty(k);
  });
  it("has the reskin anchor values", () => {
    expect(darkAttr["--info"]).toBe("#8fa9c4");
    expect(light["--info"]).toBe("#3f6690");
    expect(darkAttr["--bg"]).toBe("#121212");
    expect(light["--bg"]).toBe("#f7f6f3");
  });
  it("no hex outside tokens.css", () => {
    for (const f of files.filter((n) => n !== "tokens.css")) expect(read(f), f).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
  it("placeholders use the muted text, not the decorative faint", () => {
    const rule = /input::placeholder,\s*textarea::placeholder\s*\{([^}]*)\}/.exec(tokens)?.[1] ?? "";
    expect(rule).toContain("color: var(--text-muted)");
    expect(rule).not.toContain("--faint");
  });

  it("--text-muted reads at 4.5:1 on every surface, light and dark", () => {
    for (const [name, vars] of [["light", light], ["dark", darkAttr]]) {
      for (const bg of ["--bg", "--surface", "--surface-2"]) {
        expect(contrast(vars["--text-muted"], vars[bg]), `${name} text-muted on ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("the contrast helper matches known WCAG values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
    expect(contrast("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
  });

  it("disabled buttons dim by colour, not by opacity, and lose any fill", () => {
    const all = files.map(read).join("\n");
    const rules = [...all.matchAll(/([^{}]*:disabled[^{}]*)\{([^}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2] }));
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) {
      const o = /opacity:\s*([\d.]+)/.exec(r.body);
      if (o) expect(Number(o[1]), r.sel).toBeGreaterThanOrEqual(1);
    }
    const base = rules.find((r) => r.sel === "button:disabled")?.body ?? "";
    expect(base).toContain("color: var(--text-muted)");
    expect(base).toContain("border-color: var(--border)");
    expect(base).toContain("background: transparent");
    expect(base).toContain("cursor: not-allowed");
    // A variant with a fill needs a rule at least as specific, or its fill outranks the base rule.
    for (const sel of ["button.primary:disabled", "button.secondary:disabled"]) {
      expect(rules.find((r) => r.sel.split(",").some((x) => x.trim() === sel))?.body ?? "", sel).toContain("background: transparent");
    }
  });

  it("the quiet button is a borderless text button and its disabled look resolves to the disabled colours", () => {
    const body = (sel) => new RegExp("(?:^|[}\\s])" + sel.replace(/[.:]/g, "\\$&") + "\\s*\\{([^}]*)\\}").exec(tokens)?.[1] ?? "";
    const q = body("button.quiet");
    expect(q).toMatch(/border:\s*(0|none)/);
    expect(q).toContain("background: transparent");
    expect(q).toContain("color: var(--text-2)");
    expect(q).toContain("font-size: var(--text-sm)");
    expect(Number(/min-height:\s*(\d+)px/.exec(q)?.[1])).toBeGreaterThanOrEqual(24);
    expect(body("button.quiet:hover")).toContain("text-decoration: underline");
    expect(body("button.quiet:focus-visible")).toContain("text-decoration: underline");
    expect(body("button.quiet:focus-visible")).not.toMatch(/outline:\s*(none|0)/);
    const d = body("button.quiet:disabled");
    expect(d).toContain("color: var(--text-muted)");
    expect(d).toContain("text-decoration: none");
    expect(d).toContain("cursor: not-allowed");
  });

  it("the next-step line is body text in the page head", () => {
    const css = read("initiative.css");
    const next = /\.next\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(next).toContain("font-size: var(--text-base)");
    expect(next).not.toMatch(/font-family:\s*var\(--font-mono\)|letter-spacing|text-transform/);
    expect(css).toMatch(/\.next b\s*\{\s*color:\s*var\(--warn\)/);
  });

  it("the status pill is no smaller than the view tabs", () => {
    const shell = read("shell.css");
    const size = (sel) => /font-size:\s*([^;}]+)/.exec(new RegExp(sel.source + "\\s*\\{([^}]*)\\}").exec(shell)?.[1] ?? "")?.[1].trim();
    expect(size(/\.nav-link/)).toBe("var(--text-xs)");
    expect(size(/\.status-pill/)).toBe(size(/\.nav-link/));
  });
});

function luminance(hex) {
  const h = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(h.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG 2 contrast ratio of two #rrggbb colours. */
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}
