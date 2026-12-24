// Test-only stub of a local model server on 127.0.0.1 that speaks the API shape
// packages/provider/src/local.ts expects: GET /v1/capabilities and POST /v1/propose with {input}.
// CORS headers are sent so a browser page served from another loopback port can call it.
// Never imported by app code.
import http from "node:http";
import type { AddressInfo } from "node:net";
import type { SavedAiProfile } from "../ai/aiProfiles.ts";

export interface Stub {
  profile: SavedAiProfile;
  requests: Array<{ method: string; url: string; body: unknown }>;
  aborted: () => boolean;
  /** Most /v1/propose requests that were open at the same time. */
  peakInflight: () => number;
  close: () => Promise<void>;
}

export interface StubOptions {
  propose?: (input: { prompt: string }) => unknown;
  /** Fixed delay, or a function of the request (to make one prompt slow). */
  delayMs?: number | ((input: { prompt: string }) => number);
  redirectPropose?: boolean;
}

export async function startStub(options: StubOptions = {}): Promise<Stub> {
  const requests: Stub["requests"] = [];
  let aborted = false;
  let inflight = 0;
  let peak = 0;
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
    // The response closes before it finished only when the client dropped the connection.
    res.on("close", () => {
      if (!res.writableFinished) aborted = true;
    });
    req.on("end", () => {
      requests.push({ method: req.method ?? "", url: req.url ?? "", body: raw ? JSON.parse(raw) : null });
      if (req.url === "/v1/capabilities") {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ model: "stub-model", supports_text: true, tools: ["read", "propose"] }));
        return;
      }
      if (req.url === "/v1/propose") {
        if (options.redirectPropose) {
          res.statusCode = 302;
          res.setHeader("location", "http://127.0.0.1:1/elsewhere");
          res.end();
          return;
        }
        inflight += 1;
        peak = Math.max(peak, inflight);
        res.on("close", () => {
          inflight -= 1;
        });
        const respond = () => {
          const input = (JSON.parse(raw) as { input: { prompt: string } }).input;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(options.propose?.(input) ?? { proposal_id: "stub", summary: "", operations: [] }));
        };
        const delay =
          typeof options.delayMs === "function"
            ? options.delayMs((JSON.parse(raw) as { input: { prompt: string } }).input)
            : options.delayMs;
        if (delay) setTimeout(respond, delay);
        else respond();
        return;
      }
      res.statusCode = 404;
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    profile: { id: "stub", name: "Stub", endpoint: `http://127.0.0.1:${port}/v1`, model: "stub-model" },
    requests,
    aborted: () => aborted,
    peakInflight: () => peak,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

