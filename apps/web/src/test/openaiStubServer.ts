// Test-only stub of an OpenAI-compatible local server on 127.0.0.1 (what Ollama, llama.cpp server and
// LM Studio expose): GET /v1/models and POST /v1/chat/completions. CORS headers are sent so a browser
// page served from another loopback port can call it. Never imported by app code. No real model.
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SavedAiProfile } from "../ai/aiProfiles.ts";

export interface ChatRequestBody {
  model: string;
  stream: boolean;
  response_format?: { type: string };
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
}

export interface OpenAiStubOptions {
  models?: string[];
  /** Text the model "says". Default: empty operations. */
  content?: (body: ChatRequestBody) => string;
  delayMs?: number;
  /** `usage` of the n-th chat answer (from 0). Default: the server reports none. */
  usage?: (index: number) => Record<string, unknown> | undefined;
  /** Status of the n-th chat answer; an error status answers without a completion. */
  status?: (index: number) => number;
  /** 401 on every endpoint (a server that needs a token). */
  requireToken?: boolean;
  /** 302 on /v1/chat/completions. */
  redirectChat?: boolean;
  /** Body size (bytes) of an oversized answer instead of the normal envelope. */
  oversizeBytes?: number;
  /** Answer 400 when `response_format` is present (server without JSON mode). */
  rejectResponseFormat?: boolean;
}

export interface OpenAiStub {
  profile: SavedAiProfile;
  origin: string;
  requests: Array<{ method: string; url: string; headers: http.IncomingHttpHeaders; body: ChatRequestBody | null }>;
  aborted: () => boolean;
  close: () => Promise<void>;
}

export async function startOpenAiStub(options: OpenAiStubOptions = {}): Promise<OpenAiStub> {
  const requests: OpenAiStub["requests"] = [];
  let aborted = false;
  let chats = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("access-control-allow-headers", "content-type, accept");
    res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
    if (req.method === "OPTIONS") {
      res.statusCode = 204;
      res.end();
      return;
    }
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      raw += chunk;
    });
    res.on("close", () => {
      if (!res.writableFinished) aborted = true;
    });
    req.on("end", () => {
      const body = raw ? (JSON.parse(raw) as ChatRequestBody) : null;
      requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      if (options.requireToken) {
        res.statusCode = 401;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ error: { message: "missing bearer token" } }));
        return;
      }
      res.setHeader("content-type", "application/json");
      if (req.method === "GET" && req.url === "/v1/models") {
        res.end(
          JSON.stringify({
            object: "list",
            data: (options.models ?? ["stub-model"]).map((id) => ({ id, object: "model", owned_by: "stub" })),
          }),
        );
        return;
      }
      if (req.method === "POST" && req.url === "/v1/chat/completions" && body) {
        if (options.redirectChat) {
          res.statusCode = 302;
          res.setHeader("location", "http://127.0.0.1:1/elsewhere");
          res.end();
          return;
        }
        if (options.rejectResponseFormat && body.response_format) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: { message: "response_format not supported" } }));
          return;
        }
        const index = chats++;
        const respond = () => {
          const status = options.status?.(index) ?? 200;
          if (status !== 200) {
            res.statusCode = status;
            res.end(JSON.stringify({ error: { message: "stub error" } }));
            return;
          }
          if (options.oversizeBytes) {
            res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "x".repeat(options.oversizeBytes) } }] }));
            return;
          }
          const content = options.content?.(body) ?? JSON.stringify({ summary: "", operations: [] });
          res.end(JSON.stringify({ id: "chatcmpl-stub", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }], usage: options.usage?.(index) }));
        };
        if (options.delayMs) setTimeout(respond, options.delayMs);
        else respond();
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    profile: { id: "openai-stub", name: "OpenAI stub", endpoint: `http://127.0.0.1:${port}`, model: "stub-model", api: "openai-chat" },
    origin: `http://127.0.0.1:${port}`,
    requests,
    aborted: () => aborted,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
