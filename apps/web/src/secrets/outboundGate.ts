// SE11 + SE06: the one place every outbound request of the web app passes BEFORE the network.
//   - which service (saved AI profile / saved MCP server) may talk to which host   (service gateway)
//   - which service may read which vault secret                                    (service gateway)
//   - which kind of data may go to which kind of destination                        (data-flow gate)
// Callers: AI pipeline (Review, Explore, Design dock), the profile probe in Settings, the MCP runtime.
// Decisions are audited as ids and origins only; no secret value, path or query is ever recorded.
import {
  createDataFlowGate,
  createServiceAccessGateway,
  isPrivateNetworkHost,
  type DataClass,
  type DataFlowGate,
  type SendBlockCode,
  type ServiceAccessGateway,
  type ServiceAuditEntry,
} from "@layouthero/secrets";
import { getAiProfilesSnapshot } from "../ai/aiProfiles.ts";
import { getMcpServersSnapshot } from "../mcp/mcpServers.ts";
import { resolveProfileApiKey, type ProfileKeyResult } from "./profileKey.ts";

export interface OutboundService {
  kind: "ai" | "mcp";
  /** Id of the saved profile / server. */
  id: string;
  endpoint: string;
  /** Vault record id of this service's key/token (not a secret). */
  keyRef?: string;
}

export type OutboundBlockCode = SendBlockCode | "service_scope" | "secret_scope";

export type OutboundDecision =
  | { ok: true; destination: string }
  | {
      ok: false;
      code: OutboundBlockCode;
      /** English, technical, free of secrets. Shown behind a technical-details disclosure. */
      reason: string;
      blockedClasses: DataClass[];
    };

const POLICY_OF: Record<OutboundService["kind"], string> = { ai: "ai-provider", mcp: "mcp-server" };

