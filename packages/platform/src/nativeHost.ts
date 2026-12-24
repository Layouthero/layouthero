// C7-01 / M7-01–M7-02 — native host SDK contract and offline local edit/MCP loop.
// The contract enforces a native UI without a WebView and records per-OS gates.
// It does not build or claim a macOS/Windows/Linux native binary.
import {
  DocumentStore,
  createMcpToolActor,
  createOwnerActor,
  fromJson,
  operationsDigest,
  toJson,
  type Actor,
  type Document,
  type Operation,
} from "@layouthero/core";
import { HOST_TARGET_ORDER, type OsTargetId } from "./release";

export const HOST_SDK_VERSION = "1.0.0";

export interface HostAccessibilityDeclaration {
  semanticRoles: boolean;
  keyboardReachable: boolean;
  focusVisible: boolean;
  announcesStateChanges: boolean;
  reducedMotion: boolean;
  zoom200: boolean;
  screenReaderLabels: boolean;
}

export interface HostAdapterDeclaration {
  target: OsTargetId;
  nativeUi: boolean;
  usesWebView: boolean;
  hostSdkVersion: string;
  accessibility: HostAccessibilityDeclaration;
  keychain: { available: boolean; requiresPermission: boolean };
  offlineStorage: { available: boolean };
  mcpLocal: { available: boolean };
  signing: { signed: boolean; notarized: boolean };
}

export interface HostDiagnostic {
  code: string;
  message: string;
}

export interface HostValidationResult {
  ok: boolean;
  diagnostics: HostDiagnostic[];
}

const REQUIRED_ACCESSIBILITY: Array<keyof HostAccessibilityDeclaration> = [
  "semanticRoles",
  "keyboardReachable",
  "focusVisible",
  "announcesStateChanges",
  "reducedMotion",
  "zoom200",
  "screenReaderLabels",
];

/** Validate a future native host adapter declaration against the C7-01 contract. */
export function validateHostAdapter(adapter: HostAdapterDeclaration): HostValidationResult {
  const diagnostics: HostDiagnostic[] = [];
  if (!HOST_TARGET_ORDER.includes(adapter.target)) {
    diagnostics.push({ code: "UNKNOWN_TARGET", message: `unsupported target '${String(adapter.target)}'` });
  }
  if (adapter.usesWebView) {
    diagnostics.push({
      code: "WEBVIEW_NOT_ALLOWED",
      message: "native host must not use a WebView-based UI",
    });
  }
  if (!adapter.nativeUi) {
    diagnostics.push({
      code: "NATIVE_UI_REQUIRED",
      message: "host must present an actual native UI",
    });
  }
  if (adapter.hostSdkVersion !== HOST_SDK_VERSION) {
    diagnostics.push({
      code: "HOST_SDK_VERSION_MISMATCH",
      message: `host SDK ${adapter.hostSdkVersion} does not match ${HOST_SDK_VERSION}`,
    });
  }
  for (const key of REQUIRED_ACCESSIBILITY) {
    if (!adapter.accessibility[key]) {
      diagnostics.push({ code: `ACCESSIBILITY_GAP:${key}`, message: `accessibility capability '${key}' is missing` });
    }
  }
  if (!adapter.keychain.available || !adapter.keychain.requiresPermission) {
    diagnostics.push({
      code: "KEYCHAIN_CONTRACT",
      message: "keychain must be available and require explicit user permission",
    });
  }
  if (!adapter.offlineStorage.available) {
    diagnostics.push({ code: "OFFLINE_STORAGE_REQUIRED", message: "offline local storage is required" });
  }
  if (!adapter.mcpLocal.available) {
    diagnostics.push({ code: "MCP_LOCAL_REQUIRED", message: "local MCP bridge is required" });
  }
  if (!adapter.signing.signed) {
    diagnostics.push({ code: "SIGNING_PENDING", message: "release artifact is not signed" });
  }
  if (adapter.target.startsWith("macos-") && !adapter.signing.notarized) {
    diagnostics.push({ code: "NOTARIZATION_PENDING", message: "macOS artifact is not notarized" });
  }
  return { ok: diagnostics.length === 0, diagnostics };
}

