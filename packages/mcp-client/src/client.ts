// MCP client — M3-08.
// JSON-RPC 2.0 client over in-memory (McpServer), line-framed stdio (host-supplied launcher)
// and Streamable HTTP (httpSession.ts). Every response from a foreign server is validated
// (size, plain data, output schema) before a caller sees it: see validate.ts.
import type { McpServer } from "@layouthero/mcp";
import type { McpClient, McpClientOptions, McpClientTransport, RequestOptions, SsrfPolicy, StdioChannel } from "./types";
import { HttpSession } from "./httpSession";
import { isHostAllowed } from "./ssrf";
import {
  DEFAULT_MAX_RESULT_BYTES,
  DiagnosticsLog,
  McpResultError,
  McpServerError,
  toPlainData,
  toSanitizedMcpResult,
  validateToolList,
  validateToolResult,
  type ForeignTool,
  type ValidatedToolResult,
} from "./validate";

/** Pauses before the 2nd and 3rd attempt of a read that did not reach the server. */
const READ_RETRY_DELAYS_MS = [200, 600];
const isTransient = (error: unknown): boolean => error instanceof Error && /^(NETWORK:|HTTP_STATUS: 50[234]$)/.test(error.message);

let requestId = 0;

function nextId(): string {
  return `client-${++requestId}`;
}

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };

export class McpClientImpl implements McpClient {
  private transport: McpClientTransport;
  private url?: string;
  private server?: McpServer;
  private connected = false;
  private ssrfPolicy: SsrfPolicy;
  private options: McpClientOptions;
  private channel?: StdioChannel;
  private http?: HttpSession;
  private pending = new Map<string, Pending>();
  private tools = new Map<string, ForeignTool>();
  readonly diagnostics: DiagnosticsLog;

  constructor(options: McpClientOptions) {
    this.options = options;
    this.transport = options.transport;
    this.url = options.url;
    this.diagnostics = options.diagnostics ?? new DiagnosticsLog();
    this.ssrfPolicy = options.ssrfPolicy ?? {
      allowedHosts: options.allowedHosts ?? [],
      blockPrivateRanges: true,
    };
  }

  private get maxBytes(): number {
    return this.options.maxResultBytes ?? DEFAULT_MAX_RESULT_BYTES;
  }

  private get label(): string {
    return this.options.label ?? this.url ?? this.options.command ?? this.transport;
  }

  private assertUrlAllowed(): void {
    if (!this.url) return;
    let host: string;
    try {
      host = new URL(this.url).hostname;
    } catch {
      throw new Error(`Invalid MCP url '${this.url}'`);
    }
    if (!isHostAllowed(host, this.ssrfPolicy)) {
      throw new Error(`Host '${host}' not allowed by SSRF policy`);
    }
  }

  bindServer(server: McpServer): void {
    this.server = server;
  }

  async connect(): Promise<void> {
    if (this.transport === "http" && !this.url) {
      throw new Error("HTTP transport requires a url");
    }
    if (this.transport === "http") {
      this.assertUrlAllowed();
      if (this.server) {
        this.connected = true;
        return;
      }
      this.http?.close();
      const http = (this.http = new HttpSession({
        url: this.url!,
        assertAllowed: () => this.assertUrlAllowed(),
        maxBytes: this.maxBytes,
        timeoutMs: this.options.timeoutMs ?? 15_000,
        nextId,
        getAuthToken: this.options.getAuthToken,
        fetchImpl: this.options.fetchImpl,
      }));
      this.connected = true;
      try {
        await this.withRetry(() => http.open());
      } catch (error) {
        this.close();
        throw error;
      }
      return;
    }
    if (this.transport === "stdio" && !this.server) {
      const launcher = this.options.stdioLauncher;
      if (!launcher || !this.options.command) {
        throw new Error("STDIO_UNAVAILABLE: stdio servers can only be started by the CLI or desktop app");
      }
      this.channel = await launcher({ command: this.options.command, args: this.options.args ?? [] });
      void this.readLoop(this.channel);
      this.connected = true;
      try {
        await this.rpc("initialize", {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "layouthero", version: "0.1.0" },
        });
        this.channel.send(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
      } catch (error) {
        this.close();
        throw error;
      }
      return;
    }
    this.connected = true;
  }

  close(): void {
    this.connected = false;
    this.server = undefined;
    this.channel?.close();
    this.channel = undefined;
    this.http?.close();
    this.http = undefined;
    for (const [, p] of this.pending) {
      clearTimeout(p.timer);
      p.reject(new Error("Client closed"));
    }
    this.pending.clear();
  }

  isConnected(): boolean {
    return this.connected;
  }

