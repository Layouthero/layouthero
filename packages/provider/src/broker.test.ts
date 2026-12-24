import { describe, expect, it, beforeEach, afterEach, vi } from "vitest";
import {
  ProviderBroker,
  createBrokerCallResult,
  createBrokerError,
} from "./broker";
import {
  MockProvider,
  createDefaultMockConfig,
} from "./mock";
import { createHttpAdapter } from "./adapter";
import { ProviderError } from "./errors";

const ctx = {
  actor_id: "actor-1",
  document_id: "doc-1",
  project_id: "proj-1",
  revision: 1,
};

function makeMockConfig(id: string, enabled = true) {
  return createDefaultMockConfig(id, enabled);
}

function makeBroker() {
  return new ProviderBroker({
    rateLimitPerMinute: 0,
    enableOfflineHandling: false,
  });
}

function navigatorDescriptor(onLine: boolean) {
  return { value: { onLine }, configurable: true };
}

describe("ProviderBroker — registration", () => {
  let broker: ProviderBroker;

  beforeEach(() => {
    broker = makeBroker();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("registers a mock provider and returns ok", () => {
    const config = makeMockConfig("mock-1");
    const provider = new MockProvider(config);
    const result = broker.registerProvider(config, provider);
    expect(result.ok).toBe(true);
  });

  it("rejects duplicate registration", () => {
    const config = makeMockConfig("mock-1");
    const provider = new MockProvider(config);
    broker.registerProvider(config, provider);
    const result = broker.registerProvider(config, provider);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PROVIDER_NOT_FOUND");
    }
  });

  it("getProvider throws for unknown id", () => {
    expect(() => broker.getProvider("unknown")).toThrow(ProviderError);
  });

  it("getProvider throws for disabled provider", () => {
    const config = makeMockConfig("disabled-1", false);
    const provider = new MockProvider(config);
    broker.registerProvider(config, provider);
    expect(() => broker.getProvider("disabled-1")).toThrow(ProviderError);
  });

  it("getProvider throws for provider without consent", () => {
    const config = {
      ...makeMockConfig("remote-1"),
      kind: "remote" as const,
      endpoint: "https://example.com/provider",
    };
    const provider = createHttpAdapter(config);
    broker.registerProvider(config, provider);
    expect(() => broker.getProvider("remote-1")).toThrow(ProviderError);
  });

  it("getProvider works after consent is granted", () => {
    const config = {
      ...makeMockConfig("remote-2"),
      kind: "remote" as const,
      endpoint: "https://example.com/provider2",
    };
    const provider = createHttpAdapter(config);
    broker.registerProvider(config, provider);
    broker.requestCustomEndpointConsent(config.endpoint!, "user-1");
    const p = broker.getProvider("remote-2");
    expect(p.id).toBe("remote-2");
  });
});

describe("ProviderBroker — consent", () => {
  let broker: ProviderBroker;

  beforeEach(() => {
    broker = makeBroker();
  });

  it("requestCustomEndpointConsent grants consent", () => {
    const consent = broker.requestCustomEndpointConsent("https://api.example.com", "user-1");
    expect(consent.state).toBe("granted");
    expect(consent.consentedBy).toBe("user-1");
    expect(broker.hasConsent("https://api.example.com")).toBe(true);
  });

  it("revokeConsent revokes consent", () => {
    broker.requestCustomEndpointConsent("https://api.example.com", "user-1");
    expect(broker.hasConsent("https://api.example.com")).toBe(true);
    expect(broker.revokeConsent("https://api.example.com")).toBe(true);
    expect(broker.hasConsent("https://api.example.com")).toBe(false);
  });

  it("revokeConsent returns false for unknown endpoint", () => {
    expect(broker.revokeConsent("https://unknown.example.com")).toBe(false);
  });
});

describe("ProviderBroker — listing", () => {
  let broker: ProviderBroker;

  beforeEach(() => {
    broker = makeBroker();
  });

  it("listProviders returns all registered providers", () => {
    const c1 = makeMockConfig("p1");
    const c2 = makeMockConfig("p2", false);
    broker.registerProvider(c1, new MockProvider(c1));
    broker.registerProvider(c2, new MockProvider(c2));
    const list = broker.listProviders();
    expect(list.length).toBe(2);
    expect(list.map((p) => p.id).sort()).toEqual(["p1", "p2"]);
    expect(list.find((p) => p.id === "p2")?.enabled).toBe(false);
  });

  it("listUsableProviders returns only enabled providers with consent", () => {
    const c1 = makeMockConfig("p1");
    const c2 = makeMockConfig("p2", false);
    const c3 = {
      ...makeMockConfig("p3"),
      kind: "remote" as const,
      endpoint: "https://example.com/p3",
    };
    broker.registerProvider(c1, new MockProvider(c1));
    broker.registerProvider(c2, new MockProvider(c2));
    broker.registerProvider(c3, new MockProvider(c3));
    const usable = broker.listUsableProviders();
    expect(usable.map((p) => p.id)).toEqual(["p1"]);
  });

  it("getCapabilities returns typed capabilities", () => {
    const config = makeMockConfig("cap-1");
    const provider = new MockProvider(config);
    broker.registerProvider(config, provider);
    const caps = broker.getCapabilities("cap-1");
    expect(caps.streaming).toBe(true);
    expect(caps.cancel).toBe(true);
    expect(caps.tools).toContain("propose");
  });

  it("getCapabilities throws for unknown provider", () => {
    expect(() => broker.getCapabilities("unknown")).toThrow(ProviderError);
  });
});

describe("ProviderBroker — rate limiting", () => {
  it("limits calls per minute when rateLimitPerMinute is set", async () => {
    const broker = new ProviderBroker({ rateLimitPerMinute: 2, enableOfflineHandling: false });
    const config = makeMockConfig("rl-1");
    broker.registerProvider(config, new MockProvider(config));

    const r1 = await broker.read("rl-1", { query: "a", context: ctx });
    const r2 = await broker.read("rl-1", { query: "b", context: ctx });
    const r3 = await broker.read("rl-1", { query: "c", context: ctx });

    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
    expect(r3.ok).toBe(false);
    if (!r3.ok) {
      expect(r3.error.code).toBe("REQUEST_TIMEOUT");
    }
  });

  it("allows unlimited calls when rateLimitPerMinute is 0", async () => {
    const broker = new ProviderBroker({ rateLimitPerMinute: 0, enableOfflineHandling: false });
    const config = makeMockConfig("rl-2");
    broker.registerProvider(config, new MockProvider(config));

    for (let i = 0; i < 10; i++) {
      const r = await broker.read("rl-2", { query: `q${i}`, context: ctx });
      expect(r.ok).toBe(true);
    }
  });
});

describe("ProviderBroker — offline handling", () => {
  it("throws ENDPOINT_UNREACHABLE when offline", async () => {
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", navigatorDescriptor(false));
      const broker = new ProviderBroker({ enableOfflineHandling: true });
      const config = makeMockConfig("off-1");
      broker.registerProvider(config, new MockProvider(config));
      const r = await broker.read("off-1", { query: "q", context: ctx });
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.error.code).toBe("ENDPOINT_UNREACHABLE");
      }
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
    }
  });

  it("does not throw when offline handling is disabled", async () => {
    const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    try {
      Object.defineProperty(globalThis, "navigator", navigatorDescriptor(false));
      const broker = new ProviderBroker({ enableOfflineHandling: false });
      const config = makeMockConfig("off-2");
      broker.registerProvider(config, new MockProvider(config));
      const r = await broker.read("off-2", { query: "q", context: ctx });
      expect(r.ok).toBe(true);
    } finally {
      if (origDescriptor) Object.defineProperty(globalThis, "navigator", origDescriptor);
    }
  });
});

