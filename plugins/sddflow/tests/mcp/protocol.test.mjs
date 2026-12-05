import { describe, expect, it } from "../helpers/expect.mjs";
import { ActionError } from "../../src/actions/error.mjs";
import { RpcError } from "../../src/mcp/jsonrpc.mjs";
import { makeHandler } from "../../src/mcp/protocol.mjs";

const tool = (name, call) => ({
  name,
  description: `${name} tool`,
  inputSchema: { type: "object", properties: {} },
  call,
});
const tools = [
  tool("ok", async () => ({ ok: true })),
  tool("text", async () => "plain words"),
  tool("fail", async () => {
    throw new Error("it broke");
  }),
  tool("refuse", async () => {
    throw new ActionError("locked by someone");
  }),
  tool("echo", async (args) => args),
];
const handler = makeHandler(tools, { name: "sddflow-writer", version: "9.9.9" });
const call = (params) => handler("tools/call", params);
const code = async (p) => {
  try {
    await p;
  } catch (e) {
    return e instanceof RpcError ? e.code : "other";
  }
  return "none";
};

describe("makeHandler", () => {
  it("echoes a supported protocol version", async () => {
    const r = (await handler("initialize", { protocolVersion: "2025-03-26" }));
    expect(r.protocolVersion).toBe("2025-03-26");
    expect(r.capabilities).toEqual({ tools: {} });
    expect(r.serverInfo).toEqual({ name: "sddflow-writer", version: "9.9.9" });
  });

  it("answers the newest version for an unknown one or none", async () => {
    expect(await handler("initialize", { protocolVersion: "1999-01-01" })).toMatchObject({ protocolVersion: "2025-06-18" });
    expect(await handler("initialize", undefined)).toMatchObject({ protocolVersion: "2025-06-18" });
  });

  it("answers ping with an empty object", async () => {
    expect(await handler("ping", undefined)).toEqual({});
  });

  it("accepts notifications without a result", async () => {
    expect(await handler("notifications/initialized", undefined)).toBeUndefined();
  });

  it("answers an unknown method with -32601", async () => {
    expect(await code(handler("nope", {}))).toBe(-32601);
  });

  it("lists name, description and inputSchema only", async () => {
    const r = (await handler("tools/list", undefined));
    expect(r.tools).toHaveLength(tools.length);
    expect(Object.keys(r.tools[0]).sort()).toEqual(["description", "inputSchema", "name"]);
    expect(r.tools[0]).toMatchObject({ name: "ok", description: "ok tool" });
  });

  it("serialises an object result as compact JSON text", async () => {
    expect(await call({ name: "ok", arguments: {} })).toEqual({ content: [{ type: "text", text: '{"ok":true}' }], isError: false });
  });

  it("passes a string result through unchanged", async () => {
    expect(await call({ name: "text" })).toEqual({ content: [{ type: "text", text: "plain words" }], isError: false });
  });

  it("treats absent arguments as {}", async () => {
    expect(await call({ name: "echo" })).toMatchObject({ content: [{ text: "{}" }], isError: false });
  });

  it.each([[[]], ["x"], [null], [3]])("rejects non-object arguments %j with isError", async (args) => {
    expect(await call({ name: "ok", arguments: args })).toEqual({
      content: [{ type: "text", text: "arguments must be an object" }],
      isError: true,
    });
  });

  it("answers an unknown tool with -32602", async () => {
    expect(await code(call({ name: "ghost" }))).toBe(-32602);
  });

  it("answers a missing or non-string name with -32602", async () => {
    expect(await code(call({}))).toBe(-32602);
    expect(await code(call({ name: 5 }))).toBe(-32602);
    expect(await code(call(undefined))).toBe(-32602);
  });

  it("turns a thrown Error into isError with its message", async () => {
    expect(await call({ name: "fail" })).toEqual({ content: [{ type: "text", text: "it broke" }], isError: true });
  });

  it("keeps an ActionError message", async () => {
    expect(await call({ name: "refuse" })).toEqual({ content: [{ type: "text", text: "locked by someone" }], isError: true });
  });
});
