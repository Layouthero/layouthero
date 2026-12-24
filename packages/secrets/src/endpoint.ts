// Endpoint security checker — M3-02, hardened by SE11.
// Validates endpoint URLs against allowed hosts, TLS requirements,
// auth schemes, and blocklist. No secrets are logged.
// SE11: check() consults the block map by hostname (fixes T-12) and blocks
// cloud metadata / private network addresses unless an explicit local profile
// opts in (fixes T-03 for IP literals; DNS resolution is a runtime concern).

import type { EndpointConfig, EndpointCheckResult } from "./types";

function parseHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function isTls(url: string): boolean {
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

function matchesHost(host: string, allowed: string[]): boolean {
  return allowed.some((a) => {
    const pattern = a.startsWith("*.") ? a.slice(1) : a;
    return host === pattern || host.endsWith(`.${pattern}`);
  });
}

const METADATA_HOSTS = new Set([
  "169.254.169.254",
  "fd00:ec2::254",
  "metadata.google.internal",
  "metadata",
]);

/** Cloud metadata endpoints are always blocked (SSRF credential theft). */
export function isMetadataHost(host: string): boolean {
  return METADATA_HOSTS.has(host.toLowerCase().replace(/^\[|\]$/g, ""));
}

/** Private/local network addresses (IP literals and localhost names). */
export function isPrivateNetworkHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (h.includes(":")) {
    // IPv6: loopback, unique-local (fc00::/7), link-local (fe80::/10).
    return h === "::1" || h.startsWith("fc") || h.startsWith("fd") || h.startsWith("fe80");
  }
  const parts = h.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d+$/.test(part))) {
    const [a, b] = parts.map(Number);
    if (a === 0 || a === 127 || a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

export function createEndpointChecker(defaultConfig?: Partial<EndpointConfig>): {
  check(url: string, config?: Partial<EndpointConfig>): EndpointCheckResult;
  register(endpoint: EndpointConfig): void;
  list(): EndpointConfig[];
  block(url: string, reason: string): void;
  unblock(url: string): void;
  isBlocked(url: string): boolean;
} {
  const endpoints = new Map<string, EndpointConfig>();
  const blockedHosts = new Map<string, string>();

  function normalizeEndpoint(
    url: string,
    override?: Partial<EndpointConfig>,
  ): EndpointConfig {
    const base: EndpointConfig = {
      url,
      allowedHosts: [],
      requireTls: true,
      allowedAuthSchemes: ["bearer"],
      blocked: false,
      allowPrivateNetwork: false,
      ...defaultConfig,
      ...override,
    };
    return base;
  }

  function check(url: string, config?: Partial<EndpointConfig>): EndpointCheckResult {
    const endpoint = normalizeEndpoint(url, config);
    const host = parseHost(url);

    if (!host) {
      return { allowed: false, reason: "Invalid endpoint URL", endpoint };
    }

    const blockedReason = blockedHosts.get(host);
    if (endpoint.blocked || blockedReason !== undefined) {
      return {
        allowed: false,
        reason: `Endpoint blocked: ${endpoint.blockReason ?? blockedReason ?? "no reason given"}`,
        endpoint,
      };
    }

    if (isMetadataHost(host)) {
      return { allowed: false, reason: "Cloud metadata endpoint is always blocked", endpoint };
    }

    if (isPrivateNetworkHost(host) && !endpoint.allowPrivateNetwork) {
      return {
        allowed: false,
        reason: "Private/local network address requires an explicit local profile",
        endpoint,
      };
    }

    if (endpoint.requireTls && !isTls(url)) {
      return { allowed: false, reason: "TLS is required for this endpoint", endpoint };
    }

    if (endpoint.allowedHosts.length > 0 && !matchesHost(host, endpoint.allowedHosts)) {
      return {
        allowed: false,
        reason: `Host "${host}" not in allowed hosts: ${endpoint.allowedHosts.join(", ")}`,
        endpoint,
      };
    }

    return { allowed: true, endpoint };
  }

  function register(endpoint: EndpointConfig): void {
    endpoints.set(endpoint.url, { ...endpoint });
  }

  function list(): EndpointConfig[] {
    return Array.from(endpoints.values());
  }

  function block(url: string, reason: string): void {
    const host = parseHost(url);
    if (!host) return;
    blockedHosts.set(host, reason);
    const existing = endpoints.get(url) || normalizeEndpoint(url);
    endpoints.set(url, { ...existing, blocked: true, blockReason: reason });
  }

  function unblock(url: string): void {
    const host = parseHost(url);
    if (host) blockedHosts.delete(host);
    const existing = endpoints.get(url);
    if (!existing) return;
    endpoints.set(url, { ...existing, blocked: false, blockReason: undefined });
  }

  function isBlocked(url: string): boolean {
    const host = parseHost(url);
    if (host && blockedHosts.has(host)) return true;
    const existing = endpoints.get(url);
    return existing?.blocked ?? false;
  }

  return { check, register, list, block, unblock, isBlocked };
}

export function validateAuthScheme(
  scheme: string,
  allowed: string[],
): { ok: boolean; reason?: string } {
  const normalized = scheme.toLowerCase();
  if (!allowed.some((s) => s.toLowerCase() === normalized)) {
    return {
      ok: false,
      reason: `Auth scheme "${scheme}" not allowed. Allowed: ${allowed.join(", ")}`,
    };
  }
  return { ok: true };
}

export function isCredentialLeak(value: string): boolean {
  const patterns = [
    /\bsk-[A-Za-z0-9_-]{12,}\b/,
    /\bAIza[0-9A-Za-z_-]{20,}\b/,
    /\bghp_[0-9A-Za-z]{20,}\b/,
    /\bBearer\s+[A-Za-z0-9._-]{16,}\b/i,
    /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}:[^\s@]+@/, // user:pass@host
  ];
  return patterns.some((p) => p.test(value));
}