  private async readLoop(channel: StdioChannel): Promise<void> {
    try {
      for await (const line of channel.lines) {
        if (line.length > this.maxBytes * 2) {
          // The dropped line names no request, so nothing that waits can still be answered safely.
          for (const [id, p] of this.pending) {
            clearTimeout(p.timer);
            p.reject(new McpResultError("RESULT_TOO_LARGE", "stdio line is too long", `chars=${line.length}`));
            this.pending.delete(id);
          }
          continue;
        }
        let msg: { id?: unknown; result?: unknown; error?: { code?: unknown; message?: unknown } };
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (typeof msg?.id !== "string") continue;
        const p = this.pending.get(msg.id);
        if (!p) continue;
        this.pending.delete(msg.id);
        clearTimeout(p.timer);
        if (msg.error) p.reject(new McpServerError(msg.error));
        else p.resolve(msg.result);
      }
    } catch {
      /* channel ended */
    } finally {
      for (const [id, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(new Error("STDIO_CLOSED: the server process ended"));
        this.pending.delete(id);
      }
      this.connected = false;
    }
  }

  private rpc(method: string, params?: Record<string, unknown>): Promise<unknown> {
    const channel = this.channel!;
    const id = nextId();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`TIMEOUT: no response to ${method}`));
      }, this.options.timeoutMs ?? 15_000);
      this.pending.set(id, { resolve, reject, timer });
      channel.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }

  private async jsonRpc(method: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (this.channel) return this.rpc(method, params);
    if (this.http) return this.http.request(method, params, signal);
    if (this.server) {
      const raw = await this.server.handleRequest(
        JSON.stringify({ jsonrpc: "2.0", id: nextId(), method, params })
      );
      if (!raw) throw new Error(`No response for method ${method}`);
      const parsed = JSON.parse(raw);
      if (parsed.error) throw new McpServerError(parsed.error);
      return parsed.result;
    }
    throw new Error("No transport bound");
  }

  async request(method: string, params?: Record<string, unknown>, options: RequestOptions = {}): Promise<unknown> {
    if (!this.connected) throw new Error("Client not connected");
    return this.jsonRpc(method, params, options.signal);
  }

  /** Repeats a request that changes nothing on the server when it did not get through. An answer is never retried. */
  private async withRetry<T>(read: () => Promise<T>): Promise<T> {
    const delays = this.options.readRetryDelaysMs ?? READ_RETRY_DELAYS_MS;
    let renewed = false;
    for (let attempt = 0; ; ) {
      try {
        return await read();
      } catch (error) {
        if (!renewed && this.connected && error instanceof Error && error.message.startsWith("SESSION_ENDED")) {
          renewed = true; // the next attempt opens a new session
          continue;
        }
        if (!isTransient(error) || attempt >= delays.length || !this.connected) return this.fail(error);
        await new Promise((resolve) => setTimeout(resolve, delays[attempt++]));
      }
    }
  }

  /** Keeps codes only: neither the server's error text nor any part of a result. */
  private fail(error: unknown, tool?: string): never {
    if (error instanceof McpResultError) {
      this.diagnostics.record({ server: this.label, ...(tool ? { tool } : {}), code: error.code, detail: error.detail });
    } else if (error instanceof McpServerError) {
      this.diagnostics.record({ server: this.label, ...(tool ? { tool } : {}), code: "SERVER_ERROR", detail: `rpc code ${error.rpcCode ?? "none"}` });
    } else if (error instanceof Error) {
      const known = /^(TIMEOUT|NETWORK|REDIRECT_BLOCKED|HTTP_STATUS|STDIO_CLOSED|SESSION_ENDED|SESSION_MISSING|PROTOCOL_VERSION|CANCELLED)(?:: (\d{3})$)?/.exec(error.message);
      if (known) this.diagnostics.record({ server: this.label, ...(tool ? { tool } : {}), code: known[1]!, detail: known[2] ?? "" });
    }
    throw error;
  }

  async listTools(options: RequestOptions = {}): Promise<ForeignTool[]> {
    if (this.http && this.connected && !this.http.hasTools) {
      this.diagnostics.record({ server: this.label, code: "TOOLS_NOT_OFFERED", detail: "" });
      this.tools = new Map();
      return [];
    }
    const res = await this.withRetry(() => this.request("tools/list", undefined, options));
    try {
      const { tools, rejected } = validateToolList(res, this.maxBytes);
      for (const r of rejected) this.diagnostics.record({ server: this.label, tool: r.name, code: "TOOL_REJECTED", detail: r.reason });
      this.tools = new Map(tools.map((t) => [t.name, t]));
      return tools;
    } catch (error) {
      return this.fail(error);
    }
  }

  async callToolChecked(name: string, args?: Record<string, unknown>, options: RequestOptions = {}): Promise<ValidatedToolResult> {
    // Sent once: a call whose answer was lost may have done its work, and "read only" is only the server's claim.
    const res = await this.request("tools/call", { name, arguments: args ?? {} }, options).catch((error) => this.fail(error, name));
    try {
      return validateToolResult(res, {
        maxBytes: this.maxBytes,
        outputSchema: this.tools.get(name)?.outputSchema,
        addresses: { ...(this.url ? { ownOrigin: new URL(this.url).origin } : {}), hosts: this.options.resultHosts ?? [] },
      });
    } catch (error) {
      return this.fail(error, name);
    }
  }

  async callTool(name: string, args?: Record<string, unknown>, options: RequestOptions = {}): Promise<unknown> {
    const checked = await this.callToolChecked(name, args, options);
    return toSanitizedMcpResult(checked);
  }
}

export { toPlainData };