describe("ProviderBroker — read/propose/apply/render", () => {
  let broker: ProviderBroker;

  beforeEach(() => {
    broker = makeBroker();
  });

  it("read returns results through the broker", async () => {
    const config = makeMockConfig("read-1");
    broker.registerProvider(config, new MockProvider(config));
    const r = await broker.read("read-1", { query: "hello", context: ctx });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.total).toBe(5);
      expect(r.data.results.length).toBe(5);
    }
  });

  it("propose returns a proposal through the broker", async () => {
    const config = makeMockConfig("prop-1");
    broker.registerProvider(config, new MockProvider(config));
    const r = await broker.propose("prop-1", { prompt: "make a button", context: ctx });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.proposal_id).toBeDefined();
      expect(r.data.summary).toContain("make a button");
    }
  });

  it("apply returns ok after a proposal", async () => {
    const config = makeMockConfig("apply-1");
    broker.registerProvider(config, new MockProvider(config));
    const prop = await broker.propose("apply-1", { prompt: "make a button", context: ctx });
    expect(prop.ok).toBe(true);
    if (!prop.ok) throw new Error("propose failed");
    const r = await broker.apply("apply-1", { proposal_id: prop.data.proposal_id, context: ctx });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.ok).toBe(true);
      expect(r.data.revision).toBeDefined();
    }
  });

  it("render returns output through the broker", async () => {
    const config = makeMockConfig("render-1");
    broker.registerProvider(config, new MockProvider(config));
    const r = await broker.render("render-1", { document_id: "doc-1", format: "svg" });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.data.format).toBe("svg");
      expect(r.data.byte_length).toBeGreaterThan(0);
    }
  });

  it("returns ok=false for unknown provider without throwing", async () => {
    const r = await broker.read("unknown", { query: "q", context: ctx });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("PROVIDER_NOT_FOUND");
    }
  });

  it("returns ok=false for disabled provider without throwing", async () => {
    const config = makeMockConfig("disabled-2", false);
    broker.registerProvider(config, new MockProvider(config));
    const r = await broker.read("disabled-2", { query: "q", context: ctx });
    expect(r.ok).toBe(false);
  });
});

