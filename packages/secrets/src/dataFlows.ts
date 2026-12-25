// Privacy data-flow register and sharing gate — SE06 (M5-03).
// Maps local data, optional provider requests, logs, copies, purposes and
// retention. Every category must name a recipient, a verifiable basis and a
// deletion path. Unknown or disabled flows are blocked BEFORE any sharing.
// authorizeSend adds the destination/data-class check the product calls before every outbound request.
// Policy text (privacy policy) lives in docs/security/privacy-data-flows.md
// and remains DRAFT pending maintainer/legal approval.

import { isPrivateNetworkHost } from "./endpoint";

export type DataFlowCategory =
  | "local-project"
  | "local-secrets"
  | "provider-request"
  | "diagnostics"
  | "logs"
  | "backups"
  | "telemetry"
  | "partner-pilot"
  | "agent-access"
  | "bundled-extension"
  | "ai-memory"
  | "ai-recipes"
  | "site-comparison"
  | "google-fonts"
  // A package that adds flows of its own names them itself; the gate checks them the same way.
  | (string & {});

export interface DataFlowRecord {
  id: string;
  category: DataFlowCategory;
  description: string;
  /** Who receives the data ("none — local only" for local flows). */
  recipient: string;
  purpose: string;
  /** Basis for processing and how a reviewer can verify it. */
  legalBasisVerification: string;
  retention: string;
  /** How deletion is realized (concrete mechanism). */
  deletion: string;
  enabledByDefault: boolean;
  optional: boolean;
}

const REQUIRED_TEXT_FIELDS = [
  "recipient",
  "purpose",
  "legalBasisVerification",
  "retention",
  "deletion",
] as const;

export function validateFlowRecord(record: DataFlowRecord): { ok: boolean; missing: string[] } {
  const missing: string[] = [];
  if (!record.id) missing.push("id");
  if (!record.category) missing.push("category");
  for (const field of REQUIRED_TEXT_FIELDS) {
    const value = record[field];
    if (typeof value !== "string" || value.trim().length === 0) missing.push(field);
  }
  return { ok: missing.length === 0, missing };
}

