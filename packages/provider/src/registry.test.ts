import { describe, expect, it, beforeEach, afterEach } from "vitest";
import { ProviderRegistry } from "./registry";
import { createMockProvider } from "./mock";
import { ProviderError } from "./errors";

function makeConfig(overrides: Record<string, unknown> = {}) {
  return {
    id: "test-provider",
    name: "Test Provider",
    kind: "mock" as const,
    enabled: true,
    ...overrides,
  } as never;
}

describe("ProviderRegistry", () => {
  let registry: ProviderRegistry;

  beforeEach(() => {
    registry = new ProviderRegistry();
  });

  afterEach(() => {
    registry.clear();
  });

  it("registers and retrieves a provider", () => {
    const config = makeConfig({ id: "p1", name: "Provider One" });
    const provider = createMockProvider(config as never);
    const result = registry.register(config as never, provider);
    expect(result.ok).toBe(true);
    expect(registry.has("p1")).toBe(true);
    expect(registry.get("p1")).toBe(provider);
    expect(registry.size).toBe(1);
  });

  it("rejects duplicate registration", () => {
    const config = makeConfig({ id: "p1" });
    const provider = createMockProvider(config as never);
    registry.register(config as never, provider);
    const result = registry.register(config as never, provider);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("PROVIDER_ALREADY_REGISTERED");
    }
  });

  it("returns undefined for missing provider in non-strict mode", () => {
    const nonStrict = new ProviderRegistry({ strict: false });
    expect(nonStrict.get("missing")).toBeUndefined();
    nonStrict.clear();
  });

  it("throws for missing provider in strict mode", () => {
    expect(() => registry.get("missing")).toThrow(ProviderError);
  });

  it("lists providers and filters by kind", () => {
    const c1 = makeConfig({ id: "p1", kind: "mock" });
    const c2 = makeConfig({ id: "p2", kind: "remote" });
    registry.register(c1 as never, createMockProvider(c1 as never));
    registry.register(c2 as never, createMockProvider(c2 as never));
    expect(registry.list().length).toBe(2);
    expect(registry.findByKind("mock").length).toBe(1);
    expect(registry.findByKind("remote").length).toBe(1);
    expect(registry.findByKind("native").length).toBe(0);
  });

  it("enables and disables providers", () => {
    const config = makeConfig({ id: "p1" });
    const provider = createMockProvider(config as never);
    registry.register(config as never, provider);
    expect(registry.isEnabled("p1")).toBe(true);
    expect(registry.disable("p1")).toBe(true);
    expect(registry.isEnabled("p1")).toBe(false);
    expect(registry.listEnabled().length).toBe(0);
    expect(registry.enable("p1")).toBe(true);
    expect(registry.listEnabled().length).toBe(1);
  });

  it("returns false for enable/disable/remove of missing provider", () => {
    expect(registry.enable("missing")).toBe(false);
    expect(registry.disable("missing")).toBe(false);
    expect(registry.remove("missing")).toBe(false);
  });

  it("removes a provider", () => {
    const config = makeConfig({ id: "p1" });
    registry.register(config as never, createMockProvider(config as never));
    expect(registry.remove("p1")).toBe(true);
    expect(registry.has("p1")).toBe(false);
    expect(registry.size).toBe(0);
  });

  it("resolve throws when provider is disabled", () => {
    const config = makeConfig({ id: "p1", enabled: false });
    const provider = createMockProvider(config as never);
    registry.register(config as never, provider);
    expect(() => registry.resolve("p1")).toThrow(ProviderError);
  });

  it("resolveCapabilities returns capabilities of enabled provider", () => {
    const config = makeConfig({ id: "p1" });
    const provider = createMockProvider(config as never);
    registry.register(config as never, provider);
    const caps = registry.resolveCapabilities("p1");
    expect(caps.tools).toContain("read");
    expect(caps.streaming).toBe(true);
  });
});
