// M3-08.01: persistent registry of external MCP servers the user added.
// Stored in the per-device preferences object (`mcpServers` field), like the AI profiles — never in the
// document, an export or a log. A server never holds a token: `tokenRef` is only the id of a record in the
// passphrase-encrypted vault (D16); the token is read from the unlocked vault per request.
import * as React from "react";
import { isPrivateHost } from "@layouthero/mcp-client";
import { KEY_REF_PATTERN } from "../secrets/profileKey.ts";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageGet, safeStorageSet } from "../preferences.ts";

export type McpTransportKind = "stdio" | "http";
export type McpToolPermission = "allow" | "ask" | "deny";
export const MCP_TOOL_PERMISSIONS: readonly McpToolPermission[] = ["allow", "ask", "deny"];

export interface McpToolInfo {
  name: string;
  description: string;
  /** True when the tool needs no arguments, so the UI can offer a one-click try. */
  noArgs: boolean;
  /** Fingerprint of the definition the person saw when they set the permission. */
  digest?: string;
}

export interface McpLastTest {
  at: string;
  ok: boolean;
  /** Stable error code (see mcpRuntime). Text is localised at the UI boundary. */
  code?: string;
  /** Technical, content-free reason. Shown collapsed. */
  detail?: string;
}

export interface SavedMcpServer {
  id: string;
  name: string;
  transport: McpTransportKind;
  /** stdio: executable (started only by the CLI / desktop app, never by the browser). */
  command?: string;
  args?: string[];
  /** http: endpoint. Loopback by default. */
  url?: string;
  /** http: the one non-loopback host the user explicitly allowed (https only). */
  allowedHost?: string;
  /** http: hosts whose https addresses may appear in this server's results. Default: only the server's own address. */
  resultHosts?: string[];
  enabled: boolean;
  /** Vault record id of the bearer token. Not a secret. */
  tokenRef?: string;
  /** Per-tool policy. Tools not listed use "ask". */
  toolPermissions: Record<string, McpToolPermission>;
  tools?: McpToolInfo[];
  lastTest?: McpLastTest;
}

export interface McpServersState {
  servers: SavedMcpServer[];
}

export const MAX_MCP_SERVERS = 20;
const MAX_TOOLS = 128;
const MAX_RESULT_HOSTS = 10;
const HOST_NAME = /^(?=.{1,253}$)[a-z0-9-]{1,63}(?:\.[a-z0-9-]{1,63})+$/;
const FIELD = "mcpServers";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,64}$/;
const EMPTY: McpServersState = { servers: [] };

export type McpDraftErrorCode =
  | "NAME_REQUIRED"
  | "COMMAND_REQUIRED"
  | "COMMAND_INVALID"
  | "ENDPOINT_INVALID"
  | "ENDPOINT_NOT_LOOPBACK"
  | "ENDPOINT_NOT_ALLOWED"
  | "RESULT_HOSTS_INVALID"
  | "TOO_MANY";

export type McpDraftResult =
  | { ok: true; server: SavedMcpServer }
  | { ok: false; code: McpDraftErrorCode; detail: string };

export interface McpServerDraft {
  id?: string;
  name: string;
  transport: McpTransportKind;
  command?: string;
  /** Space separated; "double" or 'single' quotes group words. */
  argsText?: string;
  url?: string;
  allowedHost?: string;
  /** Host names separated by commas or spaces. */
  resultHostsText?: string;
  enabled?: boolean;
  tokenRef?: string;
}

