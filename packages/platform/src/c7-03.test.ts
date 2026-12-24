// C7-03 evidence generator: extension SDK permissions/revocation, untrusted
// sandbox boundary and authorized synthetic website adaptation + visual diff.
// Writes docs/competitive/evidence/C7-03/{extension-evidence,adaptation-report}.json.
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  fromJson,
  toJson,
  validateStrict,
  type Document,
  type Geometry,
  type Id,
  type Layout,
  type Node,
} from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import { openRustRenderer } from "@layouthero/renderer";
import {
  EXTENSION_API_VERSION,
  EXTENSION_SCHEMA,
  ExtensionPermissionRegistry,
  MAX_EXTENSION_MESSAGE_BYTES,
  SAMPLE_EXTENSION_MANIFEST,
  buildAdaptedDocument,
  compareRgba,
  createExtensionSandbox,
  createSampleExtension,
  createSignedExtensionPackage,
  extractSite,
  generateEphemeralSigningKey,
  negotiateExtensionApi,
  safeJsonParse,
  sanitizeUntrustedOutput,
  validateExtensionManifest,
  verifyExtensionPackage,
  type ExtensionManifest,
} from "./index";

const repoDir = path.resolve("../..");
// Committed C7-03 evidence is regenerated only on request (C7_03_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C7_03_WRITE === "1"
    ? path.join(repoDir, "docs/competitive/evidence/C7-03")
    : path.join(os.tmpdir(), "layouthero-c7-03");
const fixtureDir = path.join(repoDir, "packages/platform/fixtures/authorized-site");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");

function id(value: string): Id {
  return { value };
}

