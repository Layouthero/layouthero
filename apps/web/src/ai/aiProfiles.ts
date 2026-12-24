// D56: saved local model profiles. A profile is a name, a loopback endpoint and a model id.
// It lives in the per-device preferences object (`aiProfiles` field), never in the document.
// A profile never holds a key or token. An optional `keyRef` is only the id of a record in the
// passphrase-encrypted vault (D16); the key itself is read from the unlocked vault per request.
import * as React from "react";
import {
  validateLocalEndpoint,
  type AiProfileApi,
  type LocalModelCapabilities,
  type LocalModelProfile,
} from "@layouthero/provider";
import { AI_CONNECTION_REASONS, type AiConnectionReason } from "./aiConnection.ts";
import { forgetAiModelSettings } from "./aiModelSettings.ts";
import { KEY_REF_PATTERN } from "../secrets/profileKey.ts";
import { PREFERENCES_STORAGE_KEY, readRawObject, safeStorageGet, safeStorageSet } from "../preferences.ts";

export interface SavedAiProfile {
  id: string;
  name: string;
  /** Loopback base URL: 127.0.0.1, localhost or [::1]. */
  endpoint: string;
  model: string;
  /**
   * Server API. Only stored for "openai-chat"; absent means "layouthero" (profiles saved before B3 keep working).
   * A preferences-shape addition with a backward-compatible default, not a document-format change.
   */
  api?: AiProfileApi;
  /** Id of the API key record in the secret vault (not a secret). Absent: the profile needs no key. */
  keyRef?: string;
}

export function profileApi(profile: Pick<SavedAiProfile, "api">): AiProfileApi {
  return profile.api === "openai-chat" ? "openai-chat" : "layouthero";
}

/** Endpoint presets for the OpenAI-compatible API (stock local servers). "custom" keeps the typed endpoint. */
export const OPENAI_ENDPOINT_PRESETS = [
  { id: "ollama", label: "Ollama (http://127.0.0.1:11434)", endpoint: "http://127.0.0.1:11434" },
  { id: "llamacpp", label: "llama.cpp (http://127.0.0.1:8080)", endpoint: "http://127.0.0.1:8080" },
  { id: "lmstudio", label: "LM Studio (http://127.0.0.1:1234)", endpoint: "http://127.0.0.1:1234" },
] as const;

/** The last connection test of a profile. It says that a server answered, nothing about the model. */
export interface AiProfileTest {
  at: string;
  ok: boolean;
  /** Why it failed; never text from the server. */
  reason?: AiConnectionReason;
  /** HTTP status, when the server answered with an error. */
  status?: number;
  /** What the server said its model can do; only with an answer, and only from a server that says it. */
  abilities?: AiModelAbilities;
}

type ModelTool = LocalModelCapabilities["tools"][number];

/** The part of a capability answer that is shown, kept so it is there after a reload too. */
export interface AiModelAbilities {
  /** "declared": the server did not say, so this is what the profile states. */
  from: "probe" | "declared";
  /** The name the server gave, when it is not the one of the profile. */
  model?: string;
  text: boolean;
  images: boolean;
  context?: number;
  tools: ModelTool[];
  streaming: boolean;
  cancel: boolean;
}

/** Saved (`profiles`), chosen (`activeId`) and connected (`tests`) are three separate facts. */
export interface AiProfilesState {
  profiles: SavedAiProfile[];
  /** The chosen profile. Null: none is chosen, also when some are saved. */
  activeId: string | null;
  tests?: Record<string, AiProfileTest>;
}

export type AiProfileConnection = "untested" | "connected" | "failed";
export function profileConnection(state: AiProfilesState, id: string): AiProfileConnection {
  const test = state.tests?.[id];
  return !test ? "untested" : test.ok ? "connected" : "failed";
}

const EMPTY: AiProfilesState = { profiles: [], activeId: null };
const MAX_PROFILES = 20;
const FIELD = "aiProfiles";
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export type AiProfileDraftError =
  | { code: "ENDPOINT_INVALID" | "ENDPOINT_NOT_LOOPBACK" | "ENDPOINT_NOT_ALLOWED" | "MODEL_REQUIRED"; message: string }
  | { code: "TOO_MANY"; message: string };

export type AiProfileDraftResult =
  | { ok: true; profile: SavedAiProfile }
  | { ok: false; error: AiProfileDraftError };

function slug(name: string): string {
  return (
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "local-profile"
  );
}

/** `host:port` as the existing validateLocalEndpoint computes it. */
export function endpointAddress(endpoint: string): string | null {
  try {
    const url = new URL(endpoint);
    const port = url.port || (url.protocol === "https:" ? "443" : "80");
    return `${url.hostname.toLowerCase()}:${port}`;
  } catch {
    return null;
  }
}

/** Build the provider package profile. The allowlist is the profile's own address, never wider. */
export function toLocalModelProfile(profile: SavedAiProfile, timeoutMs?: number): LocalModelProfile {
  const address = endpointAddress(profile.endpoint);
  return {
    id: profile.id,
    name: profile.name,
    endpoint: profile.endpoint,
    model: profile.model,
    allowed_addresses: address ? [address] : [],
    ...(timeoutMs ? { timeout_ms: timeoutMs } : {}),
  };
}