/** Native UI, no WebView, accessibility and offline capabilities a host must implement. */
export function hostCapabilityMatrix() {
  return {
    firstHost: "macos-arm64",
    targetOrder: [...HOST_TARGET_ORDER],
    requirements: {
      nativeUi: "actual native UI; WebView-based UI is rejected by validateHostAdapter",
      accessibility: [...REQUIRED_ACCESSIBILITY],
      offline: "local project storage, undo/redo and reopen without network",
      mcp: "local proposal -> explicit approval -> apply loop",
      keychain: "OS keychain access requires explicit permission; secrets never enter project JSON or logs",
      release: "signed artifact, optional notarization for macOS, update/rollback with data preserved",
    },
  };
}

export interface ProjectStoragePort {
  read(projectId: string): string | null;
  write(projectId: string, documentJson: string): void;
}

export class MemoryProjectStorage implements ProjectStoragePort {
  private readonly entries = new Map<string, string>();
  writeCount = 0;

  read(projectId: string): string | null {
    return this.entries.get(projectId) ?? null;
  }

  write(projectId: string, documentJson: string): void {
    this.entries.set(projectId, documentJson);
    this.writeCount += 1;
  }
}

export interface McpProposal {
  id: string;
  tool: string;
  expectedRevision: number;
  operations: Operation[];
  digest: string;
  status: "pending" | "approved" | "applied" | "rejected";
  approvedBy: string | null;
}

export type McpErrorCode =
  | "UNKNOWN_TOOL"
  | "APPROVAL_REQUIRED"
  | "PROPOSAL_NOT_FOUND"
  | "PROPOSAL_NOT_PENDING"
  | "PROPOSAL_NOT_APPROVED"
  | "APPROVER_NOT_OWNER"
  | "APPLY_FAILED";

export interface McpResult<T extends object = Record<string, never>> {
  ok: boolean;
  code?: McpErrorCode | string;
  reason?: string;
  detail?: T;
}

export interface OfflineHostSession {
  readonly projectId: string;
  readonly store: DocumentStore;
  readonly offlineOnly: true;
  readDocument(): Document;
  edit(operations: Operation[], actor?: Actor): McpResult<{ revision: number }>;
  undo(): McpResult<{ revision: number }>;
  redo(): McpResult<{ revision: number }>;
  save(): void;
  listPendingProposals(): McpProposal[];
  mcpCall(tool: string, input: Record<string, unknown>): McpResult<{ proposal: McpProposal } | { revision: number; title: string; nodeCount: number }>;
  approveProposal(proposalId: string, approver: Actor): McpResult<{ proposalId: string }>;
  rejectProposal(proposalId: string, approver: Actor): McpResult<{ proposalId: string }>;
  applyProposal(proposalId: string): McpResult<{ revision: number }>;
}

/**
 * Create a local, offline host session over @layouthero/core DocumentStore.
 * The MCP bridge is a local tool loop: a proposal needs an explicit owner
 * approval before the MCP actor can apply it. No network is used.
 */
