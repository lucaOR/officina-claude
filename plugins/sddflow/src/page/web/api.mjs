/** One element of `GET /api/initiatives`. `stage` is null for an old-format or broken initiative. */

/** One element of `GET /api/jobs`: the queued job and how it stands. Re-declared here, because browser code imports nothing from `src/state`. */

/** `GET /api/page`. */

/** What a failed request throws: the HTTP status (0 when the server was not reached) and the server's message. */
export class ApiError extends Error {
   status;
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function send(url, init) {
  let res;
  try {
    res = await fetch(url, { ...init, credentials: "same-origin" });
  } catch {
    throw new ApiError(0, "the page server did not answer");
  }
  const text = await res.text();
  let body = null;
  try {
    body = text === "" ? null : JSON.parse(text);
  } catch {
    /* a non-JSON answer keeps the status text below */
  }
  if (!res.ok) {
    const message = typeof body === "object" && body !== null && "error" in body && typeof body.error === "string" ? body.error : `${res.status} ${res.statusText}`.trim();
    throw new ApiError(res.status, message);
  }
  return body;
}

/** GET a same-origin JSON route; a failure throws an `ApiError`. */
export const getJson = (url) => send(url, {});

/** POST a JSON body to a same-origin route; the browser adds the Origin header the server requires. */
export const postJson = (url, body) =>
  send(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