/** Validate a draft with the existing SSRF policy (loopback + explicit address allowlist). */
export function validateAiProfileDraft(
  draft: { name: string; endpoint: string; model: string; allowlist?: string[]; api?: AiProfileApi; keyRef?: string },
): AiProfileDraftResult {
  const endpoint = draft.endpoint.trim();
  const model = draft.model.trim();
  const name = draft.name.trim() || "Local model";
  const keyRef = draft.api === "openai-chat" && draft.keyRef && KEY_REF_PATTERN.test(draft.keyRef) ? draft.keyRef : undefined;
  const candidate: SavedAiProfile = {
    id: slug(name),
    name,
    endpoint,
    model,
    ...(draft.api === "openai-chat" ? { api: "openai-chat" as const } : {}),
    ...(keyRef ? { keyRef } : {}),
  };
  let url: URL | null = null;
  try {
    url = new URL(endpoint);
  } catch {
    url = null;
  }
  if (!url || (url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password) {
    return { ok: false, error: { code: "ENDPOINT_INVALID", message: "The endpoint address is invalid (http/https, without sign-in data)." } };
  }
  if (!LOOPBACK.has(url.hostname.toLowerCase())) {
    return { ok: false, error: { code: "ENDPOINT_NOT_LOOPBACK", message: `LOCAL_ENDPOINT_NOT_LOOPBACK: Local endpoint host "${url.hostname}" is not a loopback address.` } };
  }
  const base = toLocalModelProfile(candidate);
  const address = base.allowed_addresses[0]!;
  const allowed = draft.allowlist && draft.allowlist.length > 0 ? draft.allowlist : [address];
  const verdict = validateLocalEndpoint({ ...base, allowed_addresses: allowed });
  if (!verdict.ok) {
    return {
      ok: false,
      error: { code: "ENDPOINT_NOT_ALLOWED", message: `${verdict.code ?? "LOCAL_ENDPOINT_NOT_ALLOWED"}: ${verdict.message ?? ""}` },
    };
  }
  if (!model) return { ok: false, error: { code: "MODEL_REQUIRED", message: "Enter the name of the local model." } };
  return { ok: true, profile: candidate };
}

const TOOL_NAMES: readonly ModelTool[] = ["read", "propose", "apply", "render", "cancel", "capabilities"];

/** What `detectLocalModelCapabilities` found, as it is stored. */
export function modelAbilities(found: LocalModelCapabilities, asked: string): AiModelAbilities {
  return {
    from: found.detected_from,
    ...(found.model && found.model !== asked ? { model: found.model.slice(0, 200) } : {}),
    text: found.supports_text,
    images: found.supports_images,
    ...(found.max_context_tokens ? { context: found.max_context_tokens } : {}),
    tools: found.tools,
    streaming: found.streaming,
    cancel: found.cancel,
  };
}

function sanitizeAbilities(raw: unknown): AiModelAbilities | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { from, model, text, images, context, tools, streaming, cancel } = raw as Record<string, unknown>;
  if ((from !== "probe" && from !== "declared") || !Array.isArray(tools) || [text, images, streaming, cancel].some((value) => typeof value !== "boolean")) return null;
  return {
    from,
    ...(typeof model === "string" && model ? { model: model.slice(0, 200) } : {}),
    text: text as boolean,
    images: images as boolean,
    ...(Number.isSafeInteger(context) && (context as number) > 0 ? { context: context as number } : {}),
    tools: TOOL_NAMES.filter((name) => tools.includes(name)),
    streaming: streaming as boolean,
    cancel: cancel as boolean,
  };
}

function sanitizeTests(raw: unknown, ids: ReadonlySet<string>): Record<string, AiProfileTest> {
  const tests: Record<string, AiProfileTest> = {};
  if (typeof raw !== "object" || raw === null) return tests;
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const test = (value ?? {}) as Record<string, unknown>;
    if (!ids.has(id) || typeof test.ok !== "boolean" || typeof test.at !== "string" || Number.isNaN(Date.parse(test.at))) continue;
    const reason = AI_CONNECTION_REASONS.find((entry) => entry === test.reason);
    const abilities = test.ok ? sanitizeAbilities(test.abilities) : null;
    tests[id] = {
      at: test.at,
      ok: test.ok,
      ...(!test.ok ? { reason: reason ?? "other" } : {}),
      ...(!test.ok && Number.isInteger(test.status) ? { status: test.status as number } : {}),
      ...(abilities ? { abilities } : {}),
    };
  }
  return tests;
}

