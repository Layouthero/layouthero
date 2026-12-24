// SE15 — Extension revocation (Odwołanie rozszerzenia) tests.
// Covers:
// - Zakres: version-bound capability scope, Ed25519 signed package + signed revocation list, safe disable.
// - Odbiór: revoke test version, launch/reopen project without plugin, preserve its nodes' data (and undo/redo/export).
// - Próba negatywna: offline mode shows trust-rule age and denies new permissions; tampered/rollback/revoked checks.
import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  createOwnerActor,
  fromJson,
  toJson,
  validateStrict,
  type Document,
  type Id,
  type Node,
} from "@layouthero/core";
import { exportHtml } from "@layouthero/export";
import {
  EXTENSION_REVOCATION_SCHEMA,
  EXTENSION_SCHEMA,
  ExtensionPermissionRegistry,
  createExtensionSandbox,
  createExtensionTrustManager,
  createSignedExtensionPackage,
  createSignedRevocationList,
  generateEphemeralSigningKey,
  validateExtensionRevocationList,
  verifyExtensionPackage,
  verifySignedRevocationList,
  type ExtensionManifest,
  type ExtensionRevocationList,
} from "./index";

function id(value: string): Id {
  return { value };
}

function makeBaseDocument(): Document {
  const root: Node = {
    id: id("root"),
    kind: "frame",
    name: "root",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 800, height: 600, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10_000, 10_000],
    paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  return {
    manifest: {
      format_version: 1,
      document_id: id("doc-se15"),
      project_id: id("proj-se15"),
      title: "SE15 Project",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: id("page-1"), name: "Page 1", nodes: [root], ordered_root_ids: [id("root")] }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function makeManifest(overrides: Partial<ExtensionManifest> = {}): ExtensionManifest {
  return {
    schema: EXTENSION_SCHEMA,
    id: "acme.card-builder",
    name: "Card Builder",
    version: "1.0.0",
    apiVersion: "1.0.0",
    hostRange: "^1.0.0",
    permissions: ["project:read", "project:propose", "ui:panel", "command:register"],
    ...overrides,
  };
}

describe("SE15 — Extension revocation format, trust rules, safe disable and node preservation", () => {
  it("validates revocation list format and verifies signed revocation lists against tampering and rollback", () => {
    const keys = generateEphemeralSigningKey();
    const list: ExtensionRevocationList = {
      schema: EXTENSION_REVOCATION_SCHEMA,
      revision: 2,
      issuedAt: "2026-12-19T10:00:00.000Z",
      maxAgeMs: 24 * 60 * 60 * 1000,
      entries: [
        {
          id: "rev-001",
          extensionId: "acme.card-builder",
          version: "1.0.0",
          reason: "test vulnerability in v1.0.0",
          revokedAt: "2026-12-19T09:55:00.000Z",
          revokedBy: "security-maintainers",
          severity: "critical",
        },
      ],
    };

    expect(validateExtensionRevocationList(list).ok).toBe(true);
    const signed = createSignedRevocationList(list, keys.privateKeyPem, "trust-key-1");
    const verified = verifySignedRevocationList(signed, keys.publicKeyPem, "trust-key-1");
    expect(verified.ok).toBe(true);

    // Tampered payload rejected.
    const tampered = verifySignedRevocationList(
      { ...signed, payload: signed.payload.replace("1.0.0", "9.9.9") },
      keys.publicKeyPem,
      "trust-key-1",
    );
    expect(tampered.ok).toBe(false);

    // Too-broad wildcard without key/digest rejected.
    const badWildcard = validateExtensionRevocationList({
      ...list,
      entries: [
        {
          id: "rev-wild",
          extensionId: "*",
          version: "*",
          reason: "invalid wildcard",
          revokedAt: "2026-12-19T10:00:00.000Z",
          revokedBy: "test",
        },
      ],
    });
    expect(badWildcard.ok).toBe(false);
    if (!badWildcard.ok) {
      expect(badWildcard.diagnostics.some((d) => d.code === "WILDCARD_TOO_BROAD")).toBe(true);
    }

    // Rollback to an older list revision rejected.
    const trustManager = createExtensionTrustManager({ clock: () => Date.parse("2026-12-19T10:05:00.000Z") });
    expect(trustManager.applySignedRevocationList(signed, keys.publicKeyPem, "trust-key-1").ok).toBe(true);
    const olderList: ExtensionRevocationList = { ...list, revision: 1, entries: [] };
    const rollback = trustManager.applyRevocationList(olderList);
    expect(rollback.ok).toBe(false);
    if (!rollback.ok) expect(rollback.code).toBe("REVOCATION_LIST_ROLLBACK");
  });

  it("Odbiór: revokes test version, safely disables plugin, reopens project without plugin and preserves node data", () => {
    let nowMs = Date.parse("2026-12-19T12:00:00.000Z");
    const extKeys = generateEphemeralSigningKey();
    const trustKeys = generateEphemeralSigningKey();
    const extKeyId = "ext-publisher-key-1";
    const trustKeyId = "trust-list-key-1";

    const v1Manifest = makeManifest({ version: "1.0.0" });
    const v1Code = "/* test extension v1.0.0 */";
    const v1Pkg = createSignedExtensionPackage(v1Manifest, v1Code, extKeys.privateKeyPem, extKeyId);

    const trustManager = createExtensionTrustManager({
      online: true,
      maxAgeMs: 24 * 60 * 60 * 1000,
      clock: () => nowMs,
    });
    expect(verifyExtensionPackage(v1Pkg, extKeys.publicKeyPem, extKeyId, { trustManager }).ok).toBe(true);

    const registry = new ExtensionPermissionRegistry("proj-se15", { trustManager, clock: () => nowMs });
    expect(registry.install(v1Manifest, { keyId: extKeyId, packageSha256: v1Pkg.signed.sha256 }).ok).toBe(true);
    for (const perm of v1Manifest.permissions) {
      expect(registry.grant(v1Manifest.id, perm, "owner-1").ok).toBe(true);
    }

    const sandbox = createExtensionSandbox({ projectId: "proj-se15", document: makeBaseDocument(), registry });
    const loadV1 = sandbox.load(
      v1Manifest,
      (api) => {
        api.addPanel({ id: "card-panel", title: "Card Builder" });
        api.registerCommand({
          id: "card.insert",
          title: "Insert card node",
          run() {
            return api.proposeOperations(
              [
                {
                  kind: "CreateNode",
                  page_id: id("page-1"),
                  node: {
                    id: id("plugin-card-1"),
                    kind: "frame",
                    name: "Pricing Card (Plugin)",
                    parent_id: id("root"),
                    children: [],
                    visible: true,
                    locked: false,
                    geometry: { x: 40, y: 48, width: 280, height: 160, rotation: 0 },
                    layout: { kind: "none" },
                    size_mode: ["fixed", "fixed"],
                    min: [0, 0],
                    max: [10_000, 10_000],
                    paint: { kind: "solid", r: 30, g: 64, b: 175, a: 255 },
                    asset_ref: null,
                    component_ref: null,
                    overrides: {
                      "ext:acme.card-builder": {
                        version: "1.0.0",
                        template: "pricing-tier",
                        columns: 3,
                      },
                    },
                    semantic_role: "extension-card",
                  },
                },
              ],
              "Create pricing card node from plugin v1.0.0",
            );
          },
        });
      },
      { keyId: extKeyId, packageSha256: v1Pkg.signed.sha256 },
    );
    expect(loadV1.ok).toBe(true);

    // Extension creates a node with plugin-authored data and owner approves/applies it.
    const cmd1 = sandbox.invokeCommand(v1Manifest.id, "card.insert");
    expect(cmd1.ok).toBe(true);
    if (!cmd1.ok) throw new Error("expected command success");
    const proposal1 = JSON.parse(cmd1.output.json) as { proposalId: string };
    const owner = createOwnerActor("owner-1");
    expect(sandbox.approveProposal(proposal1.proposalId, owner).ok).toBe(true);
    expect(sandbox.applyProposal(proposal1.proposalId).ok).toBe(true);
    expect(sandbox.revision()).toBe(2);

    // Extension creates a second proposal that stays pending when revocation happens.
    const cmd2 = sandbox.invokeCommand(v1Manifest.id, "card.insert");
    expect(cmd2.ok).toBe(true);
    if (!cmd2.ok) throw new Error("expected second command success");
    const pendingProposalId = (JSON.parse(cmd2.output.json) as { proposalId: string }).proposalId;

    // Revoke version 1.0.0 via signed revocation list.
    nowMs += 5 * 60 * 1000;
    const revList: ExtensionRevocationList = {
      schema: EXTENSION_REVOCATION_SCHEMA,
      revision: 1,
      issuedAt: new Date(nowMs).toISOString(),
      entries: [
        {
          id: "rev-v1",
          extensionId: v1Manifest.id,
          version: "1.0.0",
          reason: "test version 1.0.0 withdrawn",
          revokedAt: new Date(nowMs).toISOString(),
          revokedBy: "maintainer-1",
          severity: "critical",
        },
      ],
    };
    const signedRevList = createSignedRevocationList(revList, trustKeys.privateKeyPem, trustKeyId);
    const applyRev = registry.applySignedRevocationList(signedRevList, trustKeys.publicKeyPem, trustKeyId);
    expect(applyRev.ok).toBe(true);

    // Safe disable enforcement: sweep disables loaded v1.0.0 and cancels unapplied pending proposals.
    const enforced = sandbox.enforceRevocations();
    expect(enforced.disabled.length).toBe(1);
    expect(enforced.disabled[0]!.extensionId).toBe(v1Manifest.id);
    expect(enforced.disabled[0]!.cancelledProposalIds).toContain(pendingProposalId);

    // Use-time enforcement blocks commands, messages, panels, and pending proposal application.
    expect(sandbox.panels(v1Manifest.id)).toEqual([]);
    expect(sandbox.commands(v1Manifest.id)).toEqual([]);
    const invokeAfter = sandbox.invokeCommand(v1Manifest.id, "card.insert");
    expect(invokeAfter.ok).toBe(false);
    if (!invokeAfter.ok) expect(invokeAfter.code).toBe("VERSION_REVOKED");

    const msgAfter = sandbox.sendMessage(v1Manifest.id, JSON.stringify({ ping: 1 }));
    expect(msgAfter.ok).toBe(false);
    if (!msgAfter.ok) expect(msgAfter.code).toBe("VERSION_REVOKED");

    const applyPending = sandbox.applyProposal(pendingProposalId);
    expect(applyPending.ok).toBe(false);
    if (!applyPending.ok) expect(applyPending.code).toBe("VERSION_REVOKED");

    // User-visible state and audit trail reflect safe disable.
    const state = sandbox.extensionState(v1Manifest.id);
    expect(state).not.toBeNull();
    expect(state!.status).toBe("disabled-version-revoked");
    expect(state!.revoked).toBe(true);
    expect(state!.loaded).toBe(false);
    expect(state!.grantedPermissions).toEqual([]);
    expect(state!.revocationReason).toBe("test version 1.0.0 withdrawn");
    expect(state!.notice).toContain("Disabled safely");

    const auditActions = registry.auditLog(v1Manifest.id).map((entry) => entry.action);
    expect(auditActions).toContain("safe_disable");

    // Package verification and load-time checks block v1.0.0, while v1.0.1 remains allowed.
    const pkgCheckRevoked = verifyExtensionPackage(v1Pkg, extKeys.publicKeyPem, extKeyId, { trustManager });
    expect(pkgCheckRevoked.ok).toBe(false);
    if (!pkgCheckRevoked.ok) expect(pkgCheckRevoked.code).toBe("VERSION_REVOKED");

    const v101Manifest = makeManifest({ version: "1.0.1" });
    const v101Pkg = createSignedExtensionPackage(v101Manifest, "/* patched v1.0.1 */", extKeys.privateKeyPem, extKeyId);
    expect(verifyExtensionPackage(v101Pkg, extKeys.publicKeyPem, extKeyId, { trustManager }).ok).toBe(true);

    // Serialize and reopen project in a fresh runtime WITHOUT the plugin loaded.
    const savedJson = toJson(sandbox.documentSnapshot());
    const reopenedDoc = fromJson(savedJson);
    expect(validateStrict(reopenedDoc).ok).toBe(true);

    // Fresh registry with the same trust list rejects reinstalling/loading the revoked test version.
    const freshRegistry = new ExtensionPermissionRegistry("proj-se15", { trustManager, clock: () => nowMs });
    const reinstallRevoked = freshRegistry.install(v1Manifest);
    expect(reinstallRevoked.ok).toBe(false);
    if (!reinstallRevoked.ok) expect(reinstallRevoked.code).toBe("VERSION_REVOKED");
    expect(freshRegistry.auditLog(v1Manifest.id).some((e) => e.action === "install" && e.result === "denied")).toBe(
      true,
    );

    // Project runs without the plugin and preserves all data on the plugin-created node.
    const reopenedStore = new DocumentStore({ document: reopenedDoc });
    const preservedNode = reopenedStore
      .getDocument()
      .manifest.pages[0]!.nodes.find((n) => n.id.value === "plugin-card-1");
    expect(preservedNode).toBeDefined();
    expect(preservedNode!.name).toBe("Pricing Card (Plugin)");
    expect(preservedNode!.geometry).toEqual({ x: 40, y: 48, width: 280, height: 160, rotation: 0 });
    expect(preservedNode!.semantic_role).toBe("extension-card");
    expect(preservedNode!.overrides).toEqual({
      "ext:acme.card-builder": {
        version: "1.0.0",
        template: "pricing-tier",
        columns: 3,
      },
    });

    // Owner can edit, undo, redo, and export the reopened project without the plugin.
    const moveRes = reopenedStore.applyBatch(
      {
        expected_revision: reopenedStore.getRevision(),
        operations: [{ kind: "UpdateNode", id: id("plugin-card-1"), patch: { geometry: { x: 80, y: 60, width: 280, height: 160, rotation: 0 } } }],
      },
      owner,
    );
    expect(moveRes.ok).toBe(true);
    expect(reopenedStore.undo({ actor: owner }).ok).toBe(true);
    expect(reopenedStore.redo({ actor: owner }).ok).toBe(true);
    expect(
      reopenedStore
        .getDocument()
        .manifest.pages[0]!.nodes.find((n) => n.id.value === "plugin-card-1")!.overrides,
    ).toEqual({
      "ext:acme.card-builder": {
        version: "1.0.0",
        template: "pricing-tier",
        columns: 3,
      },
    });
    const htmlExport = exportHtml(reopenedStore.getDocument(), { format: "html" });
    expect(htmlExport.supported).toBe(true);
    expect(htmlExport.files.some((f) => f.path.endsWith(".html"))).toBe(true);
  });

  it("enforces keyId and packageSha256 revocations and immediate load-time rejection", () => {
    const nowMs = Date.parse("2026-12-19T14:00:00.000Z");
    const keys = generateEphemeralSigningKey();
    const compromisedKeyId = "compromised-key-99";
    const manifestA = makeManifest({ id: "acme.ext-a", version: "1.0.0" });
    const manifestB = makeManifest({ id: "acme.ext-b", version: "2.1.0" });
    const pkgA = createSignedExtensionPackage(manifestA, "code-a", keys.privateKeyPem, compromisedKeyId);
    const pkgB = createSignedExtensionPackage(manifestB, "code-b", keys.privateKeyPem, "clean-key-1");

    const trustManager = createExtensionTrustManager({
      clock: () => nowMs,
      initialList: {
        schema: EXTENSION_REVOCATION_SCHEMA,
        revision: 1,
        issuedAt: new Date(nowMs).toISOString(),
        entries: [
          {
            id: "rev-key",
            extensionId: "*",
            version: "*",
            keyId: compromisedKeyId,
            reason: "publisher signing key compromised",
            revokedAt: new Date(nowMs).toISOString(),
            revokedBy: "security-team",
          },
          {
            id: "rev-sha",
            extensionId: manifestB.id,
            version: manifestB.version,
            packageSha256: pkgB.signed.sha256,
            reason: "bad build artifact",
            revokedAt: new Date(nowMs).toISOString(),
            revokedBy: "security-team",
          },
        ],
      },
    });

    const resA = verifyExtensionPackage(pkgA, keys.publicKeyPem, compromisedKeyId, { trustManager });
    expect(resA.ok).toBe(false);
    if (!resA.ok) expect(resA.code).toBe("KEY_REVOKED");

    const resB = verifyExtensionPackage(pkgB, keys.publicKeyPem, "clean-key-1", { trustManager });
    expect(resB.ok).toBe(false);
    if (!resB.ok) expect(resB.code).toBe("PACKAGE_REVOKED");

    // Local manual revokeVersion also blocks load-time if installed prior to revocation.
    const localTrust = createExtensionTrustManager({ clock: () => nowMs });
    const registry = new ExtensionPermissionRegistry("proj-local-rev", { trustManager: localTrust, clock: () => nowMs });
    expect(registry.install(manifestA).ok).toBe(true);
    expect(registry.grant(manifestA.id, "project:read", "owner-1").ok).toBe(true);
    const sandbox = createExtensionSandbox({ projectId: "proj-local-rev", document: makeBaseDocument(), registry });
    const rev = registry.revokeVersion(manifestA.id, "1.0.0", "user disabled broken version", "owner-1");
    expect(rev.ok).toBe(true);
    if (rev.ok) expect(rev.disabledExtensions).toContain(manifestA.id);

    const loadBlocked = sandbox.load(manifestA, () => undefined);
    expect(loadBlocked.ok).toBe(false);
    expect(loadBlocked.code).toBe("VERSION_REVOKED");

    // Automatic use-time enforcement when revocation happens while extension is active (without calling enforceRevocations).
    const manifestC = makeManifest({ id: "acme.ext-c", version: "1.0.0" });
    expect(registry.install(manifestC).ok).toBe(true);
    for (const perm of manifestC.permissions) {
      expect(registry.grant(manifestC.id, perm, "owner-1").ok).toBe(true);
    }
    expect(
      sandbox.load(manifestC, (api) => {
        api.registerCommand({ id: "c.ping", title: "Ping", run: () => ({ ok: true }) });
      }).ok,
    ).toBe(true);
    expect(sandbox.invokeCommand(manifestC.id, "c.ping").ok).toBe(true);
    expect(registry.revokeVersion(manifestC.id, "1.0.0", "immediate use-time revoke", "owner-1").ok).toBe(true);
    const autoDisabled = sandbox.invokeCommand(manifestC.id, "c.ping");
    expect(autoDisabled.ok).toBe(false);
    if (!autoDisabled.ok) expect(autoDisabled.code).toBe("VERSION_REVOKED");
    expect(sandbox.commands(manifestC.id)).toEqual([]);
    expect(sandbox.extensionState(manifestC.id)!.status).toBe("disabled-version-revoked");
  });

  it("Próba negatywna: revoked extension holding a retained API handle cannot act and the document is unchanged", () => {
    let nowMs = Date.parse("2026-12-19T16:00:00.000Z");
    const manifest = makeManifest({ id: "acme.revoked-actor", version: "2.0.0" });
    const trustManager = createExtensionTrustManager({ clock: () => nowMs });
    const registry = new ExtensionPermissionRegistry("proj-se15", { trustManager, clock: () => nowMs });
    expect(registry.install(manifest).ok).toBe(true);
    for (const perm of manifest.permissions) expect(registry.grant(manifest.id, perm, "owner-1").ok).toBe(true);

    const sandbox = createExtensionSandbox({ projectId: "proj-se15", document: makeBaseDocument(), registry });
    let retained: Parameters<Parameters<typeof sandbox.load>[1]>[0] | null = null;
    expect(
      sandbox.load(manifest, (api) => {
        retained = api;
      }).ok,
    ).toBe(true);
    expect(retained).not.toBeNull();
    const api = retained!;
    expect(api.readProject().ok).toBe(true);

    const before = toJson(sandbox.documentSnapshot());
    const revisionBefore = sandbox.revision();

    nowMs += 60_000;
    expect(registry.revokeVersion(manifest.id, manifest.version, "test version withdrawn").ok).toBe(true);

    const read = api.readProject();
    expect(read.ok).toBe(false);
    if (!read.ok) expect(read.code).toBe("VERSION_REVOKED");

    const propose = api.proposeOperations(
      [{ kind: "UpdateNode", id: id("root"), patch: { name: "hijacked" } }],
      "attempt after revocation",
    );
    expect(propose.ok).toBe(false);
    if (!propose.ok) expect(propose.code).toBe("VERSION_REVOKED");

    const panel = api.addPanel({ id: "late", title: "Late" });
    expect(panel.ok).toBe(false);
    const cmd = api.registerCommand({ id: "late.cmd", title: "Late", run: () => ({ ok: true }) as never });
    expect(cmd.ok).toBe(false);

    expect(sandbox.revision()).toBe(revisionBefore);
    expect(toJson(sandbox.documentSnapshot())).toBe(before);
  });

  it("Próba negatywna: offline mode displays trust-rule age and denies new permissions while keeping existing read-only access", () => {
    const t0 = Date.parse("2026-12-19T00:00:00.000Z");
    let nowMs = t0;
    const trustKeys = generateEphemeralSigningKey();
    const trustKeyId = "trust-key-offline-test";

    const trustManager = createExtensionTrustManager({
      online: true,
      maxAgeMs: 24 * 60 * 60 * 1000, // 24h freshness window
      clock: () => nowMs,
    });
    const registry = new ExtensionPermissionRegistry("proj-offline", {
      trustManager,
      clock: () => nowMs,
    });

    const manifest = makeManifest({
      id: "acme.offline-test",
      version: "1.2.0",
      permissions: ["project:read", "project:propose"],
    });
    expect(registry.install(manifest).ok).toBe(true);
    expect(registry.grant(manifest.id, "project:read", "owner-1").ok).toBe(true);

    const sandbox = createExtensionSandbox({ projectId: "proj-offline", document: makeBaseDocument(), registry });
    expect(
      sandbox.load(manifest, (api) => {
        // Only project:read is granted; readProject works.
        expect(api.readProject().ok).toBe(true);
      }).ok,
    ).toBe(true);

    // Drop network connection and advance time by 36 hours (trust rules become stale).
    registry.setOnline(false);
    nowMs += 36 * 60 * 60 * 1000;

    const trustStatus = sandbox.trustStatus();
    expect(trustStatus.online).toBe(false);
    expect(trustStatus.rulesAgeMs).toBe(36 * 60 * 60 * 1000);
    expect(trustStatus.rulesAgeHuman).toBe("1d 12h");
    expect(trustStatus.stale).toBe(true);
    expect(trustStatus.newPermissionsAllowed).toBe(false);
    expect(trustStatus.blockedCode).toBe("OFFLINE_TRUST_CHECK_REQUIRED");
    expect(trustStatus.summary).toContain("Offline");
    expect(trustStatus.summary).toContain("1d 12h");

    // User-visible extension state exposes trust-rule age and why new permissions are denied.
    const extState = sandbox.extensionState(manifest.id)!;
    expect(extState.online).toBe(false);
    expect(extState.trustRulesAgeMs).toBe(36 * 60 * 60 * 1000);
    expect(extState.trustRulesAgeHuman).toBe("1d 12h");
    expect(extState.trustRulesStale).toBe(true);
    expect(extState.canGrantNewPermissions).toBe(false);
    expect(extState.newPermissionsBlockedReason).toContain("1d 12h");

    // Existing non-revoked permission continues working offline.
    expect(registry.can(manifest.id, "project:read")).toBe(true);

    // Attempting to grant a NEW permission while offline is DENIED.
    const grantOffline = registry.grant(manifest.id, "project:propose", "owner-1");
    expect(grantOffline.ok).toBe(false);
    if (!grantOffline.ok) {
      expect(grantOffline.code).toBe("OFFLINE_TRUST_CHECK_REQUIRED");
      expect(grantOffline.reason).toContain("1d 12h");
    }
    expect(registry.can(manifest.id, "project:propose")).toBe(false);

    // Updating the extension to request command:register and trying to grant it offline is also DENIED.
    const updatedManifest = makeManifest({
      id: "acme.offline-test",
      version: "1.3.0",
      permissions: ["project:read", "project:propose", "command:register"],
    });
    const updateRes = registry.update(updatedManifest);
    expect(updateRes.ok).toBe(true);
    if (updateRes.ok) expect(updateRes.requiresConsent).toBe(true);
    const grantNewAfterUpdate = registry.grant(manifest.id, "command:register", "owner-1");
    expect(grantNewAfterUpdate.ok).toBe(false);
    if (!grantNewAfterUpdate.ok) {
      expect(grantNewAfterUpdate.code).toBe("OFFLINE_TRUST_CHECK_REQUIRED");
    }

    // Audit log records the denied offline permission grant attempts with trust-rule age.
    const deniedAudits = registry.auditLog(manifest.id).filter((e) => e.result === "denied");
    expect(deniedAudits.length).toBeGreaterThanOrEqual(2);
    expect(deniedAudits.some((e) => e.action === "grant:project:propose" && e.detail.includes("1d 12h"))).toBe(true);

    // Even when online, stale unrefreshed trust rules block new grants until refreshed.
    registry.setOnline(true);
    const grantStaleOnline = registry.grant(manifest.id, "project:propose", "owner-1");
    expect(grantStaleOnline.ok).toBe(false);
    if (!grantStaleOnline.ok) {
      expect(grantStaleOnline.code).toBe("TRUST_RULES_STALE");
    }

    // Refreshing signed trust rules resets age to 0s and allows granting new permissions again.
    const refreshedList: ExtensionRevocationList = {
      schema: EXTENSION_REVOCATION_SCHEMA,
      revision: 1,
      issuedAt: new Date(nowMs).toISOString(),
      entries: [],
    };
    const signedRefresh = createSignedRevocationList(refreshedList, trustKeys.privateKeyPem, trustKeyId);
    expect(registry.applySignedRevocationList(signedRefresh, trustKeys.publicKeyPem, trustKeyId).ok).toBe(true);

    const refreshedStatus = sandbox.trustStatus();
    expect(refreshedStatus.rulesAgeMs).toBe(0);
    expect(refreshedStatus.rulesAgeHuman).toBe("0s");
    expect(refreshedStatus.stale).toBe(false);
    expect(refreshedStatus.newPermissionsAllowed).toBe(true);
    expect(registry.grant(manifest.id, "project:propose", "owner-1").ok).toBe(true);
  });
});
