// `mcp serve --http`: the MCP server over HTTP for another program on this computer (M3-07.01). Off by default.
// Reach: 127.0.0.1 only. A web page can make a browser call that address, so a request with an Origin is refused
// and Host must name this server (a rebound DNS name does not). Access: one random token, shown once to the person
// who starts the server; only its hash is kept. It ends at a fixed time, when a person revokes it, or with the process.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { MAX_REQUEST_CHARS, type McpServer } from "@layouthero/mcp";

export const REMOTE_PATH = "/mcp";
export const DEFAULT_ACCESS_MINUTES = 60;
export const MAX_ACCESS_MINUTES = 8 * 60;
export const SESSION_IDLE_MS = 15 * 60_000;
const MAX_SESSIONS = 16;

export const createToken = (): string => randomBytes(32).toString("base64url");
export const tokenHash = (token: string): Buffer => createHash("sha256").update(token).digest();

export interface HttpAccess {
  tokenHash: Buffer;
  /** Epoch ms after which nothing is answered any more. */
  expiresAt: number;
  /** Asked for every request. Throwing counts as no. */
  isGranted: () => boolean;
  idleMs?: number;
}

export interface HttpEndpoint {
  url: string;
  close: () => Promise<void>;
}

class Refusal extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_REQUEST_CHARS) throw new Refusal(413, "REQUEST_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf-8");
}

/** Serves `server` until `close`. Requests are handled one after another, as on stdio. */
export async function serveHttp(server: McpServer, port: number, access: HttpAccess): Promise<HttpEndpoint> {
  const idleMs = access.idleMs ?? SESSION_IDLE_MS;
  const sessions = new Map<string, number>();
  let hosts: string[] = [];
  let queue: Promise<unknown> = Promise.resolve();

  const assertAccess = (req: http.IncomingMessage): void => {
    const token = /^Bearer ([\x21-\x7e]{1,200})$/i.exec(req.headers.authorization ?? "")?.[1] ?? "";
    // Hashes have one length, so neither the length nor the first differing character of a guess shows in the time.
    const matches = timingSafeEqual(tokenHash(token), access.tokenHash);
    let granted = false;
    try {
      granted = Date.now() < access.expiresAt && access.isGranted();
    } catch {
      /* the folder with the grant is gone or unsafe */
    }
    if (!matches) throw new Refusal(401, "UNAUTHORIZED: a valid bearer token is required");
    if (!granted) {
      sessions.clear();
      throw new Refusal(401, "ACCESS_ENDED: this access expired or was revoked; a person has to start the server again");
    }
  };
  const sessionOf = (req: http.IncomingMessage): string => {
    const id = req.headers["mcp-session-id"];
    if (typeof id !== "string") throw new Refusal(400, "SESSION_REQUIRED: send initialize first, then its Mcp-Session-Id header");
    const seen = sessions.get(id);
    if (seen === undefined || Date.now() - seen >= idleMs) {
      sessions.delete(id);
      throw new Refusal(404, "SESSION_ENDED: this session expired or was closed; send initialize again");
    }
    return id;
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!hosts.includes(req.headers.host ?? "")) throw new Refusal(403, "HOST_NOT_ALLOWED");
    if (req.headers.origin !== undefined) throw new Refusal(403, "ORIGIN_NOT_ALLOWED: web pages cannot use this server");
    if (req.url !== REMOTE_PATH) throw new Refusal(404, "NOT_FOUND");
    assertAccess(req);
    if (req.method === "DELETE") {
      sessions.delete(sessionOf(req));
      res.writeHead(204).end();
      return;
    }
    if (req.method !== "POST") {
      res.setHeader("allow", "POST, DELETE");
      throw new Refusal(405, "METHOD_NOT_ALLOWED");
    }
    if (!/^application\/json\s*(?:;|$)/i.test(req.headers["content-type"] ?? "")) throw new Refusal(415, "CONTENT_TYPE_NOT_ALLOWED: use application/json");
    const body = await readBody(req);
    let message: { method?: unknown; id?: unknown } | null = null;
    try {
      message = JSON.parse(body);
    } catch {
      /* the server answers with a parse error */
    }
    const isInitialize = message?.method === "initialize";
    const reply = queue.then(async () => {
      // Access may have ended while the body was sent or the request waited.
      assertAccess(req);
      if (isInitialize) {
        for (const [id, seen] of sessions) if (Date.now() - seen >= idleMs) sessions.delete(id);
        if (sessions.size >= MAX_SESSIONS) throw new Refusal(503, "TOO_MANY_SESSIONS");
        const id = randomBytes(16).toString("hex");
        sessions.set(id, Date.now());
        res.setHeader("mcp-session-id", id);
      } else {
        sessions.set(sessionOf(req), Date.now());
      }
      return server.handleRequest(body);
    });
    queue = reply.catch(() => undefined);
    const text = await reply;
    const isNotification = message !== null && typeof message === "object" && message.id === undefined;
    if (text === null || isNotification) res.writeHead(202).end();
    else res.writeHead(200, { "content-type": "application/json" }).end(text);
  };

  const listener = http.createServer({ requestTimeout: 30_000, headersTimeout: 10_000 }, (req, res) => {
    res.setHeader("cache-control", "no-store");
    handle(req, res).catch((error: unknown) => {
      if (res.headersSent) return void res.destroy();
      const refusal = error instanceof Refusal ? error : new Refusal(500, "INTERNAL");
      if (refusal.status === 401) res.setHeader("www-authenticate", "Bearer");
      // The rest of a refused body is not read.
      res.setHeader("connection", "close");
      res.writeHead(refusal.status, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32000, message: refusal.message } }));
    });
  });
  listener.maxConnections = 64;
  await new Promise<void>((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(port, "127.0.0.1", resolve);
  });
  const actual = (listener.address() as AddressInfo).port;
  hosts = [`127.0.0.1:${actual}`, `localhost:${actual}`];
  return {
    url: `http://127.0.0.1:${actual}${REMOTE_PATH}`,
    close: async () => {
      sessions.clear();
      const closed = new Promise<void>((resolve) => listener.close(() => resolve()));
      listener.closeAllConnections();
      await closed;
    },
  };
}