/** The actual data flows of the local-first editor at this revision. */
export function defaultDataFlowRegister(): DataFlowRecord[] {
  return [
    {
      id: "local-project",
      category: "local-project",
      description: "Project documents, assets and history in browser IndexedDB (v2) / local files.",
      recipient: "none — local only",
      purpose: "Editing and persisting the user's own designs.",
      legalBasisVerification:
        "Local processing of user's own content; verify by inspecting IndexedDB stores and storage/indexedDbRepository.ts (no network sync in local mode).",
      retention: "Until the user deletes the project or clears browser storage.",
      deletion: "Project delete in the project switcher; storage layer removes document, assets and history keys.",
      enabledByDefault: true,
      optional: false,
    },
    {
      id: "local-secrets",
      category: "local-secrets",
      description: "User-provided provider credentials, AES-GCM-256 encrypted in local storage.",
      recipient: "none — local only",
      purpose: "Authenticate optional provider requests the user configures.",
      legalBasisVerification:
        "User consent by entering the credential; verify via packages/secrets store (encryptedValue only, no plaintext at rest).",
      retention: "Until revoked, expired or deleted by the user.",
      deletion: "SecretStore.delete(id) / deleteByScope('project'|'endpoint', …); revocation makes value unrecoverable.",
      enabledByDefault: true,
      optional: true,
    },
    {
      id: "provider-request",
      category: "provider-request",
      description: "Optional requests to a user-configured AI provider endpoint (context excerpts) or MCP server (tool arguments).",
      recipient: "User-configured provider endpoint or MCP server only (allowlisted per profile, enforced by authorizeSend and the service gateway).",
      purpose: "AI assistance explicitly requested by the user.",
      legalBasisVerification:
        "Explicit user opt-in per session/profile; verify via endpoint checker + secret scope + consent gate (SE11). No default provider.",
      retention: "Governed by the chosen provider's policy (external); local copies kept only in session history.",
      deletion: "Revoke/delete the endpoint secret; clear session history; provider-side deletion per provider policy.",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "diagnostics",
      category: "diagnostics",
      description: "Crash reports a person agreed to keep: redacted error name, message and code locations, app version, time and failed view, in browser localStorage (at most 5). The person can also save one, or a support form, as a file.",
      recipient: "none — local only; there is no intake address and nothing is sent.",
      purpose: "Let the person describe a crash or a problem with a file they control.",
      legalBasisVerification:
        "Consent per report after reading its exact content; verify via apps/web/src/support and its tests (no network call).",
      retention: "Until the person withdraws consent or clears browser storage; saved files are the person's own.",
      deletion: "Withdraw consent (error screen or support form) removes the stored reports; cancelling a preview stores nothing.",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "logs",
      category: "logs",
      description: "Local session/operation logs; self-host nginx access_log off by default. Rejected results of external MCP servers: time, tool name and error code only, at most 100 entries, in browser storage.",
      recipient: "none — local only",
      purpose: "Debugging and undo/audit history on the user's machine.",
      legalBasisVerification:
        "Local-only processing; verify QUALITY.md self-host config (access_log off) and absence of telemetry calls.",
      retention: "Session lifetime; operation journal bounded per RS02/RS05 compaction.",
      deletion: "Clearing browser storage / deleting the local log files removes them.",
      enabledByDefault: true,
      optional: false,
    },
    {
      id: "backups",
      category: "backups",
      description: "Local backup copies created before migrations and restore drills.",
      recipient: "none — local only",
      purpose: "Recovery from failed migrations or corrupted imports.",
      legalBasisVerification:
        "Local recovery copies of the user's own data; verify migrateWithBackup and restore-drill evidence (C5-02).",
      retention: "Until superseded or removed by the user.",
      deletion: "Backup files are ordinary local files; deleting them removes the copy.",
      enabledByDefault: true,
      optional: false,
    },
    {
      id: "telemetry",
      category: "telemetry",
      description: "No analytics or usage telemetry is collected or sent at this revision.",
      recipient: "none — flow absent",
      purpose: "Not applicable (no telemetry).",
      legalBasisVerification:
        "Verify by absence of telemetry endpoints in the codebase and default-off network policy; any future flow must be registered before shipping.",
      retention: "Not applicable.",
      deletion: "Not applicable (nothing collected).",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "agent-access",
      category: "agent-access",
      description:
        "Optional access of a program on this computer to one document file through `layouthero mcp serve --http`: names, structure, findings and proposed changes. The access token is shown once in the terminal; only its hash is kept in memory.",
      recipient: "The program the user gives the token to, over 127.0.0.1. What that program sends on is outside LayoutHero.",
      purpose: "Let an agent read the document and propose changes that a person approves.",
      legalBasisVerification:
        "Off unless the user starts the server with --http in a terminal; verify via packages/cli/src/httpTransport.ts (loopback bind, Host and Origin checks, bearer token) and mcp-http.test.ts.",
      retention: "Access ends after 60 minutes by default (at most 8 hours), on revocation or when the server stops. Requests for approval are removed when the server stops.",
      deletion: "`layouthero mcp remote revoke --file <document>` ends the access; stopping the server removes its files from ~/.layouthero/mcp-approvals.",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "bundled-extension",
      category: "bundled-extension",
      description:
        "Optional use of the sample extension that ships with the app: project title, and names, kinds, positions and sizes of layers that are neither private nor hidden. Separately, the app asks its own server for the list of withdrawn versions; that request carries no project data and no cookies.",
      recipient: "none — local only. The extension's code runs in a closed frame on this device without network access.",
      purpose: "Let the extension propose a change that a person approves; stop a withdrawn version.",
      legalBasisVerification:
        "Off until the user installs it in a project and ticks the permission; verify via apps/web/src/extensions/extensionHost.ts (sandbox, frame policy, permission check per call) and extensions.browser.test.ts.",
      retention: "The extension keeps nothing; it ends when the Review page is closed. The browser keeps the permissions and the last list until they are removed.",
      deletion: "Uninstall in Review removes the project's record (localStorage layouthero:extensions-v1); clearing browser storage removes the list.",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "ai-memory",
      category: "ai-memory",
      description:
        "Per project: recent AI runs (the person's own command, ids of public layers, stage, token counts, the prices the person entered, host of the provider, a digest of the request) and the model's answer until someone decides on it; decisions the person approved. Not kept: keys, the full request, private or hidden layers.",
      recipient: "none — local only. The approved decisions are sent with an AI request to the endpoint of the chosen profile, under provider-request.",
      purpose: "Resuming an interrupted run without paying twice, the cost of a task, and decisions the AI should respect (AI04, AI05, AI09, AI20).",
      legalBasisVerification: "Written only when the person runs AI or approves a decision; inspect apps/web/src/ai/aiMemory.ts (key layouthero:ai-memory-v1).",
      retention: "The last 50 runs of this browser; decisions until deleted. Never part of the project file, an export or a sync.",
      deletion: "Deleting a run or a decision, clearing the AI memory of the project, deleting the project, or clearing browser storage. What a provider already received cannot be deleted from here.",
      enabledByDefault: true,
      optional: true,
    },
    {
      id: "ai-recipes",
      category: "ai-recipes",
      description:
        "Recipes for comparing two models: name, the person's own command, ids of two saved profiles, number of attempts and limits. Not kept: keys, addresses, layers or any content of a document; a text that looks like a key is refused.",
      recipient: "none — local only. The command is sent when the person runs the recipe, under provider-request.",
      purpose: "Repeating the same command with two models (AI18, X.16).",
      legalBasisVerification: "Written only when the person saves a recipe; inspect apps/web/src/ai/aiRecipes.ts (key layouthero:ai-recipes-v1).",
      retention: "At most 30 recipes of this browser, for all projects, until deleted. Never part of the project file, an export or a sync.",
      deletion: "Deleting the recipe in Explore, or clearing browser storage. Clearing the AI memory of a project does not touch recipes.",
      enabledByDefault: true,
      optional: true,
    },
    {
      id: "site-comparison",
      category: "site-comparison",
      description: "Reading a web page the user names, to compare it with a design (CLI `layouthero code compare --url`).",
      recipient: "the website the user names with --url and allows with --allow; it learns the address asked for and the user's network address",
      purpose: "Reporting where an implementation differs from its design.",
      legalBasisVerification:
        "User-initiated with an explicit --allow <origin> on every run; verify fetchAllowed in packages/cli/src/siteBrowser.ts: GET only, no design data, cookies or credentials, redirects and page files only inside the allowed origins, page scripts off.",
      retention: "Pictures of the page and the report stay in the folder the user names with --out until the user deletes it.",
      deletion: "Delete that folder; nothing else is stored.",
      enabledByDefault: false,
      optional: true,
    },
    {
      id: "google-fonts",
      category: "google-fonts",
      description:
        "Downloading a font file the person picked from the list of Google Fonts (github.com/google/fonts at one fixed commit). A GET for that file; not sent: design data, cookies, credentials, the address of the page. The list of families is part of the app.",
      recipient: "raw.githubusercontent.com (GitHub); it learns which file is asked for and the user's network address",
      purpose: "Showing a sample of a chosen typeface and putting it into the project.",
      legalBasisVerification:
        "Off until the person allows downloads in the dialog of project fonts, and then only for a file they chose, when they ask to see it or to add it; verify downloadGoogleFont in apps/web/src/fonts/googleFonts.ts and authorizeFontDownload in apps/web/src/secrets/outboundGate.ts.",
      retention: "An added file stays in the project until removed; a file fetched only for a sample is held in memory until its family is left. The permission stays in this browser until turned off.",
      deletion: "Remove the font from the project; Turn off in the dialog, or clearing browser storage, removes the permission.",
      enabledByDefault: false,
      optional: true,
    },
  ];
}