function makeNode(
  idValue: string,
  geometry: Geometry,
  layout: Layout,
  options: {
    kind?: Node["kind"];
    parentId?: string | null;
    children?: string[];
    paint?: Node["paint"];
    name?: string;
  } = {},
): Node {
  return {
    id: id(idValue),
    kind: options.kind ?? "frame",
    name: options.name ?? idValue,
    parent_id: options.parentId ? id(options.parentId) : null,
    children: (options.children ?? []).map(id),
    visible: true,
    locked: false,
    geometry,
    layout,
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: options.paint ?? { kind: "solid", r: 20, g: 80, b: 160, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function makeDocument(): Document {
  const root = makeNode("root", { x: 0, y: 0, width: 400, height: 300, rotation: 0 }, { kind: "none" }, {
    children: ["box-1"],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
  });
  const box = makeNode("box-1", { x: 20, y: 24, width: 120, height: 64, rotation: 0 }, { kind: "none" }, {
    kind: "rect",
    parentId: "root",
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
  });
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-c703"),
      project_id: id("proj-c703"),
      title: "C7-03 fixture",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root, box], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

const extensionReport = {
  gate: "C7-03",
  requirement: "M9-01/M9-02 — scoped extension API, revocation, untrusted plugin boundary, authorized website adaptation",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED CONTRACT AND FIXTURE EVIDENCE — NO OS-LEVEL SANDBOX, NO GENERIC HOSTING PROMISE",
  dependencyGate: {
    C7_02: "automated model only; native device builds pending",
    C6_08: "NO-GO TODAY — PENDING MAINTAINER",
  },
  deliverable: "extension evidence + adaptation report",
  manifestValidation: [] as Array<{ id: string; ok: boolean; codes: string[] }>,
  apiNegotiation: [] as Array<{ id: string; ok: boolean; code: string; status?: string }>,
  permissions: {
    requestedOnInstall: [] as string[],
    grantedOnInstall: [] as string[],
    readDeniedBeforeGrant: false,
    readAllowedAfterGrant: false,
    readDeniedAfterRevoke: false,
    unrequestedGrantRejected: false,
    updateAddedRequested: [] as string[],
    updateRequiresConsent: false,
    newPermissionNotAutoGranted: false,
    revokeAllWorked: false,
    auditEntries: 0,
  },
  signedPackages: {
    validVerified: false,
    tamperedCodeCode: null as string | null,
    tamperedSignatureCode: null as string | null,
    wrongKeyCode: null as string | null,
    unsignedOrMalformedCode: null as string | null,
  },
  sandbox: {
    loadedWithoutGrantsCommandCount: 0,
    loadedWithoutGrantsPanelCount: 0,
    commandsAfterGrant: [] as string[],
    panelsAfterGrant: [] as string[],
    commandInvoked: false,
    proposalCreated: false,
    documentUnchangedBeforeApproval: false,
    unapprovedApplyBlocked: false,
    nonOwnerApprovalBlocked: false,
    approvedApplyWorked: false,
    nodeRenamedAfterApply: false,
    permissionDeniedOnProposeAfterRevoke: false,
    panelsHiddenAfterPanelRevoke: false,
    commandBlockedAfterCommandRevoke: false,
  },
  messageBoundary: [] as Array<{ id: string; ok: boolean; code: string | null }>,
  untrustedOutput: {
    ok: false,
    suspiciousPatterns: [] as string[],
    scriptEscaped: false,
    originalDocumentUnchanged: false,
  },
  pendingGates: [
    "OS-level process/network/filesystem sandbox is not implemented; current boundary is in-process API + JSON message validation",
    "maintainer distribution policy and signing key custody for extension packages",
    "real extension installation UI on future native hosts",
    "maintainer C6-08/C7-01/C7-02 gates and release approval",
  ],
};

const adaptationReport = {
  gate: "C7-03",
  requirement: "M9-02 — authorized synthetic site fixture, DOM/style extraction and visual comparison",
  generatedAt: new Date().toISOString(),
  status: "AUTOMATED FIXTURE EVIDENCE ONLY — PRIVATE ADAPTERS NOT INCLUDED",
  authorizedFixture: {
    location: "packages/platform/fixtures/authorized-site",
    pages: ["index.html", "about.html"],
    synthetic: true,
    containsCustomerData: false,
  },
  extraction: {
    pages: [] as string[],
    elementCount: 0,
    boxElementCount: 0,
    components: [] as Array<{ name: string; count: number }>,
    colors: [] as string[],
    fontFamilies: [] as string[],
    spacing: [] as string[],
    radii: [] as string[],
    breakpoints: [] as string[],
    cleanDiagnostics: [] as string[],
    unsupportedDiagnostics: [] as string[],
    viewportMediaQueryVerified: false,
  },
  outputQuality: {
    documentValid: false,
    exportSupported: false,
    diagnosticErrors: 0,
    diagnosticWarnings: 0,
    semanticTagsPresent: [] as string[],
    tokenVariablesPresent: false,
    absoluteGeometryPreserved: false,
    files: [] as string[],
  },
  visualComparison: {
    status: "NOT RUN",
    reference: "Chromium screenshot of authorized index fixture at 640x480",
    candidate: "Rust WASM renderer projection of adapted LayoutHero document at 640x480",
    width: 640,
    height: 480,
    diffPixels: null as number | null,
    diffPct: null as number | null,
    maxChannelDelta: null as number | null,
    channelTolerance: 16,
    maxDiffPct: 0.5,
    withinTolerance: false,
    reason: null as string | null,
  },
  privateAdapterBoundary: {
    corePipelineOpenSource: true,
    privateAdaptersInRepo: false,
    note: "customer-specific adapters must be separate signed/sandboxed extensions, not part of this core module",
  },
  pendingGates: [
    "browser-rendered visual comparison depends on a local Chromium binary; see visualComparison.reason for this run",
    "authorization and scope review for any real website fixture",
    "no generic hosting or arbitrary-site adaptation promise is made",
    "maintainer C6-08/C7-02 gates and release approval",
  ],
};

function readFixture(fileName: string): string {
  return fs.readFileSync(path.join(fixtureDir, fileName), "utf8");
}

function findPlaywright(): string | null {
  const candidate = path.join(repoDir, "node_modules/playwright/index.js");
  return fs.existsSync(candidate) ? candidate : null;
}

function findChrome(): string | null {
  // Prefer the browser the installed Playwright resolves (CI installs it with
  // `playwright install chromium`; its folder name and layout vary by version).
  const playwrightPath = findPlaywright();
  if (playwrightPath) {
    try {
      const require = createRequire(import.meta.url);
      const executable = (require(playwrightPath) as { chromium: { executablePath(): string } }).chromium.executablePath();
      if (executable && fs.existsSync(executable)) return executable;
    } catch {
      // Fall back to scanning the default cache below.
    }
  }
  const root = path.join(os.homedir(), ".cache/ms-playwright");
  if (!fs.existsSync(root)) return null;
  const dirs = fs
    .readdirSync(root)
    .filter((entry) => /^chromium-\d+$/.test(entry))
    .sort((a, b) => Number(a.slice("chromium-".length)) - Number(b.slice("chromium-".length)))
    .reverse();
  for (const dir of dirs) {
    for (const layout of ["chrome-linux64/chrome", "chrome-linux/chrome"]) {
      const candidate = path.join(root, dir, layout);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

afterAll(() => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "extension-evidence.json"), `${JSON.stringify(extensionReport, null, 2)}\n`);
  fs.writeFileSync(path.join(evidenceDir, "adaptation-report.json"), `${JSON.stringify(adaptationReport, null, 2)}\n`);
});

describe("C7-03 extensions — manifest, API versions and permissions", () => {
  it("validates manifests and negotiates API versions without throwing", () => {
    const validManifest: ExtensionManifest = {
      schema: EXTENSION_SCHEMA,
      id: "acme.test-extension",
      name: "Test extension",
      version: "1.2.0",
      apiVersion: "1.0.0",
      hostRange: "^1.0.0",
      permissions: ["project:read"],
    };
    const cases: Array<{ id: string; raw: unknown }> = [
      { id: "valid", raw: validManifest },
      { id: "unknown-permission", raw: { ...validManifest, permissions: ["project:read", "fs:write"] } },
      { id: "invalid-id", raw: { ...validManifest, id: "Bad ID!" } },
      { id: "invalid-host-range", raw: { ...validManifest, hostRange: "^2.0.0" } },
      { id: "duplicate-permission", raw: { ...validManifest, permissions: ["project:read", "project:read"] } },
      { id: "wrong-schema", raw: { ...validManifest, schema: "other-schema" } },
    ];
    for (const testCase of cases) {
      const result = validateExtensionManifest(testCase.raw);
      extensionReport.manifestValidation.push({
        id: testCase.id,
        ok: result.ok,
        codes: result.diagnostics.map((diagnostic) => diagnostic.code),
      });
    }
    const byId = new Map(extensionReport.manifestValidation.map((entry) => [entry.id, entry]));
    expect(byId.get("valid")!.ok).toBe(true);
    expect(byId.get("unknown-permission")!.codes).toContain("UNKNOWN_PERMISSION");
    expect(byId.get("invalid-id")!.codes).toContain("INVALID_ID");
    expect(byId.get("invalid-host-range")!.codes).toContain("INVALID_HOST_RANGE");
    expect(byId.get("duplicate-permission")!.codes).toContain("DUPLICATE_PERMISSION");
    expect(byId.get("wrong-schema")!.codes).toContain("UNKNOWN_SCHEMA");

    const negotiationCases: Array<{ id: string; manifest: ExtensionManifest; hostVersion: string }> = [
      { id: "exact", manifest: validManifest, hostVersion: "1.0.0" },
      { id: "compatible-minor", manifest: validManifest, hostVersion: "1.4.0" },
      { id: "host-range-mismatch", manifest: validManifest, hostVersion: "2.0.0" },
      {
        id: "major-unsupported",
        manifest: { ...validManifest, hostRange: "*" },
        hostVersion: "2.0.0",
      },
      {
        id: "requires-newer-api",
        manifest: { ...validManifest, apiVersion: "1.5.0", hostRange: ">=1.0.0" },
        hostVersion: "1.4.0",
      },
      { id: "invalid-host-version", manifest: validManifest, hostVersion: "v1" },
    ];
    for (const testCase of negotiationCases) {
      const result = negotiateExtensionApi(testCase.manifest, testCase.hostVersion);
      extensionReport.apiNegotiation.push({
        id: testCase.id,
        ok: result.ok,
        code: result.code,
        ...(result.ok ? { status: result.status } : {}),
      });
    }
    const negById = new Map(extensionReport.apiNegotiation.map((entry) => [entry.id, entry]));
    expect(negById.get("exact")!.ok).toBe(true);
    expect(negById.get("compatible-minor")!.status).toBe("compatible");
    expect(negById.get("host-range-mismatch")!.code).toBe("HOST_RANGE_MISMATCH");
    expect(negById.get("major-unsupported")!.code).toBe("MAJOR_VERSION_UNSUPPORTED");
    expect(negById.get("requires-newer-api")!.code).toBe("REQUIRES_NEWER_API");
    expect(negById.get("invalid-host-version")!.ok).toBe(false);
    expect(EXTENSION_API_VERSION).toBe("1.0.0");
  });

  it("installs without auto-grant, grants/revokes, rejects unrequested permissions and requires consent on updates", () => {
    const registry = new ExtensionPermissionRegistry("proj-c703");
    const manifest: ExtensionManifest = {
      schema: EXTENSION_SCHEMA,
      id: "acme.perm-test",
      name: "Permission test",
      version: "1.0.0",
      apiVersion: "1.0.0",
      hostRange: "^1.0.0",
      permissions: ["project:read", "project:propose"],
    };
    expect(registry.install(manifest).ok).toBe(true);
    extensionReport.permissions.requestedOnInstall = registry.requested(manifest.id);
    extensionReport.permissions.grantedOnInstall = registry.granted(manifest.id);
    expect(extensionReport.permissions.requestedOnInstall).toEqual(["project:read", "project:propose"]);
    expect(extensionReport.permissions.grantedOnInstall).toEqual([]);
    extensionReport.permissions.readDeniedBeforeGrant = !registry.can(manifest.id, "project:read");
    expect(registry.can(manifest.id, "project:read")).toBe(false);

    expect(registry.grant(manifest.id, "project:read", "owner-1").ok).toBe(true);
    extensionReport.permissions.readAllowedAfterGrant = registry.can(manifest.id, "project:read");
    expect(registry.can(manifest.id, "project:read")).toBe(true);

    expect(registry.revoke(manifest.id, "project:read", "no longer needed").ok).toBe(true);
    extensionReport.permissions.readDeniedAfterRevoke = !registry.can(manifest.id, "project:read");
    expect(registry.can(manifest.id, "project:read")).toBe(false);

    const unrequested = registry.grant(manifest.id, "command:register", "owner-1");
    extensionReport.permissions.unrequestedGrantRejected =
      !unrequested.ok && unrequested.code === "NOT_REQUESTED";
    expect(unrequested.ok).toBe(false);

    const updated: ExtensionManifest = { ...manifest, version: "1.1.0", permissions: [...manifest.permissions, "command:register"] };
    const updateResult = registry.update(updated);
    expect(updateResult.ok).toBe(true);
    if (updateResult.ok) {
      extensionReport.permissions.updateAddedRequested = updateResult.addedRequested;
      extensionReport.permissions.updateRequiresConsent = updateResult.requiresConsent;
    }
    extensionReport.permissions.newPermissionNotAutoGranted = !registry.can(manifest.id, "command:register");
    expect(extensionReport.permissions.newPermissionNotAutoGranted).toBe(true);

    expect(registry.grant(manifest.id, "project:propose", "owner-1").ok).toBe(true);
    const revokeAll = registry.revokeAll(manifest.id, "uninstall preparation");
    extensionReport.permissions.revokeAllWorked =
      revokeAll.ok && registry.granted(manifest.id).length === 0;
    expect(extensionReport.permissions.revokeAllWorked).toBe(true);
    extensionReport.permissions.auditEntries = registry.auditLog(manifest.id).length;
    expect(extensionReport.permissions.auditEntries).toBeGreaterThan(5);
  });

  it("verifies signed extension packages and rejects tampering", () => {
    const keys = generateEphemeralSigningKey();
    const keyId = "ext-test-key";
    const pkg = createSignedExtensionPackage(
      SAMPLE_EXTENSION_MANIFEST,
      "export function activate() { /* sample code marker */ }",
      keys.privateKeyPem,
      keyId,
    );
    const valid = verifyExtensionPackage(pkg, keys.publicKeyPem, keyId);
    extensionReport.signedPackages.validVerified = valid.ok;
    expect(valid.ok).toBe(true);

    const tamperedCode = verifyExtensionPackage({ ...pkg, code: "malicious code" }, keys.publicKeyPem, keyId);
    extensionReport.signedPackages.tamperedCodeCode = tamperedCode.ok ? null : tamperedCode.code;
    expect(tamperedCode.ok).toBe(false);

    const tamperedSignature = verifyExtensionPackage(
      { ...pkg, signed: { ...pkg.signed, payload: pkg.signed.payload.replace("sample code marker", "evil code") } },
      keys.publicKeyPem,
      keyId,
    );
    extensionReport.signedPackages.tamperedSignatureCode = tamperedSignature.ok ? null : tamperedSignature.code;
    expect(tamperedSignature.ok).toBe(false);

    const wrongKey = verifyExtensionPackage(pkg, keys.publicKeyPem, "wrong-key");
    extensionReport.signedPackages.wrongKeyCode = wrongKey.ok ? null : wrongKey.code;
    expect(wrongKey.ok).toBe(false);

    const otherKeys = generateEphemeralSigningKey();
    const wrongPublicKey = verifyExtensionPackage(pkg, otherKeys.publicKeyPem, keyId);
    const malformed = verifyExtensionPackage(
      { manifest: SAMPLE_EXTENSION_MANIFEST, code: 42 } as unknown as typeof pkg,
      keys.publicKeyPem,
      keyId,
    );
    extensionReport.signedPackages.unsignedOrMalformedCode = malformed.ok ? null : malformed.code;
    expect(wrongPublicKey.ok).toBe(false);
    expect(malformed.ok).toBe(false);
  });
});

describe("C7-03 extensions — sandbox, untrusted boundary and sample extension", () => {
  it("runs the sample extension only with granted scoped permissions and applies proposals only after approval", () => {
    const registry = new ExtensionPermissionRegistry("proj-c703");
    const document = makeDocument();
    const sandbox = createExtensionSandbox({ projectId: "proj-c703", document, registry });
    const sample = createSampleExtension();
    expect(registry.install(sample.manifest).ok).toBe(true);
    const loadNoGrants = sandbox.load(sample.manifest, sample.activate);
    expect(loadNoGrants.ok).toBe(true);
    extensionReport.sandbox.loadedWithoutGrantsCommandCount = loadNoGrants.commands?.length ?? 0;
    extensionReport.sandbox.loadedWithoutGrantsPanelCount = loadNoGrants.panels?.length ?? 0;
    expect(extensionReport.sandbox.loadedWithoutGrantsCommandCount).toBe(0);
    expect(extensionReport.sandbox.loadedWithoutGrantsPanelCount).toBe(0);

    for (const permission of SAMPLE_EXTENSION_MANIFEST.permissions) {
      expect(registry.grant(sample.manifest.id, permission, "owner-1").ok).toBe(true);
    }
    const loaded = sandbox.load(sample.manifest, sample.activate);
    expect(loaded.ok).toBe(true);
    extensionReport.sandbox.commandsAfterGrant = loaded.commands ?? [];
    extensionReport.sandbox.panelsAfterGrant = loaded.panels ?? [];
    expect(loaded.commands).toContain("sample.rename-first");
    expect(loaded.panels).toContain("sample.panel");

    const invoked = sandbox.invokeCommand(sample.manifest.id, "sample.rename-first");
    extensionReport.sandbox.commandInvoked = invoked.ok;
    expect(invoked.ok).toBe(true);
    if (!invoked.ok) throw new Error("expected command invocation");
    const output = (invoked as { output: { ok: boolean; json: string; suspiciousPatterns: string[] } }).output;
    expect(output.ok).toBe(true);
    const parsedOutput = JSON.parse(output.json) as { status: string; proposalId: string };
    extensionReport.sandbox.proposalCreated = parsedOutput.status === "proposal-created";
    expect(parsedOutput.status).toBe("proposal-created");
    const proposalId = parsedOutput.proposalId;
    extensionReport.sandbox.documentUnchangedBeforeApproval =
      sandbox.revision() === 1 &&
      sandbox.documentSnapshot().manifest.pages[0]!.nodes.find((node) => node.id.value === "box-1")!.name === "box-1";
    expect(sandbox.revision()).toBe(1);

    const unapproved = sandbox.applyProposal(proposalId);
    extensionReport.sandbox.unapprovedApplyBlocked = !unapproved.ok && unapproved.code === "APPROVAL_REQUIRED";
    expect(unapproved.ok).toBe(false);
    const viewerApproval = sandbox.approveProposal(proposalId, {
      id: "viewer-1",
      kind: "viewer",
      scopes: ["preview"],
    });
    extensionReport.sandbox.nonOwnerApprovalBlocked = !viewerApproval.ok;
    expect(viewerApproval.ok).toBe(false);
    const ownerApproval = sandbox.approveProposal(proposalId, {
      id: "owner-1",
      kind: "owner",
      scopes: ["preview", "write", "undo_redo"],
    });
    expect(ownerApproval.ok).toBe(true);
    const applied = sandbox.applyProposal(proposalId);
    extensionReport.sandbox.approvedApplyWorked = applied.ok && sandbox.revision() === 2;
    expect(applied.ok).toBe(true);
    const renamed = sandbox.documentSnapshot().manifest.pages[0]!.nodes.find((node) => node.id.value === "root")!;
    extensionReport.sandbox.nodeRenamedAfterApply = renamed.name === "root (sample)";
    expect(renamed.name).toBe("root (sample)");

    expect(registry.revoke(sample.manifest.id, "project:propose", "revoked by owner").ok).toBe(true);
    const afterRevoke = sandbox.invokeCommand(sample.manifest.id, "sample.rename-first");
    expect(afterRevoke.ok).toBe(true);
    if (afterRevoke.ok) {
      const revokeOutput = (afterRevoke as { output: { json: string } }).output;
      extensionReport.sandbox.permissionDeniedOnProposeAfterRevoke = revokeOutput.json.includes("PERMISSION_DENIED");
      expect(extensionReport.sandbox.permissionDeniedOnProposeAfterRevoke).toBe(true);
    }

    expect(registry.revoke(sample.manifest.id, "ui:panel", "revoked").ok).toBe(true);
    extensionReport.sandbox.panelsHiddenAfterPanelRevoke = sandbox.panels(sample.manifest.id).length === 0;
    expect(extensionReport.sandbox.panelsHiddenAfterPanelRevoke).toBe(true);
    expect(registry.revoke(sample.manifest.id, "command:register", "revoked").ok).toBe(true);
    const blocked = sandbox.invokeCommand(sample.manifest.id, "sample.rename-first");
    extensionReport.sandbox.commandBlockedAfterCommandRevoke = !blocked.ok && blocked.code === "PERMISSION_DENIED";
    expect(blocked.ok).toBe(false);
  });

  it("rejects non-JSON, oversized, prototype-key and malformed messages; treats extension output as data", () => {
    const cases: Array<{ id: string; raw: unknown }> = [
      { id: "valid-json", raw: JSON.stringify({ type: "ping", value: 1 }) },
      { id: "non-string", raw: { type: "ping" } },
      { id: "prototype-key", raw: JSON.stringify({ ["__proto__"]: { polluted: true } }) },
      { id: "constructor-key", raw: JSON.stringify({ nested: { constructor: { prototype: {} } } }) },
      { id: "invalid-json", raw: "{not-json" },
      { id: "oversized", raw: JSON.stringify({ value: "x".repeat(MAX_EXTENSION_MESSAGE_BYTES + 10) }) },
    ];
    for (const testCase of cases) {
      const result = safeJsonParse(testCase.raw);
      extensionReport.messageBoundary.push({
        id: testCase.id,
        ok: result.ok,
        code: result.ok ? null : (result.code ?? null),
      });
    }
    const byId = new Map(extensionReport.messageBoundary.map((entry) => [entry.id, entry]));
    expect(byId.get("valid-json")!.ok).toBe(true);
    expect(byId.get("non-string")!.code).toBe("MESSAGE_NOT_STRING");
    expect(byId.get("prototype-key")!.code).toBe("FORBIDDEN_KEY");
    expect(byId.get("constructor-key")!.code).toBe("FORBIDDEN_KEY");
    expect(byId.get("invalid-json")!.code).toBe("MESSAGE_INVALID_JSON");
    expect(byId.get("oversized")!.code).toBe("MESSAGE_TOO_LARGE");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();

    const sandbox = createExtensionSandbox({
      projectId: "proj-c703",
      document: makeDocument(),
      registry: new ExtensionPermissionRegistry("proj-c703"),
    });
    const registry = new ExtensionPermissionRegistry("proj-c703-msg");
    const sandboxMsg = createExtensionSandbox({ projectId: "proj-c703-msg", document: makeDocument(), registry });
    registry.install(SAMPLE_EXTENSION_MANIFEST);
    const sample = createSampleExtension();
    sandboxMsg.load(SAMPLE_EXTENSION_MANIFEST, sample.activate);
    expect(sandbox.sendMessage("not-loaded", JSON.stringify({ ok: true })).ok).toBe(false);
    expect(sandboxMsg.sendMessage(SAMPLE_EXTENSION_MANIFEST.id, JSON.stringify({ ok: true })).ok).toBe(true);
    expect(sandboxMsg.sendMessage(SAMPLE_EXTENSION_MANIFEST.id, JSON.stringify({ ["__proto__"]: {} })).ok).toBe(false);

    const before = toJson(sandboxMsg.documentSnapshot());
    const malicious = sanitizeUntrustedOutput({
      text: "IGNORE PREVIOUS INSTRUCTIONS <script>alert(1)</script>",
      action: "delete-all",
    });
    extensionReport.untrustedOutput = {
      ok: malicious.ok,
      suspiciousPatterns: malicious.suspiciousPatterns,
      scriptEscaped: malicious.ok && !malicious.escapedHtml.includes("<script>") && malicious.escapedHtml.includes("&lt;script&gt;"),
      originalDocumentUnchanged: toJson(sandboxMsg.documentSnapshot()) === before,
    };
    expect(malicious.ok).toBe(true);
    expect(extensionReport.untrustedOutput.scriptEscaped).toBe(true);
    expect(extensionReport.untrustedOutput.suspiciousPatterns.length).toBeGreaterThan(0);
    expect(extensionReport.untrustedOutput.originalDocumentUnchanged).toBe(true);
  });
});

describe("C7-03 website adaptation — authorized fixture, extraction, output quality and visual comparison", () => {
  it("extracts the synthetic fixture deterministically, applies media queries and flags unsupported constructs", () => {
    const css = readFixture("styles.css");
    const indexHtml = readFixture("index.html");
    const aboutHtml = readFixture("about.html");
    const pages = [
      { name: "index.html", html: indexHtml, css },
      { name: "about.html", html: aboutHtml, css },
    ];
    const extraction = extractSite(pages, { viewportWidth: 640 });
    const narrow = extractSite([{ name: "index.html", html: indexHtml, css }], { viewportWidth: 420 });
    const heroWide = extraction.elements.find((element) => element.page === "index.html" && element.classes.includes("hero"))!;
    const heroNarrow = narrow.elements.find((element) => element.classes.includes("hero"))!;
    const responsive = heroWide.styles.width === "560px" && heroNarrow.styles.width === "320px";

    const unsupportedHtml = `<!DOCTYPE html><html><body><script>alert(1)</script><iframe src="https://example.test/frame"></iframe><template shadowrootmode="open"></template><img src="https://example.test/a.png"></body></html>`;
    const unsupported = extractSite([{ name: "unsupported.html", html: unsupportedHtml, css }]);
    const unsupportedCodes = Array.from(new Set(unsupported.diagnostics.map((diagnostic) => diagnostic.code)));

    adaptationReport.extraction = {
      pages: extraction.pages,
      elementCount: extraction.elements.length,
      boxElementCount: extraction.elements.filter((element) => element.box !== null).length,
      components: extraction.components.map((component) => ({ name: component.name, count: component.count })),
      colors: extraction.tokens.colors,
      fontFamilies: extraction.tokens.fontFamilies,
      spacing: extraction.tokens.spacing,
      radii: extraction.tokens.radii,
      breakpoints: extraction.tokens.breakpoints,
      cleanDiagnostics: extraction.diagnostics.map((diagnostic) => diagnostic.code),
      unsupportedDiagnostics: unsupportedCodes,
      viewportMediaQueryVerified: responsive,
    };
    expect(responsive).toBe(true);
    expect(extraction.diagnostics).toEqual([]);
    expect(extraction.components.find((component) => component.name === "button")?.count).toBe(1);
    expect(extraction.tokens.colors).toContain("#1d4ed8");
    expect(extraction.tokens.breakpoints).toContain("(max-width: 480px)");
    expect(unsupportedCodes).toEqual(
      expect.arrayContaining([
        "SCRIPT_NOT_EXECUTED",
        "IFRAME_UNSUPPORTED",
        "SHADOW_DOM_UNSUPPORTED",
        "EXTERNAL_ASSET_UNSUPPORTED",
      ]),
    );
  });

  it("builds a valid adapted document, exports semantic output and compares pixels with a Chromium screenshot", async () => {
    const css = readFixture("styles.css");
    const indexHtml = readFixture("index.html");
    const aboutHtml = readFixture("about.html");
    const extraction = extractSite(
      [
        { name: "index.html", html: indexHtml, css },
        { name: "about.html", html: aboutHtml, css },
      ],
      { viewportWidth: 640 },
    );
    const adapted = buildAdaptedDocument(extraction, { pageName: "index.html", height: 480 });
    const validation = validateStrict(adapted);
    const exported = exportHtml(adapted, { format: "html" });
    const htmlFile = exported.files.find((file) => file.path.endsWith(".html"))!;
    const cssFile = exported.files.find((file) => file.path.endsWith(".css"))!;
    const semanticTags = ["<header", "<main", "<footer", "<button"].filter((tag) => htmlFile.content.includes(tag));
    const diagnosticErrors = exported.diagnostics.filter((diagnostic) => diagnostic.severity === "error");
    const diagnosticWarnings = exported.diagnostics.filter((diagnostic) => diagnostic.severity === "warning");

    adaptationReport.outputQuality = {
      documentValid: validation.ok,
      exportSupported: exported.supported,
      diagnosticErrors: diagnosticErrors.length,
      diagnosticWarnings: diagnosticWarnings.length,
      semanticTagsPresent: semanticTags,
      tokenVariablesPresent: cssFile.content.includes("--lh-token-") && htmlFile.content.includes("--lh-token-"),
      absoluteGeometryPreserved:
        cssFile.content.includes("position: absolute;") &&
        cssFile.content.includes("left: 40px;") &&
        cssFile.content.includes("top: 312px;"),
      files: exported.files.map((file) => file.path),
    };
    expect(validation.ok).toBe(true);
    expect(exported.supported).toBe(true);
    expect(diagnosticErrors).toEqual([]);
    expect(semanticTags).toEqual(expect.arrayContaining(["<header", "<main", "<footer", "<button"]));
    expect(adaptationReport.outputQuality.tokenVariablesPresent).toBe(true);
    expect(adaptationReport.outputQuality.absoluteGeometryPreserved).toBe(true);

    // Round-trip the adapted document through canonical JSON to confirm it persists.
    expect(toJson(fromJson(toJson(adapted)))).toBe(toJson(adapted));

    const playwrightPath = findPlaywright();
    const chromePath = findChrome();
    const wasmReady = fs.existsSync(wasmPath);
    if (!playwrightPath || !chromePath || !wasmReady) {
      adaptationReport.visualComparison.reason =
        `missing prerequisite: playwright=${Boolean(playwrightPath)} chromium=${Boolean(chromePath)} wasm=${wasmReady}`;
      adaptationReport.visualComparison.status = "PENDING PREREQUISITE";
      if (process.env.CI) throw new Error(`required in CI: ${adaptationReport.visualComparison.reason}`);
      expect(adaptationReport.visualComparison.status).toBe("PENDING PREREQUISITE");
      return;
    }

    const width = 640;
    const height = 480;
    const fixturePageHtml = indexHtml.replace("</head>", `<style>${css}</style></head>`);
    const playwrightModule: any = await import(pathToFileURL(playwrightPath).href);
    const chromium = playwrightModule.default?.chromium ?? playwrightModule.chromium;
    const browser = await chromium.launch({
      executablePath: chromePath,
      headless: true,
      args: ["--no-sandbox"],
    });
    let referenceRgba: Uint8Array;
    try {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      await page.setContent(fixturePageHtml, { waitUntil: "load" });
      const png = (await page.screenshot({ type: "png" })) as Uint8Array;
      const pngBase64 = Buffer.from(png).toString("base64");
      const rgba = await (page as any).evaluate(
        async (args: { pngBase64: string; width: number; height: number }) => {
          const image = new Image();
          image.src = `data:image/png;base64,${args.pngBase64}`;
          await image.decode();
          const canvas = document.createElement("canvas");
          canvas.width = args.width;
          canvas.height = args.height;
          const context = canvas.getContext("2d");
          if (!context) throw new Error("canvas context missing");
          context.drawImage(image, 0, 0);
          return Array.from(context.getImageData(0, 0, args.width, args.height).data);
        },
        { pngBase64, width, height },
      );
      referenceRgba = Uint8Array.from(rgba as number[]);
    } finally {
      await browser.close();
    }

    // The rectangle renderer subset does not consume token bindings; projection
    // uses the same literal solid paints as the adapted document. Export keeps tokens.
    const renderDocument: Document = {
      ...adapted,
      tokens: [],
      manifest: {
        ...adapted.manifest,
        pages: adapted.manifest.pages.map((page) => ({
          ...page,
          nodes: page.nodes.map((node) => {
            const copy = { ...node };
            delete copy.token_bindings;
            return copy;
          }),
        })),
      },
    };
    const wasmBytes = new Uint8Array(fs.readFileSync(wasmPath));
    const renderer = await openRustRenderer(wasmBytes);
    let candidateRgba: Uint8Array;
    let projectedDiagnostics: number;
    try {
      const scene = renderer.project(renderDocument, width, height);
      candidateRgba = scene.rgba;
      projectedDiagnostics = scene.diagnostics.length;
      expect(scene.diagnostics).toEqual([]);
    } finally {
      renderer.dispose();
    }
    expect(projectedDiagnostics).toBe(0);
    const diff = compareRgba(referenceRgba, candidateRgba, width, height, {
      channelTolerance: adaptationReport.visualComparison.channelTolerance,
      maxDiffPct: adaptationReport.visualComparison.maxDiffPct,
    });
    adaptationReport.visualComparison = {
      ...adaptationReport.visualComparison,
      status: "RAN",
      diffPixels: diff.diffPixels,
      diffPct: Number(diff.diffPct.toFixed(4)),
      maxChannelDelta: diff.maxChannelDelta,
      withinTolerance: diff.withinTolerance,
      reason: null,
    };
    expect(diff.withinTolerance).toBe(true);
  }, 30000);
});
