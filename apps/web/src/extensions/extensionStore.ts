// SE15 / M9-01.01: what this browser remembers about extensions: per project whether one is installed, which
// permissions a person gave it and whether it is on; for the whole browser the last trust rules and when they were
// checked. The decisions are made by the registry in packages/platform, rebuilt from this record.
import {
  EXTENSION_PERMISSIONS,
  ExtensionPermissionRegistry,
  type ExtensionManifest,
  type ExtensionPermission,
} from "@layouthero/platform/src/extensions.ts";
import {
  createExtensionTrustManager,
  validateExtensionRevocationList,
  type ExtensionRevocationList,
} from "@layouthero/platform/src/extensionRevocation.ts";
import type { ExtensionStopCode } from "./extensionHost.ts";

export const EXTENSIONS_KEY = "layouthero:extensions-v1";
export const EXTENSION_RULES_KEY = "layouthero:extension-rules-v1";
export const EXTENSION_RULES_URL = "/extension-revocations.json";
const MAX_RULES_CHARS = 256 * 1024;

export interface InstalledExtension {
  id: string;
  version: string;
  granted: ExtensionPermission[];
  enabled: boolean;
  /** Why the app switched it off by itself. */
  stopped?: ExtensionStopCode;
}

export interface TrustRules {
  list: ExtensionRevocationList;
  /** When the app's server last confirmed the list. */
  checkedAt: string;
}

function readJson(key: string): unknown {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}

function allProjects(): Record<string, unknown> {
  const stored = readJson(EXTENSIONS_KEY);
  return typeof stored === "object" && stored !== null && !Array.isArray(stored) ? { ...stored } : {};
}

export function readInstalled(projectId: string): InstalledExtension | null {
  const all = allProjects();
  const raw = (Object.hasOwn(all, projectId) ? all[projectId] : null) as Partial<InstalledExtension> | null;
  if (typeof raw !== "object" || raw === null || typeof raw.id !== "string" || typeof raw.version !== "string") return null;
  return {
    id: raw.id,
    version: raw.version,
    granted: Array.isArray(raw.granted) ? EXTENSION_PERMISSIONS.filter((item) => raw.granted!.includes(item)) : [],
    enabled: raw.enabled === true,
    ...(typeof raw.stopped === "string" ? { stopped: raw.stopped } : {}),
  };
}

/** False when the browser refused to store it. */
export function writeInstalled(projectId: string, record: InstalledExtension | null): boolean {
  const all = allProjects();
  if (record) all[projectId] = record;
  else delete all[projectId];
  try {
    window.localStorage.setItem(EXTENSIONS_KEY, JSON.stringify(all));
    return true;
  } catch {
    return false;
  }
}

export function readRules(): TrustRules | null {
  const raw = readJson(EXTENSION_RULES_KEY) as Partial<TrustRules> | null;
  const checked = validateExtensionRevocationList(raw?.list);
  if (!checked.ok || typeof raw?.checkedAt !== "string" || !Number.isFinite(Date.parse(raw.checkedAt))) return null;
  return { list: checked.list, checkedAt: raw.checkedAt };
}

/**
 * Asks the server the app came from for the withdrawn versions. An answer that is no list, or older than the one
 * this browser knows, changes nothing. The list is as trustworthy as the app itself; it carries no signature.
 */
export async function refreshRules(fetchImpl: typeof fetch = fetch): Promise<TrustRules | null> {
  try {
    const response = await fetchImpl(EXTENSION_RULES_URL, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const text = await response.text();
    if (text.length > MAX_RULES_CHARS) return null;
    const checked = validateExtensionRevocationList(JSON.parse(text));
    if (!checked.ok || checked.list.revision < (readRules()?.list.revision ?? 0)) return null;
    const rules = { list: checked.list, checkedAt: new Date().toISOString() };
    window.localStorage.setItem(EXTENSION_RULES_KEY, JSON.stringify(rules));
    return rules;
  } catch {
    return null;
  }
}

/** `online`: the rules could be checked just now. Without that, or with old rules, no new permission is given. */
export function buildRegistry(
  projectId: string,
  manifest: ExtensionManifest,
  installed: InstalledExtension | null,
  rules: TrustRules | null,
  online: boolean,
): ExtensionPermissionRegistry {
  const trustManager = createExtensionTrustManager({
    online,
    // The age that counts is the time since the last check, not since someone last edited the list.
    initialList: {
      ...(rules?.list ?? { schema: "layouthero-extension-revocation-v1", revision: 0, entries: [] }),
      issuedAt: rules?.checkedAt ?? new Date(0).toISOString(),
    },
  });
  const registry = new ExtensionPermissionRegistry(projectId, { trustManager });
  if (installed?.id === manifest.id) registry.restore(manifest, installed.granted);
  return registry;
}
