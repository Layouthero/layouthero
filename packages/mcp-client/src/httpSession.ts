// MCP over Streamable HTTP: initialize, the agreed version, the session the server may assign, then requests.
// The server is foreign: sizes are bounded, redirects are not followed and every answer must fit its request.
import { McpResultError, McpServerError } from "./validate";

/** Newest first; the first one is offered. A server may answer with any of them. */
export const HTTP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"] as const;
/** From this version on every later request names the version. Older servers may not let a web page send that header. */
const VERSION_HEADER_SINCE = "2025-06-18";
const CLIENT_INFO = { name: "layouthero", version: "0.1.0" };
const GOODBYE_MS = 3_000;
/** Requests of the server that are answered while one of ours waits. */
const MAX_SERVER_REQUESTS = 16;

export interface HttpSessionOptions {
  url: string;
  /** Throws when the address may not be reached. Asked before every request. */
  assertAllowed: () => void;
  maxBytes: number;
  timeoutMs: number;
  nextId: () => string;
  getAuthToken?: () => Promise<string | undefined> | string | undefined;
  fetchImpl?: typeof fetch;
}

interface Message {
  id?: unknown;
  method?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown } | null;
}

const isJson = (value: unknown): value is Message => typeof value === "object" && value !== null;
const badShape = (what: string): McpResultError => new McpResultError("RESULT_BAD_SHAPE", what, "/");

function parse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw badShape("response is not JSON");
  }
}

/** Text of a body as it arrives, abandoned as soon as it is longer than `limit` bytes. */
async function* textOf(res: Response, limit: number): AsyncGenerator<string> {
  const tooLarge = () => new McpResultError("RESULT_TOO_LARGE", `response is over ${limit} bytes`, `limit=${limit}`);
  if (Number(res.headers?.get?.("content-length") ?? 0) > limit) throw tooLarge();
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (text.length > limit) throw tooLarge();
    yield text;
    return;
  }
  const decoder = new TextDecoder();
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return void (yield decoder.decode());
      bytes += value.byteLength;
      if (bytes > limit) throw tooLarge();
      yield decoder.decode(value, { stream: true });
    }
  } finally {
    // Also when the reader stops early: an event stream may stay open after the answer.
    void reader.cancel().catch(() => undefined);
  }
}

/** The data of each server-sent event. Other fields carry nothing this client uses. */
async function* eventsOf(res: Response, limit: number): AsyncGenerator<string> {
  let rest = "";
  let data: string[] = [];
  for await (const part of textOf(res, limit)) {
    rest += part;
    // A CR at the end may be the first half of a CRLF.
    const lines = rest.split(/\r\n|\n|\r(?!$)/);
    rest = lines.pop()!;
    for (const line of lines) {
      if (line === "") {
        if (data.length > 0) yield data.join("\n");
        data = [];
      } else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
    }
  }
}

export class HttpSession {
  private session: string | null = null;
  private version: string | null = null;
  private opening: Promise<void> | null = null;
  private readonly ended = new AbortController();
  private readonly options: HttpSessionOptions;
  /** The server said it has tools. */
  hasTools = false;

  constructor(options: HttpSessionOptions) {
    this.options = options;
  }

  /** Agrees on a version and tells the server it can start. Requests that need it at the same time share one. */
  open(): Promise<void> {
    this.opening ??= this.handshake().catch((error) => {
      this.opening = null;
      throw error;
    });
    return this.opening;
  }

  private async handshake(): Promise<void> {
    this.session = this.version = null;
    const result = await this.send("initialize", { protocolVersion: HTTP_PROTOCOL_VERSIONS[0], capabilities: {}, clientInfo: CLIENT_INFO });
    const { protocolVersion, capabilities } = (isJson(result) ? result : {}) as { protocolVersion?: unknown; capabilities?: unknown };
    if (typeof protocolVersion !== "string") throw badShape("initialize names no protocol version");
    if (!(HTTP_PROTOCOL_VERSIONS as readonly string[]).includes(protocolVersion)) {
      void this.goodbye();
      throw new Error(`PROTOCOL_VERSION: the server speaks ${/^[\w.-]{1,32}$/.test(protocolVersion) ? protocolVersion : "an unknown version"}, this client ${HTTP_PROTOCOL_VERSIONS.join(", ")}`);
    }
    this.version = protocolVersion;
    this.hasTools = isJson(capabilities) && isJson((capabilities as { tools?: unknown }).tools);
    await this.notify("notifications/initialized");
  }