export function createOfflineHostSession(options: {
  projectId: string;
  document: Document;
  storage: ProjectStoragePort;
  maxHistoryEntries?: number;
}): OfflineHostSession {
  const store = new DocumentStore({
    document: options.document,
    maxHistoryEntries: options.maxHistoryEntries,
  });
  const proposals = new Map<string, McpProposal>();
  let proposalCounter = 0;

  function persistence(): void {
    options.storage.write(options.projectId, toJson(store.getSnapshot()));
  }

  function applyAsOwner(operations: Operation[], actor: Actor): McpResult<{ revision: number }> {
    const result = store.applyBatch({ expected_revision: store.getRevision(), operations }, actor);
    if (!result.ok) {
      return { ok: false, code: result.error.code, reason: result.error.message };
    }
    persistence();
    return { ok: true, detail: { revision: store.getRevision() } };
  }

  const session: OfflineHostSession = {
    projectId: options.projectId,
    store,
    offlineOnly: true,
    readDocument: () => store.getDocument(),
    edit(operations, actor = createOwnerActor("local-owner")) {
      return applyAsOwner(operations, actor);
    },
    undo() {
      const result = store.undo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      persistence();
      return { ok: true, detail: { revision: store.getRevision() } };
    },
    redo() {
      const result = store.redo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      persistence();
      return { ok: true, detail: { revision: store.getRevision() } };
    },
    save: persistence,
    listPendingProposals: () => Array.from(proposals.values()).filter((p) => p.status === "pending"),
    mcpCall(tool, input) {
      if (tool === "read_document") {
        const doc = store.getSnapshot();
        const nodes = doc.manifest.pages.reduce((sum, page) => sum + page.nodes.length, 0);
        return {
          ok: true,
          detail: { revision: doc.manifest.revision, title: doc.manifest.title, nodeCount: nodes },
        };
      }
      if (tool === "propose_node_update") {
        const nodeId = input.nodeId;
        const patch = input.patch;
        if (typeof nodeId !== "string" || patch === null || typeof patch !== "object") {
          return { ok: false, code: "INVALID_ARGS", reason: "nodeId and patch are required" };
        }
        const operations: Operation[] = [
          {
            kind: "UpdateNode",
            id: { value: nodeId },
            patch: patch as Extract<Operation, { kind: "UpdateNode" }>["patch"],
          },
        ];
        proposalCounter += 1;
        const proposal: McpProposal = {
          id: `mcp-proposal-${proposalCounter}`,
          tool,
          expectedRevision: store.getRevision(),
          operations,
          digest: operationsDigest(operations),
          status: "pending",
          approvedBy: null,
        };
        proposals.set(proposal.id, proposal);
        return { ok: true, detail: { proposal } };
      }
      return { ok: false, code: "UNKNOWN_TOOL", reason: `unknown local MCP tool '${tool}'` };
    },
    approveProposal(proposalId, approver) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      if (proposal.status !== "pending") {
        return { ok: false, code: "PROPOSAL_NOT_PENDING", reason: `proposal is ${proposal.status}` };
      }
      if (approver.kind !== "owner") {
        return { ok: false, code: "APPROVER_NOT_OWNER", reason: "only the project owner may approve" };
      }
      proposal.status = "approved";
      proposal.approvedBy = approver.id;
      return { ok: true, detail: { proposalId } };
    },
    rejectProposal(proposalId, approver) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      if (proposal.status !== "pending") {
        return { ok: false, code: "PROPOSAL_NOT_PENDING", reason: `proposal is ${proposal.status}` };
      }
      if (approver.kind !== "owner") {
        return { ok: false, code: "APPROVER_NOT_OWNER", reason: "only the project owner may reject" };
      }
      proposal.status = "rejected";
      return { ok: true, detail: { proposalId } };
    },
    applyProposal(proposalId) {
      const proposal = proposals.get(proposalId);
      if (!proposal) return { ok: false, code: "PROPOSAL_NOT_FOUND", reason: "proposal not found" };
      if (proposal.status === "pending") {
        return { ok: false, code: "APPROVAL_REQUIRED", reason: "explicit owner approval is required" };
      }
      if (proposal.status === "rejected") {
        return { ok: false, code: "PROPOSAL_NOT_APPROVED", reason: "proposal was rejected" };
      }
      if (proposal.status === "applied") {
        return { ok: false, code: "PROPOSAL_NOT_APPROVED", reason: "proposal was already applied" };
      }
      if (proposal.expectedRevision !== store.getRevision()) {
        proposal.status = "rejected";
        return {
          ok: false,
          code: "APPLY_FAILED",
          reason: `proposal base revision ${proposal.expectedRevision} is stale (current ${store.getRevision()})`,
        };
      }
      const actor = createMcpToolActor("local-mcp");
      const approval = {
        id: `approval-${proposal.id}`,
        actor_id: actor.id,
        expected_revision: proposal.expectedRevision,
        operations_digest: proposal.digest,
        single_use: true,
      };
      const result = store.applyBatch(
        { expected_revision: proposal.expectedRevision, operations: proposal.operations },
        actor,
        approval,
      );
      if (!result.ok) {
        return { ok: false, code: "APPLY_FAILED", reason: `${result.error.code}: ${result.error.message}` };
      }
      proposal.status = "applied";
      persistence();
      return { ok: true, detail: { revision: store.getRevision() } };
    },
  };
  return session;
}