/** Quote-aware split. No shell is ever involved: the result is an argv array. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) out.push(m[1] ?? m[2] ?? m[3] ?? "");
  return out;
}

function isMetadataLike(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, "");
  return h.startsWith("169.254.") || h === "metadata.google.internal" || h === "metadata" || h === "fd00:ec2::254" || h === "0.0.0.0";
}

function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return `mcp-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function validateMcpServerDraft(draft: McpServerDraft): McpDraftResult {
  const name = draft.name.trim().slice(0, 60);
  if (!name) return { ok: false, code: "NAME_REQUIRED", detail: "name" };
  const base = {
    id: draft.id ?? newId(),
    name,
    enabled: draft.enabled ?? true,
    toolPermissions: {} as Record<string, McpToolPermission>,
    ...(draft.tokenRef && KEY_REF_PATTERN.test(draft.tokenRef) ? { tokenRef: draft.tokenRef } : {}),
  };
  if (draft.transport === "stdio") {
    const command = (draft.command ?? "").trim();
    if (!command) return { ok: false, code: "COMMAND_REQUIRED", detail: "command" };
    const args = splitArgs(draft.argsText ?? "");
    if (command.length > 512 || /[\0\r\n]/.test(command) || args.length > 32 || args.some((a) => a.length > 1024 || /[\0\r\n]/.test(a))) {
      return { ok: false, code: "COMMAND_INVALID", detail: "STDIO_SPEC_INVALID" };
    }
    // A stdio server has no network endpoint, so no token applies.
    const { tokenRef: _unused, ...rest } = base as typeof base & { tokenRef?: string };
    return { ok: true, server: { ...rest, transport: "stdio", command, args } };
  }
  const raw = (draft.url ?? "").trim();
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.hash) {
    return { ok: false, code: "ENDPOINT_INVALID", detail: "ENDPOINT_INVALID" };
  }
  const host = url.hostname.toLowerCase();
  const allowed = (draft.allowedHost ?? "").trim().toLowerCase();
  if (isMetadataLike(host)) {
    return { ok: false, code: "ENDPOINT_NOT_ALLOWED", detail: `ENDPOINT_NOT_ALLOWED: host "${host}" is always blocked` };
  }
  if (!LOOPBACK.has(host)) {
    if (!allowed) {
      return { ok: false, code: "ENDPOINT_NOT_LOOPBACK", detail: `ENDPOINT_NOT_LOOPBACK: host "${host}" is not a loopback address` };
    }
    if (allowed !== host || url.protocol !== "https:") {
      return {
        ok: false,
        code: "ENDPOINT_NOT_ALLOWED",
        detail: allowed !== host ? `ENDPOINT_NOT_ALLOWED: "${host}" is not the allowed host` : "ENDPOINT_NOT_ALLOWED: non-loopback hosts need https",
      };
    }
  }
  const resultHosts = [...new Set((draft.resultHostsText ?? "").toLowerCase().split(/[\s,]+/).filter(Boolean))];
  if (resultHosts.length > MAX_RESULT_HOSTS || resultHosts.some((name) => !HOST_NAME.test(name) || isPrivateHost(name) || isMetadataLike(name))) {
    return { ok: false, code: "RESULT_HOSTS_INVALID", detail: `at most ${MAX_RESULT_HOSTS} public host names, without a scheme, port or path` };
  }
  return {
    ok: true,
    server: {
      ...base,
      ...(resultHosts.length > 0 ? { resultHosts } : {}),
      transport: "http",
      url: url.toString(),
      ...(!LOOPBACK.has(host) ? { allowedHost: host } : {}),
    },
  };
}

function sanitizeServer(entry: unknown): SavedMcpServer | null {
  if (typeof entry !== "object" || entry === null) return null;
  const e = entry as Record<string, unknown>;
  if (typeof e.id !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(e.id) || typeof e.name !== "string") return null;
  const transport = e.transport === "stdio" ? "stdio" : e.transport === "http" ? "http" : null;
  if (!transport) return null;
  // Stored data is untrusted: re-run the same validation.
  const checked = validateMcpServerDraft({
    id: e.id,
    name: e.name,
    transport,
    command: typeof e.command === "string" ? e.command : undefined,
    argsText: Array.isArray(e.args) ? e.args.filter((a): a is string => typeof a === "string").map((a) => `"${a.replace(/"/g, "'")}"`).join(" ") : "",
    url: typeof e.url === "string" ? e.url : undefined,
    allowedHost: typeof e.allowedHost === "string" ? e.allowedHost : undefined,
    resultHostsText: Array.isArray(e.resultHosts) ? e.resultHosts.filter((h) => typeof h === "string").join(",") : undefined,
    enabled: e.enabled !== false,
    tokenRef: typeof e.tokenRef === "string" ? e.tokenRef : undefined,
  });
  if (!checked.ok) return null;
  const server = checked.server;
  const perms: Record<string, McpToolPermission> = {};
  if (typeof e.toolPermissions === "object" && e.toolPermissions !== null) {
    for (const [tool, value] of Object.entries(e.toolPermissions as Record<string, unknown>).slice(0, MAX_TOOLS)) {
      if (TOOL_NAME.test(tool) && (value === "allow" || value === "ask" || value === "deny")) perms[tool] = value;
    }
  }
  server.toolPermissions = perms;
  if (Array.isArray(e.tools)) {
    const tools: McpToolInfo[] = [];
    for (const t of e.tools.slice(0, MAX_TOOLS)) {
      const r = (t ?? {}) as Record<string, unknown>;
      if (typeof r.name === "string" && TOOL_NAME.test(r.name)) {
        tools.push({ name: r.name, description: typeof r.description === "string" ? r.description.slice(0, 300) : "", noArgs: r.noArgs === true, ...(typeof r.digest === "string" && /^[0-9a-f]{64}$/.test(r.digest) ? { digest: r.digest } : {}) });
      }
    }
    server.tools = tools;
  }
  const lt = e.lastTest as Record<string, unknown> | undefined;
  if (lt && typeof lt.at === "string" && typeof lt.ok === "boolean") {
    server.lastTest = {
      at: lt.at.slice(0, 40),
      ok: lt.ok,
      ...(typeof lt.code === "string" ? { code: lt.code.slice(0, 40) } : {}),
      ...(typeof lt.detail === "string" ? { detail: lt.detail.slice(0, 300) } : {}),
    };
  }
  return server;
}

function sanitize(raw: unknown): McpServersState {
  if (typeof raw !== "object" || raw === null) return EMPTY;
  const list = Array.isArray((raw as Record<string, unknown>).servers) ? ((raw as Record<string, unknown>).servers as unknown[]) : [];
  const servers: SavedMcpServer[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const server = sanitizeServer(entry);
    if (!server || seen.has(server.id)) continue;
    seen.add(server.id);
    servers.push(server);
    if (servers.length >= MAX_MCP_SERVERS) break;
  }
  return { servers };
}

let cache: { raw: string | null; state: McpServersState } | null = null;
const listeners = new Set<() => void>();

export function getMcpServersSnapshot(): McpServersState {
  const raw = safeStorageGet(PREFERENCES_STORAGE_KEY);
  if (cache && cache.raw === raw) return cache.state;
  const stored = readRawObject(PREFERENCES_STORAGE_KEY);
  cache = { raw, state: sanitize(stored?.[FIELD]) };
  return cache.state;
}

function write(next: McpServersState): McpServersState {
  const existing = readRawObject(PREFERENCES_STORAGE_KEY) ?? {};
  const merged: Record<string, unknown> = { ...existing };
  if (next.servers.length === 0) delete merged[FIELD];
  else merged[FIELD] = { servers: next.servers };
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  cache = null;
  for (const listener of [...listeners]) listener();
  return getMcpServersSnapshot();
}

/** Insert or replace by id. Existing per-tool permissions, tool list and last test are kept on edit. */
export function saveMcpServer(server: SavedMcpServer): { ok: true } | { ok: false; code: "TOO_MANY" } {
  const current = getMcpServersSnapshot().servers;
  const previous = current.find((s) => s.id === server.id);
  if (!previous && current.length >= MAX_MCP_SERVERS) return { ok: false, code: "TOO_MANY" };
  const merged: SavedMcpServer = previous
    ? { ...server, toolPermissions: server.toolPermissions && Object.keys(server.toolPermissions).length ? server.toolPermissions : previous.toolPermissions, tools: server.tools ?? previous.tools, lastTest: server.lastTest ?? previous.lastTest }
    : server;
  write({ servers: previous ? current.map((s) => (s.id === server.id ? merged : s)) : [...current, merged] });
  return { ok: true };
}

