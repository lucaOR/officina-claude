import { escapeHtml, raw } from "./html.mjs";

const NUL = String.fromCharCode(0);
const LINK_OK = /^(?:https?:|mailto:)/i;

/** The address if it is http, https or mailto, else null. Every link the page builds from data goes through this, as markdown links do. */
export const safeHref = (url) => (LINK_OK.test(url) ? url : null);

/** Inline markup of text that is already escaped: code, links, bold, strike-through and emphasis. */
function inline(escaped) {
  const stash = [];
  const keep = (markup) => `${NUL}${stash.push(markup) - 1}${NUL}`;
  const emphasis = (text) =>
    text
      .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, "<strong>$1</strong>")
      .replace(/~~(?=\S)(.+?)(?<=\S)~~/g, "<del>$1</del>")
      .replace(/\*(?=\S)(.+?)(?<=\S)\*/g, "<em>$1</em>");
  let text = escaped.replace(/`([^`]+)`/g, (_m, code) => keep(`<code>${code}</code>`));
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label, url) =>
    keep(LINK_OK.test(url) && !url.includes(NUL) ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${emphasis(label)}</a>` : emphasis(label)),
  );
  text = emphasis(text);
  // A stashed piece may hold another placeholder (code inside a link label), so restore until none is left.
  const marker = new RegExp(`${NUL}(\\d+)${NUL}`, "g");
  for (let guard = 0; guard < 8 && marker.test(text); guard += 1) text = text.replace(marker, (_m, n) => stash[Number(n)] ?? "");
  return text;
}

const HEADING = /^(#{1,6})\s+(.*)$/;
const BULLET = /^\s*[-*]\s+(.*)$/;
const NUMBERED = /^\s*\d+\.\s+(.*)$/;

/**
 * Renders the markdown an agent or the owner wrote. The text is escaped first and the markup is added after, so nothing in
 * the source can become an element. It reads headings, paragraphs (a newline is a line break), lists, fenced and inline
 * code, bold, emphasis, strike-through and links; a link keeps its address only for http, https and mailto.
 */
export function renderMarkdown(src) {
  const lines = src.split(NUL).join("").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
    } else if (line.trimStart().startsWith("```")) {
      const code = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").trimStart().startsWith("```")) code.push(lines[i++] ?? "");
      i += 1;
      out.push(`<pre><code>${escapeHtml(code.join("\n"))}</code></pre>`);
    } else if (HEADING.test(line)) {
      const [, hashes = "#", text = ""] = HEADING.exec(line) ?? [];
      out.push(`<h${hashes.length}>${inline(escapeHtml(text.trim()))}</h${hashes.length}>`);
      i += 1;
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const ordered = !BULLET.test(line);
      const pattern = ordered ? NUMBERED : BULLET;
      const items = [];
      while (i < lines.length && pattern.test(lines[i] ?? "")) items.push(`<li>${inline(escapeHtml((pattern.exec(lines[i++] ?? "") ?? [])[1] ?? ""))}</li>`);
      out.push(`<${ordered ? "ol" : "ul"}>${items.join("")}</${ordered ? "ol" : "ul"}>`);
    } else {
      const para = [];
      while (i < lines.length && (lines[i] ?? "").trim() !== "" && !(lines[i] ?? "").trimStart().startsWith("```") && !HEADING.test(lines[i] ?? "") && !BULLET.test(lines[i] ?? "") && !NUMBERED.test(lines[i] ?? "")) {
        para.push(inline(escapeHtml((lines[i++] ?? "").trim())));
      }
      out.push(`<p>${para.join("<br>")}</p>`);
    }
  }
  return raw(out.join("\n"));
}
