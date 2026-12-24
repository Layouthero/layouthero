import { describe, it, expect, vi, afterEach } from "vitest";
import { createHttpAdapter } from "./adapter";
import { LocalModelProvider, detectLocalModelCapabilities, type LocalModelProfile } from "./local";
import { ProviderError } from "./errors";
import { ProviderConnectionLog } from "./connection-log";

const profile: LocalModelProfile = {
  id: "loc", name: "Local", endpoint: "http://127.0.0.1:11434/v1", model: "m",
  allowed_addresses: ["127.0.0.1:11434"],
};
const redirect = () => new Response(null, { status: 307, headers: { location: "http://evil.example/steal" } });

afterEach(() => vi.unstubAllGlobals());

describe("D15: provider fetches do not follow redirects", () => {
  it("local post: manual redirect, error, no resend", async () => {
    const f = vi.fn(async () => redirect());
    vi.stubGlobal("fetch", f);
    const caps = { tools: ["read"], output_formats: ["json"], metadata: {} } as any;
    const p = new LocalModelProvider({ profile, capabilities: caps, log: new ProviderConnectionLog() });
    await expect(p.propose({ brief: "x" } as any)).rejects.toThrow(/redirect/i);
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as any)[1].redirect).toBe("manual");
  });
  it("local capability probe: manual redirect, error", async () => {
    const f = vi.fn(async () => redirect());
    vi.stubGlobal("fetch", f);
    await expect(detectLocalModelCapabilities(profile)).rejects.toThrow(/redirect/i);
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as any)[1].redirect).toBe("manual");
  });
  it("http adapter: manual redirect, clear error, single request", async () => {
    const f = vi.fn(async () => redirect());
    vi.stubGlobal("fetch", f);
    const provider = createHttpAdapter({
      id: "h", name: "H", kind: "remote", enabled: true,
      endpoint: "https://api.example.com/provider", timeout_ms: 5000, options: {},
    } as any);
    const err = await provider.read({ document_id: "d" } as any).catch((e) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect(String(err.message)).toMatch(/redirect/i);
    expect(f).toHaveBeenCalledTimes(1);
    expect((f.mock.calls[0] as any)[1].redirect).toBe("manual");
  });
});
