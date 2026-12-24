// M3-08.02: what was refused or failed when an external MCP server was used. Kept on this device in its own
// storage key, never in a project, an export or a request. Entries hold a time, the saved server's id, a tool
// name, a code and a position; no result text, no server message, no argument, address or token.
import * as React from "react";
import { DiagnosticsLog, TOOL_NAME_PATTERN, type DiagnosticEntry } from "@layouthero/mcp-client";
import { safeStorageGet, safeStorageRemove, safeStorageSet } from "../preferences.ts";

export const MCP_DIAGNOSTICS_KEY = "layouthero:mcp-diagnostics-v1";
export const MAX_MCP_DIAGNOSTICS = 100;
const EMPTY: readonly DiagnosticEntry[] = [];

function isEntry(value: unknown): value is DiagnosticEntry {
  const e = (value ?? {}) as Record<string, unknown>;
  return (
    typeof e.at === "string" && !Number.isNaN(Date.parse(e.at)) && e.at.length <= 30 &&
    typeof e.server === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(e.server) &&
    typeof e.code === "string" && /^[A-Z_]{1,40}$/.test(e.code) &&
    typeof e.detail === "string" && e.detail.length <= 300 &&
    (e.tool === undefined || (typeof e.tool === "string" && (TOOL_NAME_PATTERN.test(e.tool) || /^#\d+$/.test(e.tool))))
  );
}

const listeners = new Set<() => void>();
let cache: { raw: string | null; entries: readonly DiagnosticEntry[] } | null = null;

export function readMcpDiagnostics(): readonly DiagnosticEntry[] {
  const raw = safeStorageGet(MCP_DIAGNOSTICS_KEY);
  if (cache?.raw === raw) return cache.entries;
  let entries = EMPTY;
  try {
    const parsed: unknown = JSON.parse(raw ?? "[]");
    if (Array.isArray(parsed)) entries = parsed.filter(isEntry).slice(-MAX_MCP_DIAGNOSTICS);
  } catch {
    /* damaged: start again */
  }
  cache = { raw, entries };
  return entries;
}

function write(entries: readonly DiagnosticEntry[]): void {
  if (entries.length === 0) safeStorageRemove(MCP_DIAGNOSTICS_KEY);
  else safeStorageSet(MCP_DIAGNOSTICS_KEY, JSON.stringify(entries.slice(-MAX_MCP_DIAGNOSTICS)));
  cache = null;
  for (const listener of [...listeners]) listener();
}

/** Without an argument: everything. */
export function clearMcpDiagnostics(serverId?: string): void {
  write(serverId === undefined ? [] : readMcpDiagnostics().filter((entry) => entry.server !== serverId));
}

/** The client's log, which also keeps each entry on the device. */
export class StoredDiagnosticsLog extends DiagnosticsLog {
  override record(entry: Omit<DiagnosticEntry, "at">): void {
    super.record(entry);
    const added = this.list().at(-1)!;
    if (isEntry(added)) write([...readMcpDiagnostics(), added]);
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === MCP_DIAGNOSTICS_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useMcpDiagnostics(): readonly DiagnosticEntry[] {
  return React.useSyncExternalStore(subscribe, readMcpDiagnostics, () => EMPTY);
}
