// Line-delimited JSON-RPC 2.0 over a byte stream. Knows lines and envelopes, nothing about MCP.

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;

export const MAX_LINE_BYTES = 4 * 1024 * 1024;

/** A protocol error the handler wants sent to the caller with a specific code. */
export class RpcError extends Error {
  code;
  constructor(code, message) {
    super(message);
    this.name = "RpcError";
    this.code = code;
  }
}

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Reads lines from io.input, runs each request through the handler, and resolves once input ended and every call settled. */
export async function serveStdio(handler, io) {
  const pending = new Set();

  const send = (message) => {
    io.write(JSON.stringify({ jsonrpc: "2.0", ...message }));
  };
  const fail = (id, code, message) => send({ id, error: { code, message } });

  const dispatch = async (msg) => {
    const hasId = msg.id !== undefined;
    const id = hasId ? (msg.id) : null;
    if (typeof msg.method !== "string") {
      if (hasId) fail(id, INVALID_REQUEST, "method must be a string");
      else io.log("dropped a notification without a method\n");
      return;
    }
    try {
      const result = await handler(msg.method, msg.params);
      if (hasId) send({ id, result: result === undefined ? {} : result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!hasId) {
        io.log(`notification ${msg.method} failed: ${message}\n`);
      } else if (error instanceof RpcError) {
        fail(id, error.code, error.message);
      } else {
        io.log(`${msg.method} failed: ${error instanceof Error && error.stack ? error.stack : message}\n`);
        fail(id, INTERNAL_ERROR, message);
      }
    }
  };

  const onLine = (line) => {
    const text = line.toString("utf8").trim();
    if (text === "") return;
    let msg;
    try {
      msg = JSON.parse(text);
    } catch {
      fail(null, PARSE_ERROR, "invalid JSON");
      return;
    }
    if (Array.isArray(msg)) {
      fail(null, INVALID_REQUEST, "batches are not supported");
      return;
    }
    if (!isRecord(msg)) {
      fail(null, INVALID_REQUEST, "a message must be a JSON object");
      return;
    }
    const call = dispatch(msg).finally(() => pending.delete(call));
    pending.add(call);
  };

  let parts = [];
  let size = 0;
  let skipping = false;

  const append = (piece) => {
    parts.push(piece);
    size += piece.length;
    if (size > MAX_LINE_BYTES) {
      parts = [];
      size = 0;
      skipping = true;
      io.log(`dropped a line over ${MAX_LINE_BYTES} bytes\n`);
      fail(null, PARSE_ERROR, "line too long");
    }
  };

  for await (const chunk of io.input) {
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    let start = 0;
    while (start <= buf.length) {
      const nl = buf.indexOf(0x0a, start);
      const end = nl === -1 ? buf.length : nl;
      if (!skipping && end > start) append(buf.subarray(start, end));
      if (nl === -1) break;
      if (skipping) skipping = false;
      else {
        const line = Buffer.concat(parts);
        parts = [];
        size = 0;
        onLine(line);
      }
      start = nl + 1;
    }
  }
  if (!skipping && size > 0) onLine(Buffer.concat(parts));

  while (pending.size > 0) await Promise.all([...pending]);
}
