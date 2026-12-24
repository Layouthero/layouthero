// A small MCP server over Streamable HTTP that refuses everything the specification does not allow, and writes
// down what it got. It is a test of the protocol only: no model is behind it.
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface StrictOptions {
  sessions?: boolean;
  /** Answer requests with an event stream that also carries a notification and a ping. */
  stream?: boolean;
  version?: string;
  capabilities?: object;
  token?: string;
  /** Called for tools/call after the checks. Return false to leave the request open. */
  onCall?: (res: http.ServerResponse) => boolean;
  /** For a page of another origin: the headers it may send and read. */
  cors?: { origin: string; expose: boolean };
}

export interface StrictServer {
  url: string;
  /** Methods in the order they arrived; refused ones end with the status. */
  log: string[];
  options: StrictOptions;
  /** Forgets all sessions, as after a restart. */
  forget: () => void;
  live: () => number;
  close: () => Promise<void>;
}

export async function startStrictServer(options: StrictOptions = {}): Promise<StrictServer> {
  const sessions = new Map<string, boolean>(); // id → notifications/initialized was received
  const log: string[] = [];
  let ready = false; // the same for a server without sessions
  const state: StrictServer = { url: "", log, options, forget: () => sessions.clear(), live: () => sessions.size, close: async () => {} };
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const { options: now } = state;
      const useSessions = now.sessions !== false;
      const version = now.version ?? "2025-06-18";
      if (now.cors) {
        res.setHeader("access-control-allow-origin", now.cors.origin);
        if (now.cors.expose) res.setHeader("access-control-expose-headers", "Mcp-Session-Id");
        if (req.method === "OPTIONS") {
          res.writeHead(204, { "access-control-allow-methods": "POST, DELETE", "access-control-allow-headers": "content-type, authorization, mcp-session-id, mcp-protocol-version" }).end();
          return;
        }
      }
      const message = body ? (JSON.parse(body) as { id?: string; method?: string; result?: unknown }) : {};
      const name = req.method === "DELETE" ? "DELETE" : (message.method ?? "answer");
      const refuse = (status: number, why: string) => {
        log.push(`${name} ${status} ${why}`);
        res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: why } }));
      };
      if (now.token && req.headers.authorization !== `Bearer ${now.token}`) return refuse(401, "token");
      const id = req.headers["mcp-session-id"] as string | undefined;
      if (name !== "initialize") {
        if (useSessions && id === undefined) return refuse(400, "no session");
        if (useSessions && !sessions.has(id!)) return refuse(404, "unknown session");
        if (!useSessions && id !== undefined) return refuse(400, "session was not assigned");
        if (version >= "2025-06-18" && req.headers["mcp-protocol-version"] !== version) return refuse(400, "protocol version header");
      } else if (id !== undefined) return refuse(400, "session on initialize");
      if (name === "DELETE") {
        sessions.delete(id!);
        log.push(name);
        res.writeHead(204).end();
        return;
      }
      const accept = req.headers.accept ?? "";
      if (!accept.includes("application/json") || !accept.includes("text/event-stream")) return refuse(406, "accept");
      if (req.headers["content-type"] !== "application/json") return refuse(415, "content type");
      const isReady = useSessions ? sessions.get(id ?? "") : ready;
      if (message.method?.startsWith("tools/") && !isReady) return refuse(400, "not initialized");
      log.push(name);
      if (message.id === undefined || message.method === undefined) {
        if (name === "notifications/initialized") useSessions ? sessions.set(id!, true) : (ready = true);
        res.writeHead(202).end();
        return;
      }
      const answer = (result: unknown) => {
        const reply = JSON.stringify({ jsonrpc: "2.0", id: message.id, result });
        if (!now.stream) return void res.writeHead(200, { "content-type": "application/json" }).end(reply);
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        res.write(": hello\r\n\r\nevent: message\r\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"notifications/message\",\"params\":{}}\r\n\r\n");
        if (name === "tools/list") res.write('data: {"jsonrpc":"2.0","id":7,"method":"ping"}\n\n');
        const half = Math.floor(reply.length / 2);
        res.write(`id: 1\ndata: ${reply.slice(0, half)}`);
        setTimeout(() => res.write(`${reply.slice(half)}\n\n`), 5); // the stream stays open: the client must not wait for its end
      };
      if (name === "initialize") {
        if (useSessions) {
          const created = randomUUID();
          sessions.set(created, false);
          res.setHeader("mcp-session-id", created);
        } else ready = false;
        return answer({ protocolVersion: version, capabilities: now.capabilities ?? { tools: {} }, serverInfo: { name: "strict", version: "1" } });
      }
      if (name === "tools/list") return answer({ tools: [{ name: "echo", description: "Says hello", inputSchema: { type: "object", properties: {} } }] });
      if (name === "tools/call") {
        if (now.onCall && !now.onCall(res)) return;
        return answer({ content: [{ type: "text", text: "hello" }] });
      }
      refuse(400, "unknown method");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  state.close = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  return state;
}
