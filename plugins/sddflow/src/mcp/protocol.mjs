// The MCP methods the writer answers: initialize, ping, tools/list, tools/call.
import { ActionError } from "../actions/error.mjs";
import { INVALID_PARAMS, METHOD_NOT_FOUND, RpcError } from "./jsonrpc.mjs";

export const SUPPORTED_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

const reply = (text, isError) => ({ content: [{ type: "text", text }], isError });

export function makeHandler(tools, info) {
  const byName = new Map(tools.map((t) => [t.name, t]));

  const callTool = async (params) => {
    const name = isRecord(params) ? params.name : undefined;
    if (typeof name !== "string") throw new RpcError(INVALID_PARAMS, "tools/call needs a tool name");
    const tool = byName.get(name);
    if (!tool) throw new RpcError(INVALID_PARAMS, `unknown tool: ${name}`);
    const args = isRecord(params) && params.arguments !== undefined ? params.arguments : {};
    if (!isRecord(args)) return reply("arguments must be an object", true);
    try {
      const result = await tool.call(args);
      return reply(typeof result === "string" ? result : (JSON.stringify(result) ?? ""), false);
    } catch (error) {
      // ActionError and plain Error alike carry the message the model should see.
      return reply(error instanceof ActionError || error instanceof Error ? error.message : String(error), true);
    }
  };

  return async (method, params) => {
    if (method === "initialize") {
      const asked = isRecord(params) ? params.protocolVersion : undefined;
      const protocolVersion = typeof asked === "string" && SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0];
      return { protocolVersion, capabilities: { tools: {} }, serverInfo: { name: info.name, version: info.version } };
    }
    if (method === "ping") return {};
    if (method.startsWith("notifications/")) return undefined;
    if (method === "tools/list") {
      return { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) };
    }
    if (method === "tools/call") return callTool(params);
    throw new RpcError(METHOD_NOT_FOUND, `method not found: ${method}`);
  };
}