  /** Sends one request after the handshake. It is never repeated here. */
  async request(method: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted) throw new Error(`CANCELLED: ${method}`);
    await this.open();
    return this.send(method, params, signal);
  }

  private async send(method: string, params?: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const id = this.options.nextId();
    try {
      return await this.post({ jsonrpc: "2.0", id, method, params }, method, async (res) => {
        if (method === "initialize") this.session = this.sessionFrom(res);
        const answer = await this.answerTo(id, res);
        if (answer.error) throw new McpServerError(answer.error);
        return answer.result;
      }, signal);
    } catch (error) {
      // The server may still be working on it. An initialize cannot be cancelled.
      if (method !== "initialize" && error instanceof Error && /^(TIMEOUT|CANCELLED):/.test(error.message)) {
        void this.notify("notifications/cancelled", { requestId: id, reason: error.message.startsWith("TIMEOUT") ? "timeout" : "cancelled" }).catch(() => undefined);
      }
      throw error;
    }
  }

  private notify(method: string, params?: Record<string, unknown>): Promise<void> {
    return this.post({ jsonrpc: "2.0", method, ...(params ? { params } : {}) }, method, dropBody);
  }

  private sessionFrom(res: Response): string | null {
    const id = res.headers?.get?.("mcp-session-id") ?? null;
    if (id !== null && !/^[\x21-\x7e]{1,1024}$/.test(id)) throw badShape("the session id has unsafe characters");
    return id;
  }

  /** The answer to request `id`, from a JSON body or an event stream. */
  private async answerTo(id: string, res: Response): Promise<Message> {
    const limit = this.options.maxBytes * 2;
    if (!/^text\/event-stream\b/i.test(res.headers?.get?.("content-type") ?? "")) {
      let text = "";
      for await (const part of textOf(res, limit)) text += part;
      const body = parse(text);
      const found = Array.isArray(body) ? body.find((item) => isJson(item) && item.id === id) : body;
      // An error about a message that could not be read names no request.
      if (!isJson(found) || (found.id !== undefined && found.id !== null && found.id !== id)) throw badShape("the answer is not for this request");
      return found;
    }
    let asked = 0;
    for await (const event of eventsOf(res, limit)) {
      const parsed = parse(event);
      for (const message of Array.isArray(parsed) ? parsed : [parsed]) {
        if (!isJson(message)) continue;
        if (typeof message.method === "string") {
          if (message.id !== undefined && ++asked <= MAX_SERVER_REQUESTS) this.replyTo(message.id, message.method);
        } else if (message.id === id) return message;
      }
    }
    throw new Error("NETWORK: the stream ended without an answer");
  }

  /** This client offers the server nothing but an answer to a ping. */
  private replyTo(id: unknown, method: string): void {
    const reply = method === "ping" ? { result: {} } : { error: { code: -32601, message: "Method not found" } };
    void this.post({ jsonrpc: "2.0", id, ...reply }, "answer", dropBody).catch(() => undefined);
  }

  private async headers(): Promise<Record<string, string>> {
    const token = await this.options.getAuthToken?.();
    return {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(this.session !== null ? { "Mcp-Session-Id": this.session } : {}),
      ...(this.version !== null && this.version >= VERSION_HEADER_SINCE ? { "MCP-Protocol-Version": this.version } : {}),
    };
  }

  private async post<T>(message: object, what: string, read: (res: Response) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (this.ended.signal.aborted) throw new Error("Client closed");
    this.options.assertAllowed();
    const headers = await this.headers();
    const session = this.session;
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.options.timeoutMs);
    const stop = () => controller.abort();
    const signals = signal ? [signal, this.ended.signal] : [this.ended.signal];
    for (const each of signals) each.aborted ? stop() : each.addEventListener("abort", stop);
    // A fetch or a body that does not look at the signal must not hold the caller.
    const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    aborted.catch(() => undefined);
    try {
      const res = await Promise.race([
        (this.options.fetchImpl ?? fetch)(this.options.url, {
          redirect: "manual",
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
          signal: controller.signal,
          body: JSON.stringify(message),
        }),
        aborted,
      ]);
      this.assertAccepted(res, session);
      return await Promise.race([read(res), aborted]);
    } catch (error) {
      if (this.ended.signal.aborted) throw new Error("Client closed");
      if (timedOut) throw new Error(`TIMEOUT: no response to ${what}`);
      if (signal?.aborted) throw new Error(`CANCELLED: ${what}`);
      if (error instanceof McpResultError || error instanceof McpServerError || (error instanceof Error && /^(REDIRECT_BLOCKED|HTTP_STATUS|SESSION_ENDED|SESSION_MISSING|NETWORK):/.test(error.message))) throw error;
      throw new Error(`NETWORK: ${error instanceof Error ? error.name : "request failed"}`);
    } finally {
      clearTimeout(timer);
      for (const each of signals) each.removeEventListener("abort", stop);
      controller.abort();
    }
  }

  private assertAccepted(res: Response, session: string | null): void {
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
      throw new Error("REDIRECT_BLOCKED: the server answered with a redirect");
    }
    if (res.status === 404 && session !== null) {
      // The next request opens a new session. Another request may have done so already.
      if (this.session === session) this.session = this.opening = null;
      throw new Error("SESSION_ENDED: the server ended the session; the request was not carried out");
    }
    if (res.status === 400 && session === null && this.version !== null) {
      throw new Error("SESSION_MISSING: the server refused a request after initialize and gave no session id this client can read");
    }
    if (res.status >= 400) throw new Error(`HTTP_STATUS: ${res.status}`);
  }

  /** Ends the session on the server, so it does not wait for a client that is gone. Nobody waits for the answer. */
  private async goodbye(): Promise<void> {
    if (this.session === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOODBYE_MS);
    try {
      this.options.assertAllowed();
      const headers = await this.headers();
      this.session = null;
      await (this.options.fetchImpl ?? fetch)(this.options.url, { redirect: "manual", method: "DELETE", headers, signal: controller.signal });
    } catch {
      /* the server forgets the session by itself */
    } finally {
      clearTimeout(timer);
    }
  }

  /** Ends every waiting request and the session. */
  close(): void {
    if (this.ended.signal.aborted) return;
    this.ended.abort();
    void this.goodbye();
  }
}

async function dropBody(res: Response): Promise<void> {
  void res.body?.cancel?.().catch(() => undefined);
}