export function outboundClientId(service: Pick<OutboundService, "kind" | "id">): string {
  return `${service.kind}:${service.id}`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

let gateway: ServiceAccessGateway = createServiceAccessGateway([]);
let flows: DataFlowGate = freshFlows();
let signatures = new Map<string, string>();

function freshFlows(): DataFlowGate {
  const gate = createDataFlowGate();
  // "provider-request" is off by default in the register. The user turns it on by saving a profile/server
  // and by pressing the action that sends (Send, Test, Call); there is no background sending. Everything
  // else (telemetry, diagnostics, partner pilot, exports) stays off and has no policy, so it cannot send.
  gate.setEnabled("provider-request", true);
  return gate;
}

/** Tests only: fresh gateways, clean audit. */
export function resetOutboundGateForTests(): void {
  gateway = createServiceAccessGateway([]);
  flows = freshFlows();
  signatures = new Map();
}

/** The one host a font file of Google Fonts is downloaded from. */
export const FONT_DOWNLOAD_HOST = "raw.githubusercontent.com";

/** Google Fonts: one file the person picked, from one host, and only after they allowed downloads. */
export function authorizeFontDownload(url: string, allowed: boolean): { ok: boolean; reason: string } {
  flows.setEnabled("google-fonts", allowed);
  if (!url.startsWith(`https://${FONT_DOWNLOAD_HOST}/google/fonts/`)) return { ok: false, reason: "not a file of Google Fonts" };
  const send = flows.authorizeSend({ policyId: "google-fonts", url, dataClasses: ["none"] });
  return { ok: send.allowed, reason: send.reason };
}

/** Kill switch for the sending flow (also used by tests). Off: every request is blocked before the network. */
export function setProviderRequestFlowEnabled(enabled: boolean): void {
  flows.setEnabled("provider-request", enabled);
  if (!enabled) for (const listener of [...revokeListeners]) listener();
}

const revokeListeners = new Set<() => void>();

/** Told when sending is turned off, so a request that is already running can stop. */
export function onOutboundRevoked(listener: () => void): () => void {
  revokeListeners.add(listener);
  return () => void revokeListeners.delete(listener);
}

export function getOutboundAudit(): ServiceAuditEntry[] {
  return gateway.auditLog();
}

export function getOutboundPolicies() {
  return flows.policies();
}

function savedServices(): OutboundService[] {
  const ai = getAiProfilesSnapshot().profiles.map<OutboundService>((p) => ({
    kind: "ai",
    id: p.id,
    endpoint: p.endpoint,
    ...(p.keyRef ? { keyRef: p.keyRef } : {}),
  }));
  const mcp = getMcpServersSnapshot().servers.flatMap<OutboundService>((s) =>
    s.transport === "http" && s.url ? [{ kind: "mcp", id: s.id, endpoint: s.url, ...(s.tokenRef ? { keyRef: s.tokenRef } : {}) }] : [],
  );
  return [...ai, ...mcp];
}

/** Profile of a service from its saved settings, with a live session. Re-created only when the settings changed. */
function ensureSession(service: OutboundService): string | null {
  const host = hostOf(service.endpoint);
  if (!host) return null;
  const clientId = outboundClientId(service);
  const url = new URL(service.endpoint);
  // A secret id that another saved service also references is in nobody's scope (it cannot be borrowed).
  const shared = service.keyRef
    ? savedServices().some((other) => outboundClientId(other) !== clientId && other.keyRef === service.keyRef)
    : false;
  const profile = {
    clientId,
    allowedHosts: [host],
    requireTls: url.protocol === "https:",
    allowPrivateNetwork: isPrivateNetworkHost(host),
    secretRefs: service.keyRef && !shared ? [service.keyRef] : [],
  };
  const signature = JSON.stringify(profile);
  if (signatures.get(clientId) !== signature) {
    gateway.upsertProfile(profile);
    signatures.set(clientId, signature);
  }
  if (!gateway.isActive(clientId)) gateway.startSession(clientId);
  return clientId;
}

/**
 * Block-or-allow decision for one outbound request, made before any fetch.
 * `url` defaults to the service endpoint; pass the exact URL when it differs.
 */
export function authorizeOutbound(
  service: OutboundService,
  dataClasses: readonly DataClass[],
  url: string = service.endpoint,
): OutboundDecision {
  const clientId = ensureSession(service);
  if (!clientId) return { ok: false, code: "service_scope", reason: "service endpoint is not a valid URL", blockedClasses: [] };
  const scope = gateway.authorize(clientId, url);
  if (!scope.allowed) {
    return { ok: false, code: "service_scope", reason: scope.reason ?? "outside the service profile", blockedClasses: [] };
  }
  const send = flows.authorizeSend({ policyId: POLICY_OF[service.kind], url, dataClasses });
  if (!send.allowed) {
    return { ok: false, code: send.code!, reason: send.reason, blockedClasses: send.blockedClasses };
  }
  return { ok: true, destination: send.destination };
}

export type ServiceKeyResult = ProfileKeyResult | { ok: false; kind: "secret_denied"; reason: string };

/**
 * The only way the app reads a vault secret for a service. The secret id must be in the service's own
 * scope, and no other saved service may reference the same id (a key cannot be borrowed by another
 * service through edited settings). The audit records the id, never the value.
 */
export async function resolveServiceSecret(service: OutboundService): Promise<ServiceKeyResult> {
  if (!service.keyRef) return { ok: true, key: undefined };
  const clientId = ensureSession(service);
  if (!clientId) return { ok: false, kind: "secret_denied", reason: "service endpoint is not a valid URL" };
  const decision = gateway.authorizeSecret(clientId, service.keyRef);
  if (!decision.allowed) return { ok: false, kind: "secret_denied", reason: decision.reason };
  return resolveProfileApiKey(service.keyRef);
}

/** What the gate would decide for a request, without recording an audit entry (for the consent summary in the UI). */
export function previewOutbound(service: OutboundService, dataClasses: readonly DataClass[]) {
  return flows.authorizeSend({ policyId: POLICY_OF[service.kind], url: service.endpoint, dataClasses });
}
