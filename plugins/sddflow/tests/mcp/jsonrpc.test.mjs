import { describe, expect, it } from "../helpers/expect.mjs";
import { RpcError, serveStdio } from "../../src/mcp/jsonrpc.mjs";

const run = async (chunks, handler) => {
  const out = [];
  const logs = [];
  async function* input() {
    for (const c of chunks) yield c;
  }
  await serveStdio(handler, { input: input(), write: (l) => out.push(l), log: (s) => logs.push(s) });
  return { out: out.map((l) => JSON.parse(l)), raw: out, logs };
};
const echo = async (method, params) => {
  if (method === "echo") return params;
  if (method === "boom") throw new Error("kaboom");
  if (method === "bad") throw new RpcError(-32602, "bad params");
  throw new RpcError(-32601, "no such method");
};
const req = (id, method, params = {}) => JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";

describe("serveStdio", () => {
  it("answers two messages in one chunk", async () => {
    const { out } = await run([req(1, "echo", { a: 1 }) + req(2, "echo", { a: 2 })], echo);
    expect(out).toEqual([
      { jsonrpc: "2.0", id: 1, result: { a: 1 } },
      { jsonrpc: "2.0", id: 2, result: { a: 2 } },
    ]);
  });

  it("answers one message split across three chunks", async () => {
    const line = req(7, "echo", { x: "héllo" });
    const buf = Buffer.from(line);
    const cut1 = 10;
    const cut2 = line.indexOf("é") + 1; // inside the two-byte character
    const { out } = await run([buf.subarray(0, cut1), buf.subarray(cut1, cut2), buf.subarray(cut2)], echo);
    expect(out).toEqual([{ jsonrpc: "2.0", id: 7, result: { x: "héllo" } }]);
  });

  it("answers a final line that has no newline", async () => {
    const { out } = await run([req(1, "echo").trimEnd()], echo);
    expect(out).toHaveLength(1);
  });

  it("answers invalid JSON with -32700 and keeps serving", async () => {
    const { out } = await run(["{nope\n", req(2, "echo")], echo);
    expect(out[0]).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32700 } });
    expect(out[1]).toMatchObject({ id: 2, result: {} });
  });

  it("drops a 5 MB line split across chunks, logs, and serves the next line", async () => {
    const big = "x".repeat(1024 * 1024);
    const { out, logs } = await run([big, big, big, big, big, "\n", req(3, "echo")], echo);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: null, error: { code: -32700 } });
    expect(out[1]).toMatchObject({ id: 3, result: {} });
    expect(logs.length).toBeGreaterThanOrEqual(1);
  });

  it("skips the rest of an oversize line, even bytes that look like a request, up to its newline", async () => {
    const over = "x".repeat(4 * 1024 * 1024 + 10); // the drop fires inside this chunk
    const lookalike = '{"jsonrpc":"2.0","id":99,"method":"echo"}';
    const { out, logs } = await run([over, "yy", lookalike, "\n" + req(3, "echo")], echo);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ id: null, error: { code: -32700 } });
    expect(out[1]).toMatchObject({ id: 3, result: {} });
    expect(logs).toHaveLength(1);
  });

  it("refuses an array with -32600", async () => {
    const { out } = await run(['[{"jsonrpc":"2.0","id":1,"method":"echo"}]\n'], echo);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: null, error: { code: -32600 } });
  });

  it("refuses a message without a method with -32600", async () => {
    const { out } = await run(['{"jsonrpc":"2.0","id":4}\n'], echo);
    expect(out[0]).toMatchObject({ id: 4, error: { code: -32600 } });
  });

  it("sends no reply to a notification, even when the handler throws", async () => {
    const note = (m) => JSON.stringify({ jsonrpc: "2.0", method: m }) + "\n";
    const { out } = await run([note("echo"), note("boom"), note("missing")], echo);
    expect(out).toEqual([]);
  });

  it("answers an unknown method with -32601", async () => {
    const { out } = await run([req(5, "missing")], echo);
    expect(out[0]).toMatchObject({ id: 5, error: { code: -32601, message: "no such method" } });
  });

  it("keeps an RpcError code from the handler", async () => {
    const { out } = await run([req(5, "bad")], echo);
    expect(out[0]).toMatchObject({ id: 5, error: { code: -32602 } });
  });

  it("turns a plain Error into -32603 without crashing", async () => {
    const { out, logs } = await run([req(6, "boom"), req(7, "echo")], echo);
    expect(out[0]).toMatchObject({ id: 6, error: { code: -32603 } });
    expect(out[1]).toMatchObject({ id: 7, result: {} });
    expect(logs.join("")).toContain("kaboom");
  });

  it("runs requests concurrently and writes each reply as one whole line", async () => {
    const slow = async (method) => {
      await new Promise((r) => setTimeout(r, method === "slow" ? 40 : 0));
      return method;
    };
    const { out, raw } = await run([req(1, "slow") + req(2, "fast")], slow);
    expect(out.map((m) => m.id)).toEqual([2, 1]);
    expect(out.map((m) => m.result)).toEqual(["fast", "slow"]);
    expect(raw.every((l) => !l.includes("\n"))).toBe(true);
  });
});