export function reopenOfflineHostSession(options: {
  projectId: string;
  storage: ProjectStoragePort;
  maxHistoryEntries?: number;
}): OfflineHostSession | null {
  const raw = options.storage.read(options.projectId);
  if (raw === null) return null;
  return createOfflineHostSession({
    projectId: options.projectId,
    document: fromJson(raw),
    storage: options.storage,
    maxHistoryEntries: options.maxHistoryEntries,
  });
}

// --- M7-01.01 local file host, file permission and draft preservation -------

export interface LocalFilePort {
  read(path: string): string;
  write(path: string, content: string): void;
}

export class InMemoryLocalFilePort implements LocalFilePort {
  private readonly files = new Map<string, string>();

  read(path: string): string {
    const content = this.files.get(path);
    if (content === undefined) throw new Error(`file not found: ${path}`);
    return content;
  }

  write(path: string, content: string): void {
    this.files.set(path, content);
  }

  has(path: string): boolean {
    return this.files.has(path);
  }
}

export interface FileAccessAuditEntry {
  action: "read" | "write";
  path: string;
  result: "allowed" | "denied";
}

export interface LocalFileAccess {
  read(path: string): McpResult<{ content: string }>;
  write(path: string, content: string): McpResult;
  auditLog(): FileAccessAuditEntry[];
}