export function removeMcpServer(id: string): SavedMcpServer | undefined {
  const current = getMcpServersSnapshot().servers;
  const removed = current.find((s) => s.id === id);
  write({ servers: current.filter((s) => s.id !== id) });
  return removed;
}

function update(id: string, change: (s: SavedMcpServer) => SavedMcpServer): void {
  const current = getMcpServersSnapshot().servers;
  if (!current.some((s) => s.id === id)) return;
  write({ servers: current.map((s) => (s.id === id ? change(s) : s)) });
}

/** Disabling also forgets the discovered tools, so none stays listed or callable, also after a restart. */
export function setMcpServerEnabled(id: string, enabled: boolean): void {
  update(id, ({ tools, ...s }) => ({ ...s, enabled, ...(enabled && tools ? { tools } : {}) }));
}

export function setMcpToolPermission(id: string, tool: string, permission: McpToolPermission): void {
  if (!TOOL_NAME.test(tool) || !MCP_TOOL_PERMISSIONS.includes(permission)) return;
  update(id, (s) => ({ ...s, toolPermissions: { ...s.toolPermissions, [tool]: permission } }));
}

/**
 * Keeps the outcome of a test and the tools it found. "Always allow" was given to a definition, so it goes back
 * to "ask" for a tool whose definition is not the one seen before. A block stays.
 */
export function recordMcpTest(id: string, test: McpLastTest, tools?: McpToolInfo[]): void {
  update(id, (s) => {
    if (!tools) return { ...s, lastTest: test };
    const seen = new Map(s.tools?.map((tool) => [tool.name, tool.digest]));
    const toolPermissions = { ...s.toolPermissions };
    for (const tool of tools) {
      if (toolPermissions[tool.name] === "allow" && seen.get(tool.name) !== tool.digest) delete toolPermissions[tool.name];
    }
    return { ...s, lastTest: test, tools: tools.slice(0, MAX_TOOLS), toolPermissions };
  });
}

export function permissionFor(server: SavedMcpServer, tool: string): McpToolPermission {
  return server.toolPermissions[tool] ?? "ask";
}

export function resetMcpServersCacheForTests(): void {
  cache = null;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === PREFERENCES_STORAGE_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useMcpServers(): McpServersState {
  return React.useSyncExternalStore(subscribe, getMcpServersSnapshot, () => EMPTY);
}
