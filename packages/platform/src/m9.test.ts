// M9-01 / M9-02 — V4 acceptance tests for the extensions and website lane.
// M9-01.01 versioned SDK, scoped permissions, forced failures, uninstall, unsupported API.
// M9-02.01 authorized origin allow-list, spacing diff report with element/width/delta.
// Writes docs/production-plan/evidence/{M9-01,M9-02}/v4-evidence.json.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createOwnerActor, toJson, type Document, type Id, type Node } from "@layouthero/core";
import {
  EXTENSION_API_VERSION,
  ExtensionPermissionRegistry,
  SAMPLE_EXTENSION_MANIFEST,
  authorizeSiteUrl,
  compareSiteSpacing,
  createExtensionSandbox,
  createSampleExtension,
  createSignedExtensionPackage,
  extractSite,
  generateEphemeralSigningKey,
  validateExtensionManifest,
  verifyExtensionPackage,
  type ExtensionManifest,
} from "./index";

const repoDir = path.resolve("../..");
// Committed M9-01/M9-02 evidence is regenerated only on request (M9_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.M9_WRITE === "1"
    ? path.join(repoDir, "docs/production-plan/evidence")
    : path.join(os.tmpdir(), "layouthero-m9");
const fixtureDir = path.join(repoDir, "packages/platform/fixtures/authorized-site");

function id(value: string): Id {
  return { value };
}

