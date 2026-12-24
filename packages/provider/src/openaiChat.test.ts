// @vitest-environment node
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  OpenAiChatProvider,
  OPENAI_KEY_REJECTED_MESSAGE,
  OPENAI_TOKEN_UNSUPPORTED_MESSAGE,
  ProviderConnectionLog,
  extractJsonFromText,
  openAiBaseUrl,
  probeOpenAiModels,
  createCancelToken,
  type LocalModelProfile,
} from "./index";

let server: http.Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => {
    if (!server) return resolve();
    server.closeAllConnections();
    server.close(() => resolve());
  });
  server = null;
});

async function serve(handler: http.RequestListener): Promise<LocalModelProfile> {
  server = http.createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    id: "p",
    name: "P",
    endpoint: `http://127.0.0.1:${port}`,
    model: "m",
    allowed_addresses: [`127.0.0.1:${port}`],
  };
}

describe("openAiBaseUrl", () => {
  it("drops a trailing slash and /v1", () => {
    expect(openAiBaseUrl("http://127.0.0.1:11434")).toBe("http://127.0.0.1:11434");
    expect(openAiBaseUrl("http://127.0.0.1:11434/")).toBe("http://127.0.0.1:11434");
    expect(openAiBaseUrl("http://127.0.0.1:11434/v1")).toBe("http://127.0.0.1:11434");
    expect(openAiBaseUrl("http://127.0.0.1:11434/v1/")).toBe("http://127.0.0.1:11434");
  });
});

describe("extractJsonFromText", () => {
  it("parses plain JSON, fenced JSON and the first object inside prose", () => {
    expect(extractJsonFromText('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonFromText('Tak:\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(extractJsonFromText('Wynik {"a":{"b":"}"}} koniec {"c":1}')).toEqual({ a: { b: "}" } });
  });
  it("skips a broken first block and takes the next valid one", () => {
    expect(extractJsonFromText('{oops} potem {"ok":true}')).toEqual({ ok: true });
  });
  it("throws SCHEMA_VALIDATION_ERROR when there is no JSON object", () => {
    expect(() => extractJsonFromText("brak json")).toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION_ERROR" }));
    expect(() => extractJsonFromText("42")).toThrowError(expect.objectContaining({ code: "SCHEMA_VALIDATION_ERROR" }));
  });
});

describe("probeOpenAiModels", () => {
  it("lists unique model ids from /v1/models, also for an endpoint written with /v1", async () => {
    const profile = await serve((req, res) => {
      res.setHeader("content-type", "application/json");
      if (req.url === "/v1/models") {
        res.end(JSON.stringify({ object: "list", data: [{ id: "llama3" }, { id: "qwen" }, { id: "llama3" }, { nope: 1 }] }));
      } else res.writeHead(404).end();
    });
    expect(await probeOpenAiModels(profile)).toEqual(["llama3", "qwen"]);
    expect(await probeOpenAiModels({ ...profile, endpoint: `${profile.endpoint}/v1` })).toEqual(["llama3", "qwen"]);
  });

  it("rejects a LayoutHero-shaped or non-list answer", async () => {
    const profile = await serve((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ model: "x" }));
    });
    await expect(probeOpenAiModels(profile)).rejects.toMatchObject({ code: "SCHEMA_VALIDATION_ERROR" });
  });

  it("401 means token required, unsupported", async () => {
    const profile = await serve((_req, res) => res.writeHead(401).end("{}"));
    await expect(probeOpenAiModels(profile)).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED",
      message: OPENAI_TOKEN_UNSUPPORTED_MESSAGE,
    });
    expect(OPENAI_TOKEN_UNSUPPORTED_MESSAGE).toContain("token wymagany — nieobsługiwane");
  });

  it("blocks a non-loopback or non-allowlisted endpoint before any request", async () => {
    await expect(
      probeOpenAiModels({ id: "c", name: "c", endpoint: "https://api.example.com", model: "m", allowed_addresses: ["api.example.com:443"] }),
    ).rejects.toMatchObject({ code: "LOCAL_ENDPOINT_NOT_LOOPBACK" });
    await expect(
      probeOpenAiModels({ id: "c", name: "c", endpoint: "http://127.0.0.1:9", model: "m", allowed_addresses: ["127.0.0.1:10"] }),
    ).rejects.toMatchObject({ code: "LOCAL_ENDPOINT_NOT_ALLOWED" });
  });

  it("does not follow a redirect", async () => {
    let hits = 0;
    const profile = await serve((_req, res) => {
      hits += 1;
      res.writeHead(302, { location: "/elsewhere" }).end();
    });
    await expect(probeOpenAiModels(profile)).rejects.toMatchObject({ code: "LOCAL_ENDPOINT_NOT_ALLOWED" });
    expect(hits).toBe(1);
  });

  it("enforces the response size cap", async () => {
    const profile = await serve((_req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "x".repeat(5000) }] }));
    });
    await expect(probeOpenAiModels(profile, { maxResponseBytes: 1000 })).rejects.toMatchObject({
      code: "SCHEMA_VALIDATION_ERROR",
    });
  });
});

