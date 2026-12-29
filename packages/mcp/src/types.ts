// MCP types — M3-07 / C3-05.
// JSON-RPC 2.0 over stdio and remote (HTTP/SSE) transport.
// External client discovers versioned read/propose/apply/reject/undo/render tools;
// scope and auth enforced.
import type { DocumentSnapshot, DocumentStore } from "@layouthero/core";
import type { PermissionManager } from "@layouthero/permissions";
export type McpTransport = "stdio" | "http" | "sse";

export interface McpJsonRpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: string;
  params?: Record<string, unknown>;
}

export interface McpJsonRpcResult {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export type McpToolHandler = (args: Record<string, unknown>, session: McpSession) => Promise<unknown>;

export interface McpTool {
  name: string;
  version?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: McpToolHandler;
  requiredScope: "preview" | "write" | "undo_redo";
}

export interface McpSession {
  id: string;
  transport: McpTransport;
  actorId: string;
  actorKind: string;
  connectedAt: string;
  lastActivityAt: string;
}

export interface McpServerOptions {
  transport: McpTransport;
  /** The version of the program, told to a client that connects. */
  version?: string;
  port?: number;
  path?: string;
  actorId?: string;
  actorKind?: string;
  permissions?: PermissionManager;
}

export interface McpServer {
  start(): Promise<void>;
  stop(): Promise<void>;
  registerTool(tool: McpTool): void;
  listTools(): McpTool[];
  handleRequest(raw: string): Promise<string | null>;
  isListening(): boolean;
}

export interface McpStdioIo {
  lines: AsyncIterable<string>;
  writeLine: (line: string) => void;
}

export interface McpApprovalGateOptions {
  permissions: PermissionManager;
  /** When false the gate is disabled; default true when options.approval is provided. */
  require_approval?: boolean;
  /** Approval lifetime offered to clients (informational metadata). */
  ttl_ms?: number;
  /** Human/host identity recorded on approvals created by the consent authority. */
  issued_by?: string;
  /** Clock override (ISO string) for deterministic expiry checks. */
  now?: () => string;
}

export interface McpAppliedInfo {
  store: DocumentStore;
  proposal_id: string;
  actor_id: string;
}

export interface BuildDefaultToolsOptions {
  approval?: McpApprovalGateOptions;
  /** Let the agent see hidden layers. Private and confidential ones stay withheld. */
  includeHidden?: boolean;
  /** The SHA-256 of the files that come with the design now. Given, a proposal that needs another one is refused. */
  files?: () => readonly string[];
  /**
   * Called with the document a proposal makes, before the store takes it over (e.g. to write it to a file).
   * A throw fails the tool call and leaves the store and the proposal as they were.
   */
  beforeCommit?: (next: DocumentSnapshot) => void;
  /** Called after a proposal is applied. A throw fails the tool call, but the change stays in the store. */
  onApplied?: (info: McpAppliedInfo) => void | Promise<void>;
}

export interface BuildDocumentWideToolsOptions extends BuildDefaultToolsOptions {
  /**
   * Runs `step` and throws when it takes too long (a regular expression can). Without it, `rename_layers` takes
   * no regular expression.
   */
  runBounded?: <T>(step: () => T) => T;
}