/** Local project file access requires explicit permission; every attempt is audited. */
export function createLocalFileAccess(options: {
  files: LocalFilePort;
  permissionGranted: boolean;
}): LocalFileAccess {
  const audit: FileAccessAuditEntry[] = [];
  return {
    read(path) {
      if (!options.permissionGranted) {
        audit.push({ action: "read", path, result: "denied" });
        return { ok: false, code: "FILE_PERMISSION_REQUIRED", reason: "explicit local file permission is required" };
      }
      audit.push({ action: "read", path, result: "allowed" });
      try {
        return { ok: true, detail: { content: options.files.read(path) } };
      } catch (error) {
        return {
          ok: false,
          code: "FILE_READ_FAILED",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    },
    write(path, content) {
      if (!options.permissionGranted) {
        audit.push({ action: "write", path, result: "denied" });
        return { ok: false, code: "FILE_PERMISSION_REQUIRED", reason: "explicit local file permission is required" };
      }
      try {
        options.files.write(path, content);
        audit.push({ action: "write", path, result: "allowed" });
        return { ok: true };
      } catch (error) {
        audit.push({ action: "write", path, result: "denied" });
        return {
          ok: false,
          code: "FILE_WRITE_FAILED",
          reason: error instanceof Error ? error.message : String(error),
        };
      }
    },
    auditLog: () => [...audit],
  };
}

export interface FileBackedHostSession {
  readonly projectId: string;
  readonly filePath: string;
  readonly store: DocumentStore;
  readDocument(): Document;
  edit(operations: Operation[], actor?: Actor): McpResult<{ revision: number; saved: boolean }>;
  saveDraft(): McpResult<{ revision: number }>;
  undo(): McpResult<{ revision: number; saved: boolean }>;
  redo(): McpResult<{ revision: number; saved: boolean }>;
  status(): { revision: number; savedRevision: number | null; saved: boolean; lastError: string | null };
}

/**
 * File-backed local host session. Edits stay in an in-memory draft when file
 * permission is denied; a later saveDraft retry persists the same revision.
 */
export function createFileBackedHostSession(options: {
  projectId: string;
  filePath: string;
  document: Document;
  files: LocalFileAccess;
  maxHistoryEntries?: number;
  alreadySaved?: boolean;
}): FileBackedHostSession {
  const store = new DocumentStore({
    document: options.document,
    maxHistoryEntries: options.maxHistoryEntries,
  });
  let savedRevision: number | null = options.alreadySaved ? store.getRevision() : null;
  let lastError: string | null = null;

  function persist(): boolean {
    const outcome = options.files.write(options.filePath, toJson(store.getSnapshot()));
    if (!outcome.ok) {
      lastError = `${outcome.code}: ${outcome.reason}`;
      return false;
    }
    savedRevision = store.getRevision();
    lastError = null;
    return true;
  }

  return {
    projectId: options.projectId,
    filePath: options.filePath,
    store,
    readDocument: () => store.getDocument(),
    edit(operations, actor = createOwnerActor("local-owner")) {
      const result = store.applyBatch(
        { expected_revision: store.getRevision(), operations },
        actor,
      );
      if (!result.ok) {
        return { ok: false, code: result.error.code, reason: result.error.message };
      }
      const saved = persist();
      return { ok: true, detail: { revision: store.getRevision(), saved } };
    },
    saveDraft() {
      const saved = persist();
      if (!saved) {
        return { ok: false, code: "FILE_SAVE_FAILED", reason: lastError ?? "file save failed" };
      }
      return { ok: true, detail: { revision: store.getRevision() } };
    },
    undo() {
      const result = store.undo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      const saved = persist();
      return { ok: true, detail: { revision: store.getRevision(), saved } };
    },
    redo() {
      const result = store.redo();
      if (!result.ok) return { ok: false, code: result.error.code, reason: result.error.message };
      const saved = persist();
      return { ok: true, detail: { revision: store.getRevision(), saved } };
    },
    status: () => ({
      revision: store.getRevision(),
      savedRevision,
      saved: savedRevision === store.getRevision(),
      lastError,
    }),
  };
}

/** Open a local file through the permission-gated file port and return a host session. */
export function openFileBackedHostSession(options: {
  projectId: string;
  filePath: string;
  files: LocalFileAccess;
  maxHistoryEntries?: number;
}): McpResult<{ session: FileBackedHostSession }> {
  const read = options.files.read(options.filePath);
  if (!read.ok) {
    return { ok: false, code: read.code ?? "FILE_READ_FAILED", reason: read.reason ?? "file read failed" };
  }
  let document: Document;
  try {
    document = fromJson(read.detail!.content);
  } catch (error) {
    return {
      ok: false,
      code: "FILE_PARSE_FAILED",
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  return {
    ok: true,
    detail: {
      session: createFileBackedHostSession({
        projectId: options.projectId,
        filePath: options.filePath,
        document,
        files: options.files,
        maxHistoryEntries: options.maxHistoryEntries,
        alreadySaved: true,
      }),
    },
  };
}

// --- M7-01.02 per-OS paths, shortcuts, bridge policy and measurements ------

export interface ProjectPathValidation {
  ok: boolean;
  normalized: string;
  diagnostics: Array<{ code: string; message: string }>;
  unicodePreserved: boolean;
}

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/** Validate a project-relative path for a target OS; Unicode names are preserved. */
export function validateProjectPath(target: OsTargetId, inputPath: string): ProjectPathValidation {
  const diagnostics: Array<{ code: string; message: string }> = [];
  const raw = inputPath.replace(/\\/g, "/");
  if (raw.length === 0) {
    diagnostics.push({ code: "EMPTY_PATH", message: "path must not be empty" });
  }
  if (raw.startsWith("/") || /^[a-zA-Z]:\//.test(raw)) {
    diagnostics.push({ code: "ABSOLUTE_PATH_REJECTED", message: "path must be project-relative" });
  }
  const segments = raw.split("/").filter((segment) => segment.length > 0);
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      diagnostics.push({ code: "TRAVERSAL_REJECTED", message: "path must not contain '.' or '..' segments" });
    }
    if (/[<>:"|?*\u0000-\u001f]/.test(segment)) {
      diagnostics.push({ code: "FORBIDDEN_CHARACTER", message: `character not allowed in segment '${segment}'` });
    }
    if (target === "windows-x64" && WINDOWS_RESERVED_NAMES.test(segment)) {
      diagnostics.push({ code: "WINDOWS_RESERVED_NAME", message: `reserved Windows name '${segment}'` });
    }
    if (target === "windows-x64" && /[. ]$/.test(segment)) {
      diagnostics.push({ code: "WINDOWS_TRAILING_CHAR", message: `trailing dot/space in '${segment}'` });
    }
  }
  if (target === "windows-x64" && raw.length > 240) {
    diagnostics.push({ code: "PATH_TOO_LONG", message: "Windows path exceeds 240 characters" });
  }
  if (diagnostics.length === 0 && segments.length === 0) {
    diagnostics.push({ code: "EMPTY_PATH", message: "path must name a file" });
  }
  const normalized = segments.join("/");
  return {
    ok: diagnostics.length === 0,
    normalized,
    diagnostics,
    unicodePreserved: /[^\x00-\x7F]/.test(inputPath) ? /[^\x00-\x7F]/.test(normalized) : true,
  };
}

export interface PlatformShortcut {
  id: "new" | "open" | "save" | "undo" | "redo" | "command-palette";
  accelerator: string;
  keys: string[];
}

/** Native shortcut table per OS; primary modifier is Cmd on macOS and Ctrl elsewhere. */
export function platformShortcuts(target: OsTargetId): PlatformShortcut[] {
  const mod = target.startsWith("macos-") ? "Meta" : "Control";
  return [
    { id: "new", accelerator: `${mod}+N`, keys: [mod, "N"] },
    { id: "open", accelerator: `${mod}+O`, keys: [mod, "O"] },
    { id: "save", accelerator: `${mod}+S`, keys: [mod, "S"] },
    { id: "undo", accelerator: `${mod}+Z`, keys: [mod, "Z"] },
    { id: "redo", accelerator: target.startsWith("macos-") ? `Meta+Shift+Z` : `Control+Y`, keys: target.startsWith("macos-") ? ["Meta", "Shift", "Z"] : ["Control", "Y"] },
    { id: "command-palette", accelerator: `${mod}+K`, keys: [mod, "K"] },
  ];
}

export interface BridgeEndpointValidation {
  ok: boolean;
  code?: "INVALID_ENDPOINT" | "NON_LOOPBACK_REJECTED" | "INSECURE_SCHEME";
  reason?: string;
  host?: string;
  port?: number;
}

/** Local host MCP bridge accepts loopback endpoints only; no LAN/public exposure. */
export function validateLocalBridgeEndpoint(target: OsTargetId, endpoint: string): BridgeEndpointValidation {
  void target;
  let parsed: URL;
  try {
    parsed = new URL(endpoint);
  } catch {
    return { ok: false, code: "INVALID_ENDPOINT", reason: `invalid endpoint '${endpoint}'` };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, code: "INSECURE_SCHEME", reason: `scheme '${parsed.protocol}' is not allowed` };
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1";
  if (!loopback) {
    return { ok: false, code: "NON_LOOPBACK_REJECTED", host, reason: `host '${host}' is not loopback` };
  }
  const port = parsed.port === "" ? (parsed.protocol === "https:" ? 443 : 80) : Number(parsed.port);
  return { ok: true, host, port };
}

export type TargetMeasurementStatus = "NOT_MEASURED" | "MEASURED";

export interface TargetVerificationRecord {
  target: OsTargetId;
  unicodePaths: boolean;
  shortcuts: boolean;
  loopbackBridge: boolean;
  commonRender: boolean;
  measurement: TargetMeasurementStatus;
  reason?: string;
}

/** Summarise per-target contract verification; targets without native runs stay NOT_MEASURED. */
export function targetVerificationMatrix(input: {
  unicodePathsByTarget: Partial<Record<OsTargetId, boolean>>;
  shortcutsByTarget: Partial<Record<OsTargetId, boolean>>;
  bridgeByTarget: Partial<Record<OsTargetId, boolean>>;
  renderHashByTarget?: Partial<Record<OsTargetId, string>>;
  nativeMeasurements?: Partial<Record<OsTargetId, boolean>>;
}): TargetVerificationRecord[] {
  const hashes = input.renderHashByTarget ?? {};
  const reference = HOST_TARGET_ORDER.map((target) => hashes[target]).find((hash) => typeof hash === "string");
  return HOST_TARGET_ORDER.map((target) => {
    const measured = input.nativeMeasurements?.[target] === true;
    return {
      target,
      unicodePaths: input.unicodePathsByTarget[target] === true,
      shortcuts: input.shortcutsByTarget[target] === true,
      loopbackBridge: input.bridgeByTarget[target] === true,
      commonRender: typeof hashes[target] === "string" && hashes[target] === reference,
      measurement: measured ? "MEASURED" : "NOT_MEASURED",
      ...(measured ? {} : { reason: "no native build/run on this target yet" }),
    };
  });
}

export interface KeychainPort {
  get(service: string, account: string): string | null;
  set(service: string, account: string, secret: string): void;
  delete(service: string, account: string): void;
}

export class InMemoryKeychain implements KeychainPort {
  private readonly values = new Map<string, string>();
  private key(service: string, account: string): string {
    return `${service}\0${account}`;
  }
  get(service: string, account: string): string | null {
    return this.values.get(this.key(service, account)) ?? null;
  }
  set(service: string, account: string, secret: string): void {
    this.values.set(this.key(service, account), secret);
  }
  delete(service: string, account: string): void {
    this.values.delete(this.key(service, account));
  }
}

export interface KeychainAuditEntry {
  action: "get" | "set" | "delete";
  service: string;
  account: string;
  result: "allowed" | "denied";
}

export interface KeychainAccess {
  getSecret(service: string, account: string): McpResult<{ value: string | null }>;
  setSecret(service: string, account: string, secret: string): McpResult;
  deleteSecret(service: string, account: string): McpResult;
  auditLog(): KeychainAuditEntry[];
}

/**
 * Keychain adapter wrapper: every call requires explicit user permission and
 * audit entries never contain secret values.
 */
export function createKeychainAccess(options: {
  keychain: KeychainPort;
  permissionGranted: boolean;
}): KeychainAccess {
  const audit: KeychainAuditEntry[] = [];
  const { keychain, permissionGranted } = options;
  function denied<T extends object = Record<string, never>>(
    action: KeychainAuditEntry["action"],
    service: string,
    account: string,
  ): McpResult<T> {
    audit.push({ action, service, account, result: "denied" });
    return { ok: false, code: "KEYCHAIN_PERMISSION_REQUIRED", reason: "explicit keychain permission is required" };
  }
  return {
    getSecret(service, account) {
      if (!permissionGranted) return denied<{ value: string | null }>("get", service, account);
      audit.push({ action: "get", service, account, result: "allowed" });
      return { ok: true, detail: { value: keychain.get(service, account) } };
    },
    setSecret(service, account, secret) {
      if (!permissionGranted) return denied("set", service, account);
      keychain.set(service, account, secret);
      audit.push({ action: "set", service, account, result: "allowed" });
      return { ok: true };
    },
    deleteSecret(service, account) {
      if (!permissionGranted) return denied("delete", service, account);
      keychain.delete(service, account);
      audit.push({ action: "delete", service, account, result: "allowed" });
      return { ok: true };
    },
    auditLog: () => [...audit],
  };
}
