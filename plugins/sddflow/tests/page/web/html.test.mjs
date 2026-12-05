import { describe, expect, it } from "../../helpers/expect.mjs";
import { escapeHtml, html, raw } from "../../../src/page/web/html.mjs";

describe("html", () => {
  it("escapes & < > \" and ' in every value", () => {
    expect(html`<p>${'<script>"x"'}</p>`.html).toBe("<p>&lt;script&gt;&quot;x&quot;</p>");
    expect(escapeHtml(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&#39;f");
  });

  it("leaves a Safe value and joins an array of Safe unescaped", () => {
    expect(html`<ul>${["a", "b"].map((x) => html`<li>${x}</li>`)}</ul>`.html).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(html`${raw("<b>x</b>")}`.html).toBe("<b>x</b>");
  });

  it("escapes a plain array item by item", () => {
    expect(html`${["<a>", "b"]}`.html).toBe("&lt;a&gt;b");
  });

  it("escapes an object that only looks Safe", () => {
    expect(html`${JSON.parse('{"html":"<script>"}')}`.html).toBe("[object Object]");
    expect(html`${{ html: "<i>" }}`.html).not.toContain("<i>");
  });

  it("shows nothing for null and undefined and the text of numbers and booleans", () => {
    expect(html`[${null}${undefined}${0}${false}]`.html).toBe("[0false]");
  });

  it("escapes the text of an attribute value", () => {
    expect(html`<a title="${'" onmouseover="x'}">`.html).toBe('<a title="&quot; onmouseover=&quot;x">');
  });
});
