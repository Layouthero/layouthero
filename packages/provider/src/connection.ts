// Connection testing — M3-03.
// Pings a provider endpoint and reports latency/reachability, with offline/skip handling.

import { ProviderErrorCode } from "./errors";
import type { ProviderConfig } from "./types";

export interface ConnectionTestResult {
  /** Whether the connection test succeeded. */
  ok: boolean;
  /** Round-trip latency in milliseconds, if the test succeeded. */
  latencyMs?: number;
  /** Error information when the test failed. */
  error?: { code: string; message: string; retryable: boolean };
}

/** Default path used when probing endpoint reachability. */
const DEFAULT_HEALTH_PATH = "/health";

/**
 * Determines whether the current environment is offline.
 * Falls back to false in non-browser (Node/vitest) environments where
 * navigator is unavailable, so connection tests are not skipped by default.
 */
export function isOffline(): boolean {
  if (typeof navigator !== "undefined" && typeof navigator.onLine === "boolean") {
    return !navigator.onLine;
  }
  return false;
}

/**
 * Tests connectivity to a provider endpoint with a GET request.
 * Returns quickly with ok=false (not thrown) when the endpoint is unreachable,
 * so callers can decide skip/offline behavior without try/catch.
 */
export async function testConnection(
  config: ProviderConfig,
  options: {
    /** Health path appended to the endpoint. Default "/health". */
    healthPath?: string;
    /** Timeout in ms. Defaults to config.timeout_ms or 5000. */
    timeoutMs?: number;
    /** When true and the environment is offline, returns ok=false without fetching. */
    skipWhenOffline?: boolean;
  } = {},
): Promise<ConnectionTestResult> {
  const { healthPath = DEFAULT_HEALTH_PATH, skipWhenOffline = true } = options;
  const timeoutMs = options.timeoutMs ?? config.timeout_ms ?? 5000;

  if (!config.endpoint) {
    return {
      ok: false,
      error: {
        code: ProviderErrorCode.INVALID_INPUT,
        message: `Provider "${config.id}" has no endpoint configured.`,
        retryable: false,
      },
    };
  }

  if (skipWhenOffline && isOffline()) {
    return {
      ok: false,
      error: {
        code: ProviderErrorCode.ENDPOINT_UNREACHABLE,
        message: "Device is offline; connection test skipped.",
        retryable: true,
      },
    };
  }

  const url = endpointForHealth(config.endpoint, healthPath);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const start = performanceNow();

  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    clearTimeout(timeoutId);
    const latencyMs = performanceNow() - start;

    return {
      ok: response.ok,
      latencyMs,
      ...(!response.ok && {
        error: {
          code: ProviderErrorCode.ENDPOINT_UNREACHABLE,
          message: `Endpoint responded with status ${response.status}`,
          retryable: response.status >= 500,
        },
      }),
    };
  } catch (cause) {
    clearTimeout(timeoutId);
    const latencyMs = performanceNow() - start;

    if (cause instanceof Error && cause.name === "AbortError") {
      return {
        ok: false,
        latencyMs,
        error: {
          code: ProviderErrorCode.REQUEST_TIMEOUT,
          message: `Connection test to ${config.endpoint} timed out after ${timeoutMs}ms`,
          retryable: true,
        },
      };
    }

    return {
      ok: false,
      latencyMs,
      error: {
        code: ProviderErrorCode.ENDPOINT_UNREACHABLE,
        message: `Endpoint ${config.endpoint} is unreachable: ${(cause as Error)?.message ?? String(cause)}`,
        retryable: true,
      },
    };
  }
}

function endpointForHealth(base: string, path: string): string {
  const normalizedBase = base.replace(/\/$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${normalizedBase}${normalizedPath}`;
}

function performanceNow(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

/**
 * Runs connection tests for all enabled providers in a registry.
 * Returns results keyed by provider id.
 */
export async function testRegistryConnections(
  registry: { listEnabled(): Array<{ config: ProviderConfig }> },
  options?: Parameters<typeof testConnection>[1],
): Promise<Record<string, ConnectionTestResult>> {
  const results: Record<string, ConnectionTestResult> = {};
  for (const entry of registry.listEnabled()) {
    results[entry.config.id] = await testConnection(entry.config, options);
  }
  return results;
}