/** What kind of data a request carries. Declared by the caller from what it really puts on the wire. */
export type DataClass =
  | "user-prompt"
  | "document-context"
  | "document-text"
  | "design-tokens"
  | "project-decisions"
  | "private-layers"
  | "tool-arguments"
  | "credentials"
  | "diagnostics"
  | "telemetry"
  | "export-file"
  | "account-data"
  | "project-content"
  | "none";

/** Where a request goes, from the URL alone (no DNS: an IP literal or a name is classified as written). */
export type DestinationClass = "loopback" | "private-network" | "public" | "invalid";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

export function classifyDestination(url: string): DestinationClass {
  let host: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "invalid";
    host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return "invalid";
  }
  if (LOOPBACK_HOSTS.has(host) || host.endsWith(".localhost") || /^127\.\d+\.\d+\.\d+$/.test(host)) return "loopback";
  if (isPrivateNetworkHost(host)) return "private-network";
  return "public";
}

/**
 * Which data classes may go to which destination classes under one policy. A flow may have several
 * policies (AI provider and MCP server share the flow "provider-request" but not the destinations).
 */
export interface DataFlowPolicy {
  id: string;
  flowId: string;
  dataClasses: DataClass[];
  destinations: DestinationClass[];
}

/** The policies of the shipped product. Flows without a policy (telemetry, diagnostics, ...) carry nothing. */
export function defaultDataFlowPolicies(): DataFlowPolicy[] {
  return [
    {
      id: "ai-provider",
      flowId: "provider-request",
      // Private layers and exports never go to a model; the key goes only to the endpoint it belongs to.
      dataClasses: ["user-prompt", "document-context", "document-text", "design-tokens", "project-decisions", "credentials", "none"],
      destinations: ["loopback"],
    },
    {
      id: "mcp-server",
      flowId: "provider-request",
      dataClasses: ["tool-arguments", "credentials", "none"],
      destinations: ["loopback", "public"],
    },
    {
      // The request asks for a page and carries nothing of the user's.
      id: "site-comparison",
      flowId: "site-comparison",
      dataClasses: ["none"],
      destinations: ["loopback", "public"],
    },
    {
      // A font file is asked for by its address alone. The web gate also holds the host to one.
      id: "google-fonts",
      flowId: "google-fonts",
      dataClasses: ["none"],
      destinations: ["public"],
    },
  ];
}