function makeDocument(title = "M9 fixture"): Document {
  const root: Node = {
    id: id("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [id("box-1")],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 400, height: 300, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 245, g: 245, b: 245, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const box: Node = {
    id: id("box-1"),
    kind: "rect",
    name: "box-1",
    parent_id: id("root"),
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 20, y: 24, width: 120, height: 64, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 29, g: 78, b: 216, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-m9"),
      project_id: id("proj-m9"),
      title,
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

function manifest(overrides: Partial<ExtensionManifest> = {}): ExtensionManifest {
  return {
    schema: "layouthero-extension-v1",
    id: "layouthero.test.extension",
    name: "Test extension",
    version: "1.0.0",
    apiVersion: EXTENSION_API_VERSION,
    hostRange: "^1.0.0",
    permissions: ["project:read", "project:propose", "ui:panel", "command:register"],
    ...overrides,
  };
}

const m901 = {
  task: "M9-01",
  card: "M9-01.01",
  generatedAt: new Date().toISOString(),
  host: { node: process.version, platform: process.platform, arch: process.arch },
  status: "AUTOMATED CONTRACT EVIDENCE ONLY — IN-PROCESS SANDBOX, NO OS-LEVEL ISOLATION",
  sdk: {
    apiVersion: EXTENSION_API_VERSION,
    sampleManifestValid: false,
    signedPackageValid: false,
    tamperedPackageRejected: false,
    unsupportedHostRangeRejected: false,
  },
  scopeLimiting: {
    limitedCommandsBeforeGrant: 0,
    limitedPanelsBeforeGrant: 0,
    limitedInvokeCode: null as string | null,
    fullCommandsAfterGrant: [] as string[],
    fullPanelsAfterGrant: [] as string[],
  },
  forcedFailures: {
    activationFailureCode: null as string | null,
    activationFailureDocumentUnchanged: false,
    commandFailureCode: null as string | null,
    commandFailureDocumentUnchanged: false,
    unsupportedApiCode: null as string | null,
    unsupportedApiDocumentUnchanged: false,
  },
  uninstall: {
    unloadOk: false,
    uninstallOk: false,
    commandsAfterUninstall: 0,
    panelsAfterUninstall: 0,
    sendMessageAfterUninstallCode: null as string | null,
    reloadAfterUninstallCode: null as string | null,
    documentUnchangedAfterAll: false,
    revisionUnchangedAfterAll: false,
  },
  pendingGates: [
    "OS-level process/network/filesystem sandbox and signed distribution channel",
    "extension marketplace/install UI and key custody policy",
    "maintainer C6-08/major-API decisions",
  ],
};

const m902 = {
  task: "M9-02",
  card: "M9-02.01",
  generatedAt: m901.generatedAt,
  host: m901.host,
  status: "AUTOMATED STATIC FIXTURE EVIDENCE ONLY — NO REAL CUSTOMER SITE OR PRIVATE ADAPTER",
  authorization: {
    allowedOriginAccepted: false,
    allowedOrigin: null as string | null,
    outsideOriginCode: null as string | null,
    lookalikeOriginCode: null as string | null,
    invalidUrlCode: null as string | null,
    unsupportedSchemeCode: null as string | null,
  },
  spacingDiff: {
    viewportWidth: 640,
    totalChanges: 0,
    changes: [] as Array<{
      page: string;
      path: string;
      tag: string;
      component: string | null;
      viewportWidth: number;
      property: string;
      before: string;
      after: string;
      deltaPx: number;
      elementWidth: number | null;
    }>,
  },
  pendingGates: [
    "real authorized web implementation and private adapter (outside repo)",
    "deterministic live-browser extraction/visual comparison for the changed page",
    "maintainer authorization for any customer-specific adapter",
  ],
};

afterAll(() => {
  fs.mkdirSync(path.join(evidenceDir, "M9-01"), { recursive: true });
  fs.mkdirSync(path.join(evidenceDir, "M9-02"), { recursive: true });
  fs.writeFileSync(path.join(evidenceDir, "M9-01/v4-evidence.json"), `${JSON.stringify(m901, null, 2)}\n`);
  fs.writeFileSync(path.join(evidenceDir, "M9-02/v4-evidence.json"), `${JSON.stringify(m902, null, 2)}\n`);
});

describe("M9-01.01 versioned SDK, scoped permissions, forced failure and uninstall", () => {
  it("installs, limits scope, survives failures and removes the sample extension without document loss", () => {
    const keys = generateEphemeralSigningKey();
    const keyId = "m9-01-test-key";
    const sampleCheck = validateExtensionManifest(SAMPLE_EXTENSION_MANIFEST);
    m901.sdk.sampleManifestValid = sampleCheck.ok;
    expect(sampleCheck.ok).toBe(true);
    const pkg = createSignedExtensionPackage(SAMPLE_EXTENSION_MANIFEST, "export function activate() {}", keys.privateKeyPem, keyId);
    m901.sdk.signedPackageValid = verifyExtensionPackage(pkg, keys.publicKeyPem, keyId).ok;
    expect(m901.sdk.signedPackageValid).toBe(true);
    const tampered = { ...pkg, code: "export function activate() { /* changed */ }" };
    const tamperedCheck = verifyExtensionPackage(tampered, keys.publicKeyPem, keyId);
    m901.sdk.tamperedPackageRejected = !tamperedCheck.ok && tamperedCheck.code === "CODE_MISMATCH";
    expect(m901.sdk.tamperedPackageRejected).toBe(true);
    const badRange = validateExtensionManifest(manifest({ hostRange: "^2.0.0" }));
    m901.sdk.unsupportedHostRangeRejected =
      !badRange.ok && badRange.diagnostics.some((diagnostic) => diagnostic.code === "INVALID_HOST_RANGE");
    expect(m901.sdk.unsupportedHostRangeRejected).toBe(true);

    const document = makeDocument();
    const originalSnapshot = toJson(document);
    const originalRevision = document.manifest.revision;
    const registry = new ExtensionPermissionRegistry("proj-m9");
    const sample = createSampleExtension();
    const sandbox = createExtensionSandbox({ projectId: "proj-m9", document, registry });
    expect(registry.install(sample.manifest).ok).toBe(true);

    // Limited scope: only project:read is granted; UI/commands stay unavailable.
    expect(registry.grant(sample.manifest.id, "project:read", "owner-1").ok).toBe(true);
    const limitedLoad = sandbox.load(sample.manifest, sample.activate);
    expect(limitedLoad.ok).toBe(true);
    m901.scopeLimiting.limitedCommandsBeforeGrant = sandbox.commands(sample.manifest.id).length;
    m901.scopeLimiting.limitedPanelsBeforeGrant = sandbox.panels(sample.manifest.id).length;
    const limitedInvoke = sandbox.invokeCommand(sample.manifest.id, "sample.rename-first");
    m901.scopeLimiting.limitedInvokeCode = limitedInvoke.ok ? null : limitedInvoke.code;
    expect(m901.scopeLimiting.limitedCommandsBeforeGrant).toBe(0);
    expect(m901.scopeLimiting.limitedPanelsBeforeGrant).toBe(0);
    expect(m901.scopeLimiting.limitedInvokeCode).toBe("PERMISSION_DENIED");

    for (const permission of sample.manifest.permissions) {
      expect(registry.grant(sample.manifest.id, permission, "owner-1").ok).toBe(true);
    }
    const fullLoad = sandbox.load(sample.manifest, sample.activate);
    expect(fullLoad.ok).toBe(true);
    m901.scopeLimiting.fullCommandsAfterGrant = sandbox.commands(sample.manifest.id).map((entry) => entry.id);
    m901.scopeLimiting.fullPanelsAfterGrant = sandbox.panels(sample.manifest.id).map((entry) => entry.id);
    expect(m901.scopeLimiting.fullCommandsAfterGrant).toContain("sample.rename-first");
    expect(m901.scopeLimiting.fullPanelsAfterGrant).toContain("sample.panel");

    // Forced failure 1: activation throws; document is unchanged.
    const brokenManifest = manifest({ id: "layouthero.test.broken", name: "Broken activation" });
    expect(registry.install(brokenManifest).ok).toBe(true);
    for (const permission of brokenManifest.permissions) {
      expect(registry.grant(brokenManifest.id, permission, "owner-1").ok).toBe(true);
    }
    const activationFailure = sandbox.load(brokenManifest, () => {
      throw new Error("simulated activation crash");
    });
    m901.forcedFailures.activationFailureCode = activationFailure.ok ? null : activationFailure.code ?? null;
    m901.forcedFailures.activationFailureDocumentUnchanged = toJson(sandbox.documentSnapshot()) === originalSnapshot;
    expect(m901.forcedFailures.activationFailureCode).toBe("ACTIVATION_FAILED");
    expect(m901.forcedFailures.activationFailureDocumentUnchanged).toBe(true);

    // Forced failure 2: command throws; document and revision stay unchanged.
    const throwingManifest = manifest({ id: "layouthero.test.throwing", name: "Throwing command" });
    expect(registry.install(throwingManifest).ok).toBe(true);
    for (const permission of throwingManifest.permissions) {
      expect(registry.grant(throwingManifest.id, permission, "owner-1").ok).toBe(true);
    }
    const throwingLoad = sandbox.load(throwingManifest, (api) => {
      api.registerCommand({
        id: "boom",
        title: "Boom",
        run() {
          throw new Error("simulated command crash");
        },
      });
    });
    expect(throwingLoad.ok).toBe(true);
    const commandFailure = sandbox.invokeCommand(throwingManifest.id, "boom");
    m901.forcedFailures.commandFailureCode = commandFailure.ok ? null : commandFailure.code;
    m901.forcedFailures.commandFailureDocumentUnchanged =
      toJson(sandbox.documentSnapshot()) === originalSnapshot && sandbox.revision() === originalRevision;
    expect(m901.forcedFailures.commandFailureCode).toBe("COMMAND_FAILED");
    expect(m901.forcedFailures.commandFailureDocumentUnchanged).toBe(true);

    // Forced failure 3: unsupported major API version is rejected; document remains intact.
    const futureManifest = manifest({ id: "layouthero.test.future", apiVersion: "2.0.0" });
    expect(registry.install(futureManifest).ok).toBe(true);
    for (const permission of futureManifest.permissions) {
      expect(registry.grant(futureManifest.id, permission, "owner-1").ok).toBe(true);
    }
    const futureLoad = sandbox.load(futureManifest, () => undefined);
    m901.forcedFailures.unsupportedApiCode = futureLoad.ok ? null : futureLoad.code ?? null;
    m901.forcedFailures.unsupportedApiDocumentUnchanged =
      toJson(sandbox.documentSnapshot()) === originalSnapshot && sandbox.revision() === originalRevision;
    expect(m901.forcedFailures.unsupportedApiCode).toBe("MAJOR_VERSION_UNSUPPORTED");
    expect(m901.forcedFailures.unsupportedApiDocumentUnchanged).toBe(true);

    // Remove: unload and uninstall; no panels, commands or messages remain.
    const unload = sandbox.unload(sample.manifest.id);
    const uninstall = registry.uninstall(sample.manifest.id);
    m901.uninstall.unloadOk = unload.ok;
    m901.uninstall.uninstallOk = uninstall.ok;
    m901.uninstall.commandsAfterUninstall = sandbox.commands(sample.manifest.id).length;
    m901.uninstall.panelsAfterUninstall = sandbox.panels(sample.manifest.id).length;
    const messageAfterUninstall = sandbox.sendMessage(sample.manifest.id, JSON.stringify({ ok: true }));
    m901.uninstall.sendMessageAfterUninstallCode = messageAfterUninstall.ok ? null : messageAfterUninstall.code;
    const reloadAfterUninstall = sandbox.load(sample.manifest, sample.activate);
    m901.uninstall.reloadAfterUninstallCode = reloadAfterUninstall.ok ? null : reloadAfterUninstall.code ?? null;
    m901.uninstall.documentUnchangedAfterAll = toJson(sandbox.documentSnapshot()) === originalSnapshot;
    m901.uninstall.revisionUnchangedAfterAll = sandbox.revision() === originalRevision;
    expect(m901.uninstall.commandsAfterUninstall).toBe(0);
    expect(m901.uninstall.panelsAfterUninstall).toBe(0);
    expect(m901.uninstall.sendMessageAfterUninstallCode).toBe("NOT_INSTALLED");
    expect(m901.uninstall.reloadAfterUninstallCode).toBe("NOT_INSTALLED");
    expect(m901.uninstall.documentUnchangedAfterAll).toBe(true);
    expect(m901.uninstall.revisionUnchangedAfterAll).toBe(true);

    // The owner actor is still valid for the project audit trail.
    expect(createOwnerActor("owner-1").kind).toBe("owner");
  });
});

describe("M9-02.01 authorized origin boundary and 8px spacing diff report", () => {
  it("rejects addresses outside consent and reports element, width and 8px spacing difference", () => {
    const allowed = ["https://authorized.example"];
    const allowedResult = authorizeSiteUrl("https://authorized.example/index.html", allowed);
    m902.authorization.allowedOriginAccepted = allowedResult.ok;
    m902.authorization.allowedOrigin = allowedResult.ok ? allowedResult.origin ?? null : null;
    const outside = authorizeSiteUrl("https://customer.example/page", allowed);
    const lookalike = authorizeSiteUrl("https://authorized.example.evil.test/page", allowed);
    const invalid = authorizeSiteUrl("not a url", allowed);
    const scheme = authorizeSiteUrl("ftp://authorized.example/file", allowed);
    m902.authorization.outsideOriginCode = outside.ok ? null : outside.code ?? null;
    m902.authorization.lookalikeOriginCode = lookalike.ok ? null : lookalike.code ?? null;
    m902.authorization.invalidUrlCode = invalid.ok ? null : invalid.code ?? null;
    m902.authorization.unsupportedSchemeCode = scheme.ok ? null : scheme.code ?? null;
    expect(allowedResult.ok).toBe(true);
    expect(m902.authorization.outsideOriginCode).toBe("OUTSIDE_CONSENT");
    expect(m902.authorization.lookalikeOriginCode).toBe("OUTSIDE_CONSENT");
    expect(m902.authorization.invalidUrlCode).toBe("INVALID_URL");
    expect(m902.authorization.unsupportedSchemeCode).toBe("UNSUPPORTED_SCHEME");

    const indexHtml = fs.readFileSync(path.join(fixtureDir, "index.html"), "utf8");
    const aboutHtml = fs.readFileSync(path.join(fixtureDir, "about.html"), "utf8");
    const baseCss = fs.readFileSync(path.join(fixtureDir, "styles.css"), "utf8");
    const beforeCss = `${baseCss}\n.card {\n  padding: 16px;\n}\n`;
    const afterCss = `${baseCss}\n.card {\n  padding: 24px;\n}\n`;
    const beforePages = [
      { name: "index.html", html: indexHtml, css: beforeCss },
      { name: "about.html", html: aboutHtml, css: beforeCss },
    ];
    const afterPages = [
      { name: "index.html", html: indexHtml, css: afterCss },
      { name: "about.html", html: aboutHtml, css: afterCss },
    ];
    const beforeExtraction = extractSite(beforePages, { viewportWidth: 640 });
    const afterExtraction = extractSite(afterPages, { viewportWidth: 640 });
    const comparison = compareSiteSpacing(beforeExtraction, afterExtraction);
    m902.spacingDiff.viewportWidth = comparison.viewportWidth;
    m902.spacingDiff.totalChanges = comparison.totalChanges;
    m902.spacingDiff.changes = comparison.changes.map((change) => ({ ...change }));
    expect(comparison.totalChanges).toBeGreaterThan(0);
    const change = comparison.changes.find((entry) => entry.path.endsWith("section.card") && entry.property === "padding");
    expect(change).toBeDefined();
    expect(change!.page).toBe("index.html");
    expect(change!.component).toBe("card");
    expect(change!.property).toBe("padding");
    expect(change!.before).toBe("16px");
    expect(change!.after).toBe("24px");
    expect(change!.deltaPx).toBe(8);
    expect(change!.viewportWidth).toBe(640);
    expect(change!.elementWidth).toBe(260);
    expect(comparison.changes.every((entry) => entry.deltaPx === 8 && entry.viewportWidth === 640)).toBe(true);
  });
});
