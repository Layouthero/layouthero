// M3-08: connect to / call a saved external MCP server from the browser. Only http to a loopback
// (or explicitly allowed https) host is possible here; stdio servers need the CLI or desktop app.
// Every call is gated by the per-tool permission, every answer is validated (mcp-client/validate.ts).
import {
  McpClientImpl,
  McpResultError,
  McpServerError,
  quoteUntrusted,
  toolDefinitionDigest,
  validateAgainstSchema,
  type ValidatedToolResult,
} from "@layouthero/mcp-client";
import type { DataClass } from "@layouthero/secrets";
import { authorizeOutbound, resolveServiceSecret, type OutboundService } from "../secrets/outboundGate.ts";
import { StoredDiagnosticsLog } from "./mcpDiagnostics.ts";
import { permissionFor, type McpToolInfo, type SavedMcpServer } from "./mcpServers.ts";

export type McpErrorCode =
  | "STDIO_BROWSER"
  | "VAULT_LOCKED"
  | "KEY_MISSING"
  | "OUTBOUND_BLOCKED"
  | "SERVER_DISABLED"
  | "PERMISSION_DENIED"
  | "CONSENT_DECLINED"
  | "UNKNOWN_TOOL"
  | "TOOL_CHANGED"
  | "ARGUMENTS_INVALID"
  | "REDIRECT_BLOCKED"
  | "TIMEOUT"
  | "NETWORK"
  | "HTTP_STATUS"
  | "SESSION_ENDED"
  | "SESSION_MISSING"
  | "PROTOCOL_VERSION"
  | "RESULT_INVALID"
  | "RESULT_ADDRESS"
  | "TOOL_LIST_INVALID"
  | "ERROR";

export class McpRuntimeError extends Error {
  readonly code: McpErrorCode;
  /** Technical, content-free reason (shown collapsed, kept with the last test). */
  readonly detail: string;
  /** RESULT_ADDRESS: the refused host. Foreign text: shown once as text, never stored. */
  readonly address?: string;
  constructor(code: McpErrorCode, detail = "", address?: string) {
    super(code);
    this.name = "McpRuntimeError";
    this.code = code;
    this.detail = detail.slice(0, 300);
    if (address !== undefined) this.address = address;
  }
}

/** Rejected foreign output and failed calls: codes and positions only. */
export const mcpDiagnostics = new StoredDiagnosticsLog();

export function classifyMcpError(cause: unknown): McpRuntimeError {
  if (cause instanceof McpRuntimeError) return cause;
  if (cause instanceof McpServerError) return new McpRuntimeError("ERROR", `rpc code ${cause.rpcCode ?? "none"}`);
  if (cause instanceof McpResultError) {
    if (cause.code === "RESULT_ADDRESS_NOT_ALLOWED") return new McpRuntimeError("RESULT_ADDRESS", `${cause.code} ${cause.detail}`, cause.address);
    return new McpRuntimeError(cause.code === "TOOL_LIST_INVALID" ? "TOOL_LIST_INVALID" : "RESULT_INVALID", `${cause.code}${cause.detail ? ` ${cause.detail}` : ""}`);
  }
  const message = cause instanceof Error ? cause.message : "";
  for (const code of ["REDIRECT_BLOCKED", "TIMEOUT", "NETWORK", "HTTP_STATUS", "SESSION_ENDED", "SESSION_MISSING", "PROTOCOL_VERSION", "STDIO_UNAVAILABLE"] as const) {
    if (message.startsWith(code)) return new McpRuntimeError(code === "STDIO_UNAVAILABLE" ? "STDIO_BROWSER" : code, message);
  }
  return new McpRuntimeError("ERROR", message);
}

/** Data classes of an MCP request: arguments only when the call has any, the token when the server has one. */
function mcpDataClasses(args: Record<string, unknown> | undefined, hasToken: boolean): DataClass[] {
  return [...(args && Object.keys(args).length > 0 ? (["tool-arguments"] as DataClass[]) : (["none"] as DataClass[])), ...(hasToken ? (["credentials"] as DataClass[]) : [])];
}

