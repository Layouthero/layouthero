// MCP client types — M3-08.
// JSON-RPC client over stdio/HTTP, connection registry, scoped permissions,
// SSRF controls (allowed hosts), untrusted output handling.
export type McpClientTransport = "stdio" | "http";

/** A line-framed JSON-RPC channel to a spawned stdio server (Node CLI / desktop only). */
export interface StdioChannel {
  send(line: string): void;
  lines: AsyncIterable<string>;
  close(): void;
}

export interface StdioSpec {
  command: string;
  args: string[];
}

/** Starts a stdio server process. Supplied by the host: browsers cannot spawn processes. */
export type StdioLauncher = (spec: StdioSpec) => Promise<StdioChannel>;

export interface McpClientOptions {
  transport: McpClientTransport;
  url?: string;
  allowedHosts?: string[];
  /** SSRF policy applied to `url` on connect and every request. Default: block private ranges. */
  ssrfPolicy?: SsrfPolicy;
  /** stdio: command to run through `stdioLauncher`. */
  command?: string;
  args?: string[];
  stdioLauncher?: StdioLauncher;
  /** Per-request timeout (ms). Default 15000. */
  timeoutMs?: number;
  /** Results larger than this are rejected (RESULT_TOO_LARGE). Default 256 KiB. */
  maxResultBytes?: number;
  /** Hosts whose https addresses may appear in results, besides the server's own origin. Default none. */
  resultHosts?: readonly string[];
  /** Pauses between attempts of `initialize` (http) and `tools/list` when the server was not reached. Tool calls are never repeated. */
  readRetryDelaysMs?: readonly number[];
  /** Bearer token for http, read per request and never stored or logged by the client. */
  getAuthToken?: () => Promise<string | undefined> | string | undefined;
  /** Name used in diagnostics. */
  label?: string;
  diagnostics?: import("./validate").DiagnosticsLog;
  fetchImpl?: typeof fetch;
}

export interface RequestOptions {
  /** Ends the wait; over HTTP the server is told. */
  signal?: AbortSignal;
}

export interface McpClient {
  connect(): Promise<void>;
  close(): void;
  request(method: string, params?: Record<string, unknown>, options?: RequestOptions): Promise<unknown>;
  listTools(options?: RequestOptions): Promise<Array<{ name: string; description: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown> }>>;
  /** Validated and sanitised: text parts only. Throws McpResultError for invalid results. */
  callTool(name: string, args?: Record<string, unknown>, options?: RequestOptions): Promise<unknown>;
  /** Same validation, returned with untrusted-text flags. */
  callToolChecked(name: string, args?: Record<string, unknown>, options?: RequestOptions): Promise<import("./validate").ValidatedToolResult>;
  isConnected(): boolean;
}

export interface Connection {
  id: string;
  transport: McpClientTransport;
  url?: string;
  command?: string;
  args?: string[];
  connectedAt: string;
  connected: boolean;
}

export interface SsrfPolicy {
  allowedHosts: string[];
  blockPrivateRanges: boolean;
}

export interface ConnectionRegistry {
  register(
    transport: McpClientTransport,
    url?: string,
    allowedHosts?: string[],
    stdio?: { command: string; args?: string[] },
  ): Connection;
  get(id: string): Connection | undefined;
  list(): Connection[];
  connect(id: string): Promise<McpClient>;
  disconnect(id: string): boolean;
  isAllowedHost(host: string): boolean;
  setSsrfPolicy(policy: SsrfPolicy): void;
  getSsrfPolicy(): SsrfPolicy;
}
