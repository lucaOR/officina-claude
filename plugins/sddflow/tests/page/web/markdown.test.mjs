import { describe, expect, it } from "../../helpers/expect.mjs";
import { renderMarkdown, safeHref } from "../../../src/page/web/markdown.mjs";

const md = (s) => renderMarkdown(s).html;

describe("renderMarkdown", () => {
  it("renders no element out of raw markup", () => {
    const out = md("<img src=x onerror=alert(1)>");
    expect(out).not.toContain("<img");
    expect(out).toContain("&lt;img");
    expect(md("<script>alert(1)</script>")).not.toContain("<script");
  });

  it("drops a javascript: link's address and keeps its text", () => {
    const out = md("[a](javascript:alert(1))");
    expect(out).not.toContain("href");
    expect(out).toContain("a");
  });

  it("drops data: and tab-led javascript addresses too", () => {
    expect(md("[a](data:text/html;base64,xx)")).not.toContain("href");
    expect(md("[a](\tjavascript:x)")).not.toContain("href");
  });

  it("keeps an https link with target and rel", () => {
    const out = md("[a](https://x.y)");
    expect(out).toContain('href="https://x.y"');
    expect(out).toContain('rel="noopener noreferrer"');
    expect(out).toContain('target="_blank"');
    expect(md("[m](mailto:a@b.c)")).toContain('href="mailto:a@b.c"');
  });

  it("cannot break out of the href attribute", () => {
    const out = md('[a](https://x.y/"onmouseover="z)');
    expect(out).not.toContain('"onmouseover');
  });

  it("keeps <b> escaped in a fenced block", () => {
    const out = md("```\n<b>x</b>\n```");
    expect(out).toContain("<pre><code>&lt;b&gt;x&lt;/b&gt;</code></pre>");
  });

  it("breaks a line at a newline", () => {
    expect(md("a\nb")).toBe("<p>a<br>b</p>");
  });

  it("renders headings, lists, emphasis, deletion and inline code", () => {
    expect(md("## Title")).toBe("<h2>Title</h2>");
    expect(md("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(md("* a")).toBe("<ul><li>a</li></ul>");
    expect(md("1. a\n2. b")).toBe("<ol><li>a</li><li>b</li></ol>");
    expect(md("**b** *e* ~~d~~ `c`")).toBe("<p><strong>b</strong> <em>e</em> <del>d</del> <code>c</code></p>");
  });

  it("does not format inside inline code", () => {
    expect(md("`**x**`")).toBe("<p><code>**x**</code></p>");
  });

  it("is not fooled by a placeholder-like character in the source", () => {
    expect(md("a\u00000\u0000b")).toBe("<p>a0b</p>");
  });

  it("closes an unterminated fence at the end of the text", () => {
    expect(md("```\n<i>")).toBe("<pre><code>&lt;i&gt;</code></pre>");
  });

  it("a link address holding a code span is dropped, so no <code> lands inside an href", () => {
    const out = md("[a](https://x.test/`y`)");
    expect(out).not.toContain("href");
    expect(out).not.toContain("<code>");
    expect(out).toContain("a");
  });

  it("safeHref lets http, https and mailto through and nothing else", () => {
    expect(safeHref("https://a.test")).toBe("https://a.test");
    expect(safeHref("HTTP://a.test")).toBe("HTTP://a.test");
    expect(safeHref("mailto:a@b.c")).toBe("mailto:a@b.c");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref(" https://a.test")).toBeNull();
    expect(safeHref("docs/a.md")).toBeNull();
  });
});