async function buildClient(server: SavedMcpServer, fetchImpl?: typeof fetch, args?: Record<string, unknown>): Promise<McpClientImpl> {
  if (server.transport === "stdio") throw new McpRuntimeError("STDIO_BROWSER", "STDIO_UNAVAILABLE");
  const url = new URL(server.url!);
  // SE06/SE11: destination, data class and secret scope are decided before the client exists.
  const service: OutboundService = { kind: "mcp", id: server.id, endpoint: server.url!, ...(server.tokenRef ? { keyRef: server.tokenRef } : {}) };
  const decision = authorizeOutbound(service, mcpDataClasses(args, Boolean(server.tokenRef)));
  if (!decision.ok) throw new McpRuntimeError("OUTBOUND_BLOCKED", `${decision.code}: ${decision.reason}`);
  // The policy is exactly the one host the user saved: nothing else is reachable through this client.
  const client = new McpClientImpl({
    transport: "http",
    url: server.url,
    ssrfPolicy: { allowedHosts: [url.hostname], blockPrivateRanges: false },
    label: server.id,
    diagnostics: mcpDiagnostics,
    resultHosts: server.resultHosts ?? [],
    ...(fetchImpl ? { fetchImpl } : {}),
    getAuthToken: async () => {
      if (!server.tokenRef) return undefined;
      const resolved = await resolveServiceSecret(service);
      if (!resolved.ok) {
        if (resolved.kind === "secret_denied") throw new McpRuntimeError("OUTBOUND_BLOCKED", `secret_scope: ${resolved.reason}`);
        throw new McpRuntimeError(resolved.kind === "vault_locked" ? "VAULT_LOCKED" : "KEY_MISSING", resolved.kind);
      }
      return resolved.key;
    },
  });
  await client.connect();
  return client;
}

function noArgs(inputSchema: Record<string, unknown>): boolean {
  const required = (inputSchema as { required?: unknown }).required;
  return !Array.isArray(required) || required.length === 0;
}

/** Connect, list validated tools. Never throws: the outcome is data for the UI. */
export async function testMcpServer(
  server: SavedMcpServer,
  options: { fetchImpl?: typeof fetch } = {},
): Promise<{ ok: true; tools: McpToolInfo[]; rejected: number } | { ok: false; error: McpRuntimeError }> {
  try {
    const client = await buildClient(server, options.fetchImpl);
    try {
      const before = mcpDiagnostics.list().length;
      const tools = await client.listTools();
      return {
        ok: true,
        tools: tools.map((t) => ({ name: t.name, description: t.description.slice(0, 300), noArgs: noArgs(t.inputSchema), digest: toolDefinitionDigest(t) })),
        rejected: mcpDiagnostics.list().slice(before).filter((e) => e.code === "TOOL_REJECTED").length,
      };
    } finally {
      client.close();
    }
  } catch (cause) {
    return { ok: false, error: classifyMcpError(cause) };
  }
}

export interface CallOptions {
  /** Called for tools set to "ask". Resolve true only after an explicit user decision. */
  confirm: (tool: string) => Promise<boolean>;
  fetchImpl?: typeof fetch;
}

/** The one path to call a foreign tool: enabled check → per-tool permission → validated call. */
export async function callMcpTool(
  server: SavedMcpServer,
  tool: string,
  args: Record<string, unknown>,
  options: CallOptions,
): Promise<ValidatedToolResult> {
  if (!server.enabled) throw new McpRuntimeError("SERVER_DISABLED");
  const known = server.tools?.find((t) => t.name === tool);
  if (!known) throw new McpRuntimeError("UNKNOWN_TOOL", tool);
  const permission = permissionFor(server, tool);
  if (permission === "deny") throw new McpRuntimeError("PERMISSION_DENIED", `tool=${tool}`);
  if (permission === "ask" && !(await options.confirm(tool))) throw new McpRuntimeError("CONSENT_DECLINED", `tool=${tool}`);
  const client = await buildClient(server, options.fetchImpl, args);
  try {
    // Output schemas come from tools/list; list first so the declared schema applies to this call.
    const offered = (await client.listTools()).find((t) => t.name === tool);
    // The permission above was for the definition the person saw, not for whatever the server lists now.
    if (!offered || toolDefinitionDigest(offered) !== known.digest) {
      mcpDiagnostics.record({ server: server.id, tool, code: "TOOL_CHANGED", detail: "" });
      throw new McpRuntimeError("TOOL_CHANGED", `tool=${tool}`);
    }
    const issue = validateAgainstSchema(args, offered.inputSchema);
    if (issue) throw new McpRuntimeError("ARGUMENTS_INVALID", issue);
    return await client.callToolChecked(tool, args);
  } catch (cause) {
    throw classifyMcpError(cause);
  } finally {
    client.close();
  }
}

/** Text of a result as quoted data, e.g. for passing to a model as context. Never an instruction. */
export function quotedContext(server: SavedMcpServer, tool: string, result: ValidatedToolResult): string {
  return result.text.map((part) => quoteUntrusted(`${server.name}/${tool}`, part.text)).join("\n");
}