describe("OpenAiChatProvider.propose", () => {
  const input = { prompt: "brief", context: { actor_id: "a", document_id: "d", project_id: "p", revision: 1 } };

  it("blocks images, never sends an Authorization header, and returns operations", async () => {
    let seen: http.IncomingHttpHeaders = {};
    const profile = await serve((req, res) => {
      seen = req.headers;
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: '{"summary":"s","operations":[{"kind":"X"}]}' } }] }));
      });
    });
    const provider = new OpenAiChatProvider({ profile, systemPrompt: "sys" });
    await expect(
      provider.propose({ ...input, images: [{ mime_type: "image/png", data: "AA==" } as never] }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_CAPABILITY" });
    const out = await provider.propose(input);
    expect(out).toMatchObject({ summary: "s", operations: [{ kind: "X" }] });
    expect(seen.authorization).toBeUndefined();
  });

  it("cancel token aborts the request", async () => {
    const profile = await serve(() => undefined);
    const provider = new OpenAiChatProvider({ profile, systemPrompt: "sys" });
    const token = createCancelToken();
    const pending = provider.propose(input, token);
    setTimeout(() => token.cancel(), 50);
    await expect(pending).rejects.toMatchObject({ code: "REQUEST_CANCELLED" });
  });

  it("times out", async () => {
    const profile = await serve(() => undefined);
    const provider = new OpenAiChatProvider({ profile, systemPrompt: "sys", timeoutMs: 100 });
    await expect(provider.propose(input)).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
  });
});

// D16: an optional API key comes from the caller (the unlocked vault). Fake value only.
describe("optional API key (D16)", () => {
  const FAKE_KEY = "sk-test-FAKE-provider-0000000000";
  const input = { prompt: "brief", context: { actor_id: "a", document_id: "d", project_id: "p", revision: 1 } };

  it("sends the key as a Bearer header on the model probe and on propose, only when given", async () => {
    const seen: (string | undefined)[] = [];
    const profile = await serve((req, res) => {
      seen.push(req.headers.authorization);
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(
          req.url === "/v1/models"
            ? JSON.stringify({ data: [{ id: "m" }] })
            : JSON.stringify({ choices: [{ message: { content: '{"summary":"s","operations":[{"kind":"X"}]}' } }] }),
        );
      });
    });
    await probeOpenAiModels(profile, { apiKey: FAKE_KEY });
    const provider = new OpenAiChatProvider({ profile, systemPrompt: "sys", apiKey: FAKE_KEY });
    await provider.propose(input);
    expect(seen).toEqual([`Bearer ${FAKE_KEY}`, `Bearer ${FAKE_KEY}`]);
    expect(provider.getCapabilities().auth_required).toBe(true);

    seen.length = 0;
    await probeOpenAiModels(profile);
    expect(seen).toEqual([undefined]);
  });

  it("a rejected key reports a Polish message without the key, and the connection log never holds it", async () => {
    const profile = await serve((_req, res) => res.writeHead(401).end("{}"));
    const log = new ProviderConnectionLog();
    const error = await probeOpenAiModels(profile, { apiKey: FAKE_KEY, log }).catch((cause: Error) => cause);
    expect(error).toMatchObject({ code: "AUTHENTICATION_REQUIRED", message: OPENAI_KEY_REJECTED_MESSAGE });
    expect(JSON.stringify({ message: (error as Error).message, details: (error as { details?: unknown }).details, log: log.list() })).not.toContain(FAKE_KEY);
    expect(OPENAI_TOKEN_UNSUPPORTED_MESSAGE).not.toBe(OPENAI_KEY_REJECTED_MESSAGE);
  });
});