function sanitize(raw: unknown): AiProfilesState {
  if (typeof raw !== "object" || raw === null) return EMPTY;
  const record = raw as Record<string, unknown>;
  const list = Array.isArray(record.profiles) ? record.profiles : [];
  const profiles: SavedAiProfile[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    if (typeof e.id !== "string" || typeof e.name !== "string" || typeof e.endpoint !== "string" || typeof e.model !== "string") continue;
    // Stored data is untrusted: re-validate, drop anything not loopback.
    const checked = validateAiProfileDraft({ name: e.name, endpoint: e.endpoint, model: e.model, api: e.api === "openai-chat" ? "openai-chat" : "layouthero", keyRef: typeof e.keyRef === "string" ? e.keyRef : undefined });
    if (!checked.ok || seen.has(e.id)) continue;
    seen.add(e.id);
    profiles.push({ id: e.id, name: checked.profile.name, endpoint: checked.profile.endpoint, model: checked.profile.model, ...(checked.profile.api ? { api: checked.profile.api } : {}), ...(checked.profile.keyRef ? { keyRef: checked.profile.keyRef } : {}) });
    if (profiles.length >= MAX_PROFILES) break;
  }
  const activeId = typeof record.activeId === "string" && seen.has(record.activeId) ? record.activeId : null;
  const tests = sanitizeTests(record.tests, seen);
  return {
    profiles,
    // A stored null is "none chosen". Anything else that names no profile falls back to the first one.
    activeId: record.activeId === null ? null : (activeId ?? profiles[0]?.id ?? null),
    ...(Object.keys(tests).length > 0 ? { tests } : {}),
  };
}

let cache: { raw: string | null; state: AiProfilesState } | null = null;
const listeners = new Set<() => void>();

export function getAiProfilesSnapshot(): AiProfilesState {
  const raw = safeStorageGet(PREFERENCES_STORAGE_KEY);
  if (cache && cache.raw === raw) return cache.state;
  const stored = readRawObject(PREFERENCES_STORAGE_KEY);
  cache = { raw, state: sanitize(stored?.[FIELD]) };
  return cache.state;
}

function write(next: AiProfilesState): AiProfilesState {
  const existing = readRawObject(PREFERENCES_STORAGE_KEY) ?? {};
  const merged: Record<string, unknown> = { ...existing };
  if (next.profiles.length === 0) delete merged[FIELD];
  else merged[FIELD] = { profiles: next.profiles, activeId: next.activeId, ...(next.tests && Object.keys(next.tests).length > 0 ? { tests: next.tests } : {}) };
  safeStorageSet(PREFERENCES_STORAGE_KEY, JSON.stringify(merged));
  cache = null;
  for (const listener of [...listeners]) listener();
  return getAiProfilesSnapshot();
}

const without = (tests: AiProfilesState["tests"], id: string) => Object.fromEntries(Object.entries(tests ?? {}).filter(([key]) => key !== id));

/** Save (or replace by id) a validated profile. It becomes the chosen one unless `choose` is false. */
export function saveAiProfile(profile: SavedAiProfile, { choose = true }: { choose?: boolean } = {}): AiProfileDraftResult {
  const current = getAiProfilesSnapshot();
  const previous = current.profiles.find((entry) => entry.id === profile.id);
  const others = current.profiles.filter((entry) => entry.id !== profile.id);
  if (others.length >= MAX_PROFILES) {
    return { ok: false, error: { code: "TOO_MANY", message: `Maksymalnie ${MAX_PROFILES} profili.` } };
  }
  // A test belongs to what was tested: another address, model, API or key has not been tested yet.
  const same = previous && (["endpoint", "model", "api", "keyRef"] as const).every((key) => previous[key] === profile[key]);
  write({
    profiles: [...others, profile],
    activeId: choose ? profile.id : current.activeId,
    tests: same ? current.tests : without(current.tests, profile.id),
  });
  return { ok: true, profile };
}

/** Keeps the outcome of a connection test. `choose`: a good result also makes the profile the chosen one. */
export function recordAiProfileTest(id: string, test: AiProfileTest, { choose = false }: { choose?: boolean } = {}): void {
  const current = getAiProfilesSnapshot();
  if (!current.profiles.some((entry) => entry.id === id)) return;
  write({ ...current, tests: { ...current.tests, [id]: test }, activeId: test.ok && (choose || current.activeId === null) ? id : current.activeId });
}

export function removeAiProfile(id: string): AiProfilesState {
  forgetAiModelSettings(id);
  const current = getAiProfilesSnapshot();
  const profiles = current.profiles.filter((entry) => entry.id !== id);
  // The next one takes over only if it is not known to be out of order.
  const next = profiles.find((entry) => current.tests?.[entry.id]?.ok !== false)?.id ?? null;
  return write({ profiles, activeId: current.activeId === id ? next : current.activeId, tests: without(current.tests, id) });
}

export function setActiveAiProfile(id: string): AiProfilesState {
  const current = getAiProfilesSnapshot();
  if (!current.profiles.some((entry) => entry.id === id)) return current;
  return write({ ...current, activeId: id });
}

export function activeAiProfile(state: AiProfilesState = getAiProfilesSnapshot()): SavedAiProfile | null {
  return state.profiles.find((entry) => entry.id === state.activeId) ?? null;
}

export function subscribeAiProfiles(listener: () => void): () => void {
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

export function useAiProfiles(): AiProfilesState {
  return React.useSyncExternalStore(subscribeAiProfiles, getAiProfilesSnapshot, () => EMPTY);
}