export type SendBlockCode =
  | "unknown_policy"
  | "flow_blocked"
  | "invalid_destination"
  | "destination_not_allowed"
  | "data_class_not_allowed";

export interface SendDecision {
  allowed: boolean;
  /** Present when blocked. */
  code?: SendBlockCode;
  reason: string;
  policyId: string;
  destination: DestinationClass;
  /** Classes the policy does not allow (blocked requests only). */
  blockedClasses: DataClass[];
}

export interface FlowShareDecision {
  allowed: boolean;
  reason: string;
}

export interface DataFlowGate {
  /**
   * Decide before the network: may a request carrying `dataClasses` go to `url` under `policyId`?
   * Checks, in order: policy known, flow registered and enabled, destination class, data classes.
   * The URL is classified only; the caller's host allowlist (service gateway) is a separate check.
   */
  authorizeSend(request: { policyId: string; url: string; dataClasses: readonly DataClass[] }): SendDecision;
  policies(): DataFlowPolicy[];
  registerPolicy(policy: DataFlowPolicy): { ok: boolean; reason?: string };
  /** Unknown flows are disabled before sharing; disabled flows never share. */
  canShare(flowId: string): boolean;
  share(flowId: string): FlowShareDecision;
  setEnabled(flowId: string, enabled: boolean): { ok: boolean; reason?: string };
  registerFlow(record: DataFlowRecord): { ok: boolean; missing?: string[] };
  flows(): DataFlowRecord[];
  /** Per-category review: recipient, verifiable basis, deletion path. */
  reviewReport(): Array<{
    category: DataFlowCategory;
    recipient: string;
    legalBasisVerification: string;
    deletion: string;
    enabled: boolean;
  }>;
}

