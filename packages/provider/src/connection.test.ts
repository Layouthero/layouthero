import { describe, expect, it, afterEach, vi } from "vitest";
import { testConnection, isOffline } from "./connection";
import type { ProviderConfig } from "./types";

function makeConfig(overrides: Record<string, unknown> = {}): ProviderConfig {
  return {
    id: "conn-provider",
    name: "Connection Provider",
    kind: "remote",
    enabled: true,
    endpoint: "https://api.example.com/provider",
    timeout_ms: 5000,
    options: {},
    ...overrides,
  } as ProviderConfig;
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

describe("testConnection", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns ok=true with latency for healthy endpoint", async () => {
    const { mockFetch, restore } = await mockFetchHandler(async () => Response.json({ status: "ok" }));
    try {
      const config = makeConfig();
      const result = await testConnection(config);
      expect(result.ok).toBe(true);
      expect(typeof result.latencyMs).toBe("number");
      expect(result.latencyMs).toBeGreaterThanOrEqual(0);
      expect(mockFetch).toHaveBeenCalledTimes(1);
      const url = (mockFetch.mock.calls[0]![0] as string);
      expect(url).toContain("/health");
    } finally {
      restore();
    }
  });

  it("returns ok=false for non-2xx status", async () => {
    const { restore } = await mockFetchHandler(async () =>
      new Response("Internal Error", { status: 500 }),
    );
    try {
      const config = makeConfig();
      const result = await testConnection(config);
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("ENDPOINT_UNREACHABLE");
      expect(result.error?.retryable).toBe(true);
    } finally {
      restore();
    }
  });

  it("returns ENDPOINT_UNREACHABLE for network failure", async () => {
    const { restore } = await mockFetchHandler(async () => {
      throw new TypeError("network down");
    });
    try {
      const config = makeConfig();
      const result = await testConnection(config);
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("ENDPOINT_UNREACHABLE");
      expect(result.error?.retryable).toBe(true);
    } finally {
      restore();
    }
  });

  it("returns REQUEST_TIMEOUT on abort", async () => {
    const { restore } = await mockFetchHandler(async () => {
      throw new DOMException("aborted", "AbortError");
    });
    try {
      const config = makeConfig({ timeout_ms: 50 });
      const result = await testConnection(config);
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("REQUEST_TIMEOUT");
    } finally {
      restore();
    }
  });

  it("returns INVALID_INPUT when no endpoint configured", async () => {
    const config = makeConfig({ endpoint: undefined as unknown as string });
    const result = await testConnection(config);
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("INVALID_INPUT");
  });

  it("skips when offline and skipWhenOffline is true", async () => {
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
      const config = makeConfig();
      const result = await testConnection(config, { skipWhenOffline: true });
      expect(result.ok).toBe(false);
      expect(result.error?.code).toBe("ENDPOINT_UNREACHABLE");
      expect(result.error?.message).toContain("offline");
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
    }
  });

  it("does not skip when skipWhenOffline is false", async () => {
    const { restore } = await mockFetchHandler(async () =>
      Response.json({ status: "ok" }),
    );
    try {
      const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
      try {
        Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
        const config = makeConfig();
        const result = await testConnection(config, { skipWhenOffline: false });
        expect(result.ok).toBe(true);
      } finally {
        if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
      }
    } finally {
      restore();
    }
  });

  it("uses custom health path", async () => {
    const { mockFetch, restore } = await mockFetchHandler(async () => Response.json({ ok: true }));
    try {
      const config = makeConfig();
      await testConnection(config, { healthPath: "/ping" });
      const url = (mockFetch.mock.calls[0]![0] as string);
      expect(url).toContain("/ping");
    } finally {
      restore();
    }
  });
});

describe("isOffline", () => {
  it("returns false when navigator unavailable", () => {
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", { value: undefined, configurable: true });
      expect(isOffline()).toBe(false);
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
    }
  });

  it("returns true when navigator.onLine is false", () => {
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", { value: { onLine: false }, configurable: true });
      expect(isOffline()).toBe(true);
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
    }
  });
});
