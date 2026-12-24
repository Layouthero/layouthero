// Connection registry — M3-08.
// Register/connect/disconnect MCP connections with SSRF controls (allowed hosts).
import type { McpClientTransport, Connection, SsrfPolicy, ConnectionRegistry, StdioLauncher } from "./types";
import { McpClientImpl } from "./client";
import { isHostAllowed } from "./ssrf";
import type { McpServer } from "@layouthero/mcp";
import { DiagnosticsLog } from "./validate";

export interface ConnectionRegistryOptions {
  /** Starts a real stdio server process (Node CLI / desktop). Without it, stdio connect fails honestly. */
  stdioLauncher?: StdioLauncher;
  /** In-process server for a stdio connection (tests, embedded use). Its tools are what the client sees. */
  stdioServerFactory?: (conn: Connection) => McpServer | Promise<McpServer>;
  diagnostics?: DiagnosticsLog;
}

function createId(): string {
  return `conn-${crypto.randomUUID?.() ?? fallbackId()}`;
}

function fallbackId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/[+/=]/g, "").slice(0, 22);
}

export class ConnectionRegistryImpl implements ConnectionRegistry {
  private connections = new Map<string, Connection>();
  private clients = new Map<string, McpClientImpl>();
  private servers = new Map<string, { server: McpServer }>();
  private policy: SsrfPolicy = { allowedHosts: [], blockPrivateRanges: true };
  readonly diagnostics: DiagnosticsLog;

  private readonly options: ConnectionRegistryOptions;

  constructor(options: ConnectionRegistryOptions = {}) {
    this.options = options;
    this.diagnostics = options.diagnostics ?? new DiagnosticsLog();
  }

  register(
    transport: McpClientTransport,
    url?: string,
    allowedHosts?: string[],
    stdio?: { command: string; args?: string[] },
  ): Connection {
    const id = createId();
    const conn: Connection = {
      id,
      transport,
      url,
      ...(stdio ? { command: stdio.command, args: stdio.args ?? [] } : {}),
      connectedAt: new Date().toISOString(),
      connected: false,
    };
    this.connections.set(id, conn);
    if (allowedHosts) {
      this.policy = { ...this.policy, allowedHosts };
    }
    return conn;
  }

  get(id: string): Connection | undefined {
    return this.connections.get(id);
  }

  list(): Connection[] {
    return Array.from(this.connections.values());
  }

  async connect(id: string): Promise<McpClientImpl> {
    const conn = this.connections.get(id);
    if (!conn) throw new Error(`Connection ${id} not found`);
    if (conn.connected) return this.clients.get(id)!;

    const host = conn.url ? new URL(conn.url).hostname : "";
    if (!this.isAllowedHost(host)) {
      throw new Error(`Host '${host}' not allowed by SSRF policy`);
    }

    const client = new McpClientImpl({
      transport: conn.transport,
      url: conn.url,
      ssrfPolicy: this.policy,
      command: conn.command,
      args: conn.args,
      stdioLauncher: this.options.stdioLauncher,
      diagnostics: this.diagnostics,
      label: conn.id,
    });
    if (conn.transport === "stdio" && this.options.stdioServerFactory) {
      const server = await this.options.stdioServerFactory(conn);
      client.bindServer(server);
      this.servers.set(id, { server });
    }
    await client.connect();
    conn.connected = true;
    this.clients.set(id, client);
    return client;
  }

  disconnect(id: string): boolean {
    const conn = this.connections.get(id);
    if (!conn) return false;
    const client = this.clients.get(id);
    if (client) client.close();
    this.clients.delete(id);
    this.servers.delete(id);
    conn.connected = false;
    return true;
  }

  isAllowedHost(host: string): boolean {
    return isHostAllowed(host, this.policy);
  }

  setSsrfPolicy(policy: SsrfPolicy): void {
    this.policy = policy;
  }

  getSsrfPolicy(): SsrfPolicy {
    return { ...this.policy };
  }
}

export function createConnectionRegistry(options: ConnectionRegistryOptions = {}): ConnectionRegistry {
  return new ConnectionRegistryImpl(options);
}
