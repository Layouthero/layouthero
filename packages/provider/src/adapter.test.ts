import { describe, expect, it, afterEach, vi } from "vitest";
import { createHttpAdapter } from "./adapter";
import { ProviderError } from "./errors";
import { createCancelToken } from "./cancel";

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: "http-provider",
    name: "HTTP Provider",
    kind: "remote" as const,
    enabled: true,
    endpoint: "https://api.example.com/provider",
    timeout_ms: 5000,
    options: {},
    ...overrides,
  };
}

async function mockFetchHandler(handler: (req: Request) => Promise<Response> | Response) {
  const origFetch = globalThis.fetch;
  const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as string, init);
    return handler(req);
  });
  globalThis.fetch = mockFetch as unknown as typeof fetch;
  return {
    mockFetch,
    restore: () => {
      globalThis.fetch = origFetch;
    },
  };
}

describe("createHttpAdapter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("exposes capabilities with streaming and cancel enabled", () => {
    const config = makeConfig();
    const provider = createHttpAdapter(config);
    const caps = provider.getCapabilities();
    expect(provider.id).toBe("http-provider");
    expect(provider.kind).toBe("remote");
    expect(caps.streaming).toBe(true);
    expect(caps.cancel).toBe(true);
    expect(caps.tools).toContain("read");
    expect(caps.tools).toContain("propose");
    expect(caps.tools).toContain("apply");
    expect(caps.tools).toContain("render");
    expect(caps.tools).toContain("cancel");
    expect(caps.tools).toContain("capabilities");
    expect(caps.output_formats).toContain("json");
    provider.dispose();
  });

  it("throws when no endpoint is configured", () => {
    expect(() => createHttpAdapter(makeConfig({ endpoint: undefined as unknown as string }))).toThrow(
      ProviderError,
    );
  });

  it("sends read request and parses response", async () => {
    const { mockFetch, restore } = await mockFetchHandler(async () =>
      Response.json({ results: [{ id: "r1", title: "T", content: "C" }], total: 1 }),
    );
    try {
      const config = makeConfig();
      const provider = createHttpAdapter(config);
      const output = await provider.read({ query: "hello", context: { actor_id: "a", document_id: "d", project_id: "p" } });
      expect(output.total).toBe(1);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const [inputUrl, init] = mockFetch.mock.calls[0]! as [string, RequestInit?];
      expect(inputUrl).toBe("https://api.example.com/provider/read");
      expect(init?.method).toBe("POST");
      provider.dispose();
    } finally {
      restore();
    }
  });

  it("includes bearer auth header when configured", async () => {
    const { mockFetch, restore } = await mockFetchHandler(async () => Response.json({ ok: true }));
    try {
      const config = makeConfig({ options: { bearerToken: "secret-token", authScheme: "bearer" } });
      const provider = createHttpAdapter(config);
      await provider.read({ query: "q", context: { actor_id: "a", document_id: "d", project_id: "p" } });
      const headers = (mockFetch.mock.calls[0]![1] as RequestInit).headers as Record<string, string>;
      expect(headers["Authorization"]).toBe("Bearer secret-token");
      provider.dispose();
    } finally {
      restore();
    }
  });

  it("throws ENDPOINT_UNREACHABLE when fetch fails", async () => {
    const { restore } = await mockFetchHandler(async () => {
      throw new TypeError("network down");
    });
    try {
      const config = makeConfig();
      const provider = createHttpAdapter(config);
      await expect(
        provider.read({ query: "q", context: { actor_id: "a", document_id: "d", project_id: "p" } }),
      ).rejects.toMatchObject({ code: "ENDPOINT_UNREACHABLE" });
      provider.dispose();
    } finally {
      restore();
    }
  });

  it("throws REQUEST_TIMEOUT on abort", async () => {
    const { restore } = await mockFetchHandler(async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    });
    try {
      const config = makeConfig({ timeout_ms: 100 });
      const provider = createHttpAdapter(config);
      await expect(
        provider.read({ query: "q", context: { actor_id: "a", document_id: "d", project_id: "p" } }),
      ).rejects.toMatchObject({ code: "REQUEST_TIMEOUT" });
      provider.dispose();
    } finally {
      restore();
    }
  });

  it("cancel method cancels the token", async () => {
    const config = makeConfig();
    const provider = createHttpAdapter(config);
    const token = createCancelToken();
    expect(token.cancelled).toBe(false);
    provider.cancel(token);
    expect(token.cancelled).toBe(true);
    provider.dispose();
  });

  it("streamPropose emits start and done events", async () => {
    const { restore } = await mockFetchHandler(async () =>
      Response.json({ proposal_id: "p1", summary: "done" }),
    );
    try {
      const config = makeConfig();
      const provider = createHttpAdapter(config);
      const events: string[] = [];
      await provider.streamPropose(
        { prompt: "make a button", context: { actor_id: "a", document_id: "d", project_id: "p" } },
        (ev) => { events.push(ev.type); },
      );
      expect(events[0]).toBe("start");
      expect(events[events.length - 1]).toBe("done");
      provider.dispose();
    } finally {
      restore();
    }
  });
});