describe("ProviderBroker — setEnabled", () => {
  it("toggles provider enabled state", () => {
    const broker = makeBroker();
    const config = makeMockConfig("toggle-1");
    broker.registerProvider(config, new MockProvider(config));
    expect(broker.setEnabled("toggle-1", false)).toBe(true);
    expect(broker.listUsableProviders().map((p) => p.id)).not.toContain("toggle-1");
    expect(broker.setEnabled("toggle-1", true)).toBe(true);
    expect(broker.listUsableProviders().map((p) => p.id)).toContain("toggle-1");
  });

  it("setEnabled returns false for unknown provider", () => {
    const broker = makeBroker();
    expect(broker.setEnabled("unknown", true)).toBe(false);
  });
});

describe("ProviderBroker — secret redaction", () => {
  it("redacts secret-like keys in objects", () => {
    const value = {
      name: "provider-1",
      apiKey: "sk-live-1234567890abcdef",
      bearerToken: "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
      password: "super-secret",
      nested: { auth: "secret-token-12345", public: "visible" },
      safe: "this is fine",
    };
    const redacted = ProviderBroker.redactSecrets(value);
    expect(JSON.stringify(redacted)).not.toContain("sk-live-1234567890abcdef");
    expect(JSON.stringify(redacted)).not.toContain("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9");
    expect(JSON.stringify(redacted)).not.toContain("super-secret");
    expect(JSON.stringify(redacted)).not.toContain("secret-token-12345");
    expect(JSON.stringify(redacted)).toContain("this is fine");
    expect(JSON.stringify(redacted)).toContain("[REDACTED]");
  });

  it("createBrokerCallResult and createBrokerError shape results", () => {
    const ok = createBrokerCallResult({ total: 1 });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.data.total).toBe(1);
    }

    const err = createBrokerError({ code: "ENDPOINT_UNREACHABLE", message: "down", retryable: true });
    expect(err.ok).toBe(false);
    if (!err.ok) {
      expect(err.error.code).toBe("ENDPOINT_UNREACHABLE");
      expect(err.error.retryable).toBe(true);
    }
  });
});
