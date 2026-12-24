// Provider connection registry — AI01.
// Records every attempted or blocked provider connection (local probe, local
// model call, consent-gated cloud fallback) with redacted endpoints. This is
// the "connection registry" evidence source for local model runs.

import type { ProviderKind } from "./types";
import { redactSecretString } from "./redact";

export type ConnectionAction =
  | "capability_probe"
  | "read"
  | "propose"
  | "apply"
  | "render"
  | "fallback";

export type ConnectionOutcome = "ok" | "error" | "blocked";

export interface ConnectionLogEntry {
  seq: number;
  timestamp: string;
  provider_id: string;
  kind: ProviderKind;
  endpoint: string;
  action: ConnectionAction;
  outcome: ConnectionOutcome;
  reason?: string;
  duration_ms: number;
}

export interface ConnectionLogSnapshot {
  schema: "layouthero.connection-log.v1";
  entries: ConnectionLogEntry[];
}

export class ProviderConnectionLog {
  private entries: ConnectionLogEntry[] = [];
  private sequence = 0;

  record(input: Omit<ConnectionLogEntry, "seq" | "timestamp" | "endpoint"> & {
    endpoint: string;
    timestamp?: string;
  }): ConnectionLogEntry {
    this.sequence += 1;
    const entry: ConnectionLogEntry = {
      seq: this.sequence,
      timestamp: input.timestamp ?? new Date().toISOString(),
      provider_id: input.provider_id,
      kind: input.kind,
      endpoint: String(redactSecretString(input.endpoint)),
      action: input.action,
      outcome: input.outcome,
      duration_ms: Math.max(0, Math.floor(input.duration_ms)),
      ...(input.reason !== undefined ? { reason: String(redactSecretString(input.reason)) } : {}),
    };
    this.entries.push(entry);
    return entry;
  }

  list(): ConnectionLogEntry[] {
    return this.entries.map((entry) => ({ ...entry }));
  }

  snapshot(): ConnectionLogSnapshot {
    return {
      schema: "layouthero.connection-log.v1",
      entries: this.list(),
    };
  }

  clear(): void {
    this.entries = [];
    this.sequence = 0;
  }

  get size(): number {
    return this.entries.length;
  }
}