export function createDataFlowGate(
  initial: DataFlowRecord[] = defaultDataFlowRegister(),
  initialPolicies: DataFlowPolicy[] = defaultDataFlowPolicies(),
): DataFlowGate {
  const policyMap = new Map<string, DataFlowPolicy>();
  for (const policy of initialPolicies) policyMap.set(policy.id, policy);
  const flows = new Map<string, DataFlowRecord>();
  const enabled = new Map<string, boolean>();
  for (const record of initial) {
    const validation = validateFlowRecord(record);
    if (!validation.ok) {
      throw new Error(`invalid data flow record ${record.id}: missing ${validation.missing.join(", ")}`);
    }
    flows.set(record.id, record);
    enabled.set(record.id, record.enabledByDefault);
  }
  return {
    authorizeSend({ policyId, url, dataClasses }) {
      const destination = classifyDestination(url);
      const block = (code: SendBlockCode, reason: string, blockedClasses: DataClass[] = []): SendDecision => ({
        allowed: false,
        code,
        reason,
        policyId,
        destination,
        blockedClasses,
      });
      const policy = policyMap.get(policyId);
      if (!policy) return block("unknown_policy", `no data-flow policy '${policyId}': unknown flows are blocked`);
      const flow = this.share(policy.flowId);
      if (!flow.allowed) return block("flow_blocked", flow.reason);
      if (destination === "invalid") return block("invalid_destination", "destination is not an http(s) URL");
      if (!policy.destinations.includes(destination)) {
        return block("destination_not_allowed", `policy '${policyId}' does not allow ${destination} destinations`);
      }
      const blockedClasses = dataClasses.filter((entry) => !policy.dataClasses.includes(entry));
      if (blockedClasses.length > 0) {
        return block("data_class_not_allowed", `policy '${policyId}' does not allow: ${blockedClasses.join(", ")}`, [...blockedClasses]);
      }
      return { allowed: true, reason: "allowed by policy", policyId, destination, blockedClasses: [] };
    },
    policies() {
      return Array.from(policyMap.values()).map((policy) => ({
        ...policy,
        dataClasses: [...policy.dataClasses],
        destinations: [...policy.destinations],
      }));
    },
    registerPolicy(policy) {
      if (!flows.has(policy.flowId)) return { ok: false, reason: `unknown data flow '${policy.flowId}'` };
      policyMap.set(policy.id, { ...policy });
      return { ok: true };
    },
    canShare(flowId) {
      return flows.has(flowId) && enabled.get(flowId) === true;
    },
    share(flowId) {
      if (!flows.has(flowId)) {
        return { allowed: false, reason: `unknown data flow '${flowId}' is disabled before sharing` };
      }
      if (enabled.get(flowId) !== true) {
        return { allowed: false, reason: `data flow '${flowId}' is disabled` };
      }
      return { allowed: true, reason: "registered and enabled" };
    },
    setEnabled(flowId, value) {
      if (!flows.has(flowId)) return { ok: false, reason: `unknown data flow '${flowId}'` };
      enabled.set(flowId, value);
      return { ok: true };
    },
    registerFlow(record) {
      const validation = validateFlowRecord(record);
      if (!validation.ok) return { ok: false, missing: validation.missing };
      flows.set(record.id, record);
      enabled.set(record.id, record.enabledByDefault);
      return { ok: true };
    },
    flows() {
      return Array.from(flows.values());
    },
    reviewReport() {
      return Array.from(flows.values()).map((record) => ({
        category: record.category,
        recipient: record.recipient,
        legalBasisVerification: record.legalBasisVerification,
        deletion: record.deletion,
        enabled: enabled.get(record.id) === true,
      }));
    },
  };
}
