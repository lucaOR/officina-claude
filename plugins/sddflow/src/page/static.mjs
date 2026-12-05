import { readFile, realpath, stat } from "node:fs/promises";
import { extname, join, sep } from "node:path";

/** Sent with every response of the page server's static side. */
export const STATIC_HEADERS = {
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "cache-control": "no-store",
};

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

/** The static 404, with the same headers as a hit. */
export const notFound = () => new Response("not found", { status: 404, headers: { ...STATIC_HEADERS, "content-type": "text/plain; charset=utf-8" } });

/** The file a path names under a folder, or null: segments with `..`, `.`, a backslash, a NUL or an empty part are refused, and the real path must stay inside the folder. */
async function fileUnder(dir, rest) {
  let decoded;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (decoded === "" || decoded.includes("\0") || decoded.includes("\\")) return null;
  const parts = decoded.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  try {
    const base = await realpath(dir);
    const real = await realpath(join(base, ...parts));
    if (!real.startsWith(base + sep) || !(await stat(real)).isFile()) return null;
    return real;
  } catch {
    return null;
  }
}

/**
 * The file a request path names, as a Response, or null for a 404. `root` is the folder holding `page/web` and `core`
 * (the plugin's `src`). `/` and `/index.html` give the page, `/web/<p>` a file of `page/web`, `/core/<p>.mjs` a module of
 * `core`. Every file goes out as its bytes, so the browser runs the same source Node does.
 */
export async function serveStatic(pathname, root) {
  let file;
  if (pathname === "/" || pathname === "/index.html") file = await fileUnder(join(root, "page", "web"), "index.html");
  else if (pathname.startsWith("/web/")) file = await fileUnder(join(root, "page", "web"), pathname.slice("/web/".length));
  else if (pathname.startsWith("/core/") && pathname.endsWith(".mjs")) file = await fileUnder(join(root, "core"), pathname.slice("/core/".length));
  else file = null;
  if (!file) return null;
  const type = TYPES[extname(file)];
  if (!type) return null;
  const bytes = await readFile(file);
  return new Response(new Uint8Array(bytes), { headers: { ...STATIC_HEADERS, "content-type": type } });
}
