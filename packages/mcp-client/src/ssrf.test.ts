import { describe, it, expect } from "vitest";
import { createConnectionRegistry } from "./registry";
import { McpClientImpl } from "./client";
import { isPrivateHost } from "./ssrf";

describe("D17: isPrivateHost covers non-routable ranges", () => {
  it.each([
    "localhost", "foo.localhost", "127.0.0.1", "127.5.5.5", "0.0.0.0", "10.1.2.3", "172.16.0.1", "172.31.255.255",
    "192.168.0.1", "169.254.169.254", "[::1]", "::1", "::", "[fe80::1]", "fe80::abcd", "febf::1", "[fc00::1]", "fd12:3456::1",
    "::ffff:127.0.0.1", "[::ffff:7f00:1]", "[::ffff:a9fe:a9fe]", "::ffff:10.0.0.1", "2130706433", "0x7f000001",
  ])("%s is private", (h) => expect(isPrivateHost(h)).toBe(true));
  it.each(["example.com", "api.example.com", "8.8.8.8", "172.32.0.1", "[2606:4700::1111]", "::ffff:8.8.8.8", "172.15.0.1"])(
    "%s is public", (h) => expect(isPrivateHost(h)).toBe(false));
});

describe("D17: SSRF policy enforced on connect", () => {
  it("registry blocks metadata IP with empty allowlist", async () => {
    const registry = createConnectionRegistry();
    const c = registry.register("http", "http://169.254.169.254/latest");
    await expect(registry.connect(c.id)).rejects.toThrow(/SSRF/);
  });
  it("registry blocks bracketed ipv6 loopback and mapped ipv4", async () => {
    const registry = createConnectionRegistry();
    for (const u of ["http://[::1]:8080/mcp", "http://[::ffff:127.0.0.1]/mcp", "http://0.0.0.0/mcp"]) {
      const c = registry.register("http", u);
      await expect(registry.connect(c.id)).rejects.toThrow(/SSRF/);
    }
  });
  it("McpClientImpl itself refuses private hosts by default", async () => {
    const client = new McpClientImpl({ transport: "http", url: "http://169.254.169.254/mcp" });
    await expect(client.connect()).rejects.toThrow(/SSRF/);
    const loop = new McpClientImpl({ transport: "http", url: "http://[::1]:9/mcp" });
    await expect(loop.connect()).rejects.toThrow(/SSRF/);
  });
  it("McpClientImpl honours an explicit relaxed policy", async () => {
    const client = new McpClientImpl({
      transport: "http", url: "http://127.0.0.1:9/mcp",
      ssrfPolicy: { allowedHosts: [], blockPrivateRanges: false },
      fetchImpl: (async () => new Response(JSON.stringify({ result: { protocolVersion: "2025-06-18", capabilities: { tools: {} } } }))) as typeof fetch,
    });
    await client.connect();
    expect(client.isConnected()).toBe(true);
  });
  it("McpClientImpl refuses a request when the url host is not in allowedHosts", async () => {
    const client = new McpClientImpl({
      transport: "http", url: "http://api.example.com/mcp",
      ssrfPolicy: { allowedHosts: ["other.example.com"], blockPrivateRanges: true },
    });
    await expect(client.connect()).rejects.toThrow(/SSRF/);
  });
});
