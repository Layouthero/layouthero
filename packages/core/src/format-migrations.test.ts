import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  canonicalJson,
  computeRequiredFeatures,
  decodeArchiveBytes,
  fromJson,
  migrateWithBackup,
  packArchive,
  parseDocumentJson,
  sha256Hex,
  toJson,
  unpackArchive,
  unpackArchiveBytes,
  validate,
  validateStrict,
  type AssetManifest,
  type Document,
} from "./index";

const fixturesDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "__fixtures__");
const readFixture = (name: string): Uint8Array =>
  new Uint8Array(fs.readFileSync(path.join(fixturesDir, name)));

function sha256Bytes(bytes: Uint8Array): string {
  return crypto.createHash("sha256").update(Buffer.from(bytes)).digest("hex");
}

function maybeWriteEvidence(envName: string, data: unknown): void {
  const target = process.env[envName];
  if (!target) return;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(data, null, 2)}\n`);
}

interface MatrixRow {
  fixture: string;
  sha256: string;
  bytes: number;
  ok: boolean;
  migrated: boolean | undefined;
  steps: string[] | undefined;
  archiveVersion: number | undefined;
  formatVersion: number | undefined;
  documentRevision: number | undefined;
  canonicalDocumentSha256: string | undefined;
}

async function runMatrix(): Promise<{ rows: MatrixRow[]; errors: string[] }> {
  const fixtures = [
    "archive-v0-doc-v0.lhproj",
    "archive-v0-doc-v1.lhproj",
    "archive-v1-doc-v0.lhproj",
    "archive-v1-doc-v1.lhproj",
  ];
  const rows: MatrixRow[] = [];
  const errors: string[] = [];
  for (const fixture of fixtures) {
    const bytes = readFixture(fixture);
    const result = await unpackArchiveBytes(bytes);
    if (!result.ok || !result.archive) {
      errors.push(`${fixture}: ${result.errors.join("; ")}`);
      rows.push({
        fixture,
        sha256: sha256Bytes(bytes),
        bytes: bytes.length,
        ok: false,
        migrated: result.migrated,
        steps: result.migrations,
        archiveVersion: undefined,
        formatVersion: undefined,
        documentRevision: undefined,
        canonicalDocumentSha256: undefined,
      });
      continue;
    }
    const document = result.archive.document as Document;
    const canonical = toJson(document);
    rows.push({
      fixture,
      sha256: sha256Bytes(bytes),
      bytes: bytes.length,
      ok: true,
      migrated: result.migrated,
      steps: result.migrations,
      archiveVersion: result.archive.manifest.archive_version,
      formatVersion: document.manifest.format_version,
      documentRevision: document.manifest.revision,
      canonicalDocumentSha256: await sha256Hex(canonical),
    });
  }
  return { rows, errors };
}

describe("RS08 format migrations", () => {
  it("migrates the oldest fixture to the current version and every supported version to identical content", async () => {
    const matrix = await runMatrix();
    expect(matrix.errors).toEqual([]);
    expect(matrix.rows.map((row) => row.fixture)).toEqual([
      "archive-v0-doc-v0.lhproj",
      "archive-v0-doc-v1.lhproj",
      "archive-v1-doc-v0.lhproj",
      "archive-v1-doc-v1.lhproj",
    ]);
    const byFixture = new Map(matrix.rows.map((row) => [row.fixture, row]));

    const oldest = byFixture.get("archive-v0-doc-v0.lhproj")!;
    expect(oldest.ok).toBe(true);
    expect(oldest.migrated).toBe(true);
    expect(oldest.steps).toEqual(["archive:verify-v0", "document:0->1", "archive:0->1"]);
    expect(oldest.archiveVersion).toBe(1);
    expect(oldest.formatVersion).toBe(1);
    expect(oldest.documentRevision).toBe(2);

    expect(byFixture.get("archive-v0-doc-v1.lhproj")!.steps).toEqual([
      "archive:verify-v0",
      "archive:0->1",
    ]);
    expect(byFixture.get("archive-v1-doc-v0.lhproj")!.steps).toEqual([
      "archive:verify-v1",
      "document:0->1",
      "archive:recompute-v1-manifest",
    ]);
    const current = byFixture.get("archive-v1-doc-v1.lhproj")!;
    expect(current.migrated).toBe(false);
    expect(current.steps).toEqual([]);

    // Every supported package migrates to the exact same canonical document.
    const canonicalDigests = new Set(matrix.rows.map((row) => row.canonicalDocumentSha256));
    expect(canonicalDigests.size).toBe(1);
    expect(matrix.rows.every((row) => row.archiveVersion === 1 && row.formatVersion === 1)).toBe(true);

    // The migrated v0 document passes strict validation and keeps its asset reference.
    const migrated = await unpackArchiveBytes(readFixture("archive-v0-doc-v0.lhproj"));
    expect(migrated.ok).toBe(true);
    if (!migrated.ok || !migrated.archive) return;
    const document = migrated.archive.document as Document;
    const strict = validateStrict(document);
    expect(strict.ok).toBe(true);
    expect(document.manifest.pages[0]!.nodes[0]!.asset_ref).toBe(
      migrated.archive.manifest.dependencies!.assets[0],
    );
    expect(Object.keys(migrated.archive.assets)).toHaveLength(1);
    expect(migrated.archive.manifest.required_features).toContain("document.format.1");

    maybeWriteEvidence("RS08_MATRIX_PATH", {
      generatedAt: new Date().toISOString(),
      rows: matrix.rows,
      canonicalDigestMatches: canonicalDigests.size === 1,
    });
  });

  it("second import of the same or already-current content does not change content", async () => {
    const oldestBytes = readFixture("archive-v0-doc-v0.lhproj");
    const first = await unpackArchiveBytes(oldestBytes);
    const second = await unpackArchiveBytes(oldestBytes);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok || !first.archive || !second.archive) return;
    expect(toJson(first.archive.document as Document)).toBe(
      toJson(second.archive.document as Document),
    );
    expect(canonicalJson(first.archive.manifest as AssetManifest)).toBe(
      canonicalJson(second.archive.manifest as AssetManifest),
    );

    // Re-exporting the migrated result creates a current package; importing it is a no-op.
    const assets = { ...first.archive.assets };
    const manifestAssets: AssetManifest["assets"] = {};
    for (const [sha, entry] of Object.entries(first.archive.manifest.assets)) {
      manifestAssets[sha] = { ...entry };
    }
    const repacked = await packArchive({
      document: first.archive.document,
      assets,
      manifest: { assets: manifestAssets },
    });
    expect(repacked.ok).toBe(true);
    if (!repacked.ok || !repacked.bytes) return;
    const third = await unpackArchiveBytes(repacked.bytes);
    expect(third.ok).toBe(true);
    if (!third.ok || !third.archive) return;
    expect(third.migrated).toBe(false);
    expect(third.migrations).toEqual([]);
    expect(toJson(third.archive.document as Document)).toBe(
      toJson(first.archive.document as Document),
    );

    // A v0 document object migrates once; migrating the result again is a no-op.
    const migratedRaw = first.archive.document;
    const again = migrateWithBackup(migratedRaw as Document);
    expect(again.ok).toBe(true);
    if (again.ok) {
      expect(again.value.migrated).toBe(false);
      expect(again.value.backup).toBeNull();
      expect(toJson(again.value.document)).toBe(toJson(migratedRaw as Document));
    }
  });

  it("interruption at every migration step leaves original bytes and entries unchanged", async () => {
    const fixtures = [
      {
        fixture: "archive-v0-doc-v0.lhproj",
        steps: ["archive:verify-v0", "document:0->1", "archive:0->1"],
      },
      {
        fixture: "archive-v0-doc-v1.lhproj",
        steps: ["archive:verify-v0", "archive:0->1"],
      },
      {
        fixture: "archive-v1-doc-v0.lhproj",
        steps: ["archive:verify-v1", "document:0->1", "archive:recompute-v1-manifest"],
      },
    ];
    const interruptionRows: Array<{
      fixture: string;
      hook: "before" | "after";
      stepIndex: number;
      step: string;
      preserved: boolean;
      completedSteps: string[];
    }> = [];

    for (const { fixture, steps } of fixtures) {
      const originalBytes = readFixture(fixture);
      const snapshot = Buffer.from(originalBytes);
      const decoded = decodeArchiveBytes(originalBytes);
      expect(decoded.ok).toBe(true);
      if (!decoded.ok) continue;
      const entrySnapshots = decoded.entries.map((entry) => ({
        name: entry.name,
        data: Buffer.from(entry.data),
      }));
      const originalDigest = sha256Bytes(originalBytes);

      for (const hook of ["before", "after"] as const) {
        for (let index = 0; index < steps.length; index += 1) {
          const entries = decoded.entries.map((entry) => ({
            name: entry.name,
            data: entry.data.slice(),
          }));
          const bytesCopy = originalBytes.slice();
          const result = await unpackArchiveBytes(bytesCopy, {
            onBeforeStep: (step, stepIndex) => {
              if (hook === "before" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
            onAfterStep: (step, stepIndex) => {
              if (hook === "after" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
          });
          expect(result.ok).toBe(false);
          expect(result.errors.some((message) => message.includes("interrupted"))).toBe(true);
          const expectedCompleted = hook === "before" ? steps.slice(0, index) : steps.slice(0, index + 1);
          expect(result.migrations).toEqual(expectedCompleted);

          // Original byte array passed by the caller is unchanged bit-for-bit.
          expect(sha256Bytes(bytesCopy)).toBe(originalDigest);
          expect(Buffer.from(bytesCopy).equals(snapshot)).toBe(true);
          // Fixture on disk is unchanged too.
          expect(sha256Bytes(readFixture(fixture))).toBe(originalDigest);

          // Entry inputs passed to unpackArchive are never mutated by a failed migration.
          const failedUnpack = await unpackArchive(entries, {
            onBeforeStep: (step, stepIndex) => {
              if (hook === "before" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
            onAfterStep: (step, stepIndex) => {
              if (hook === "after" && stepIndex === index) {
                throw new Error(`injected ${hook} ${step} #${stepIndex}`);
              }
            },
          });
          expect(failedUnpack.ok).toBe(false);
          expect(entries.map((entry) => entry.name)).toEqual(
            entrySnapshots.map((entry) => entry.name),
          );
          for (let i = 0; i < entries.length; i += 1) {
            expect(
              Buffer.from(entries[i]!.data).equals(entrySnapshots[i]!.data),
            ).toBe(true);
          }
          interruptionRows.push({
            fixture,
            hook,
            stepIndex: index,
            step: steps[index]!,
            preserved: true,
            completedSteps: expectedCompleted,
          });
        }
      }
    }
    expect(interruptionRows.length).toBe(16);
    maybeWriteEvidence("RS08_INTERRUPT_PATH", {
      generatedAt: new Date().toISOString(),
      rows: interruptionRows,
    });
  });
});

describe("RS09 newer format handling", () => {
  it("refuses a future archive with a preserve-original update notice and no deserialization", async () => {
    const bytes = readFixture("archive-v2-doc-v2.lhproj");
    const snapshot = Buffer.from(bytes);
    const result = await unpackArchiveBytes(bytes);
    expect(result.ok).toBe(false);
    expect(result.newerFormat).toBeDefined();
    if (!result.newerFormat) return;
    expect(result.newerFormat.newerFormat).toBe(true);
    expect(result.newerFormat.preserveOriginal).toBe(true);
    expect(result.newerFormat.updateRequired).toBe(true);
    expect(result.newerFormat.downgrade).toBe("forbidden");
    expect(result.newerFormat.detected.archiveVersion).toBe(2);
    expect(result.newerFormat.detected.formatVersion).toBe(2);
    expect(result.newerFormat.detected.requiredFeatures).toEqual([
      "document.format.2",
      "future-layers-v2",
    ]);
    expect(result.newerFormat.unsupportedFeatures).toEqual([
      "document.format.2",
      "future-layers-v2",
    ]);
    expect(result.newerFormat.message).toMatch(/newer version of LayoutHero/);
    expect(result.newerFormat.message).toMatch(/Update LayoutHero/);
    expect(result.newerFormat.message).toMatch(/original file was not changed/);
    expect(result.errors).toContain(
      "Unsupported archive_version 2; this build supports version 1.",
    );
    expect(result.errors.some((error) => error.includes("Update LayoutHero"))).toBe(true);
    expect(Buffer.from(bytes).equals(snapshot)).toBe(true);
    expect(result.archive).toBeUndefined();
  });

  it("checks version and required features before parsing document.json", async () => {
    // Manifest declares a newer archive version; document.json is not even valid JSON.
    const entries = [
      {
        name: "manifest.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            archive_version: 2,
            format_version: 2,
            required_features: ["future-layer-v2"],
            assets: {},
          }),
        ),
      },
      { name: "document.json", data: new TextEncoder().encode("{not valid json") },
    ];
    const result = await unpackArchive(entries);
    expect(result.ok).toBe(false);
    expect(result.newerFormat?.detected.archiveVersion).toBe(2);
    expect(result.errors.some((error) => error.includes("Failed to parse document.json"))).toBe(false);
    expect(result.errors.some((error) => error.includes("Update LayoutHero"))).toBe(true);

    // Document manifest carries a newer format_version; complete-looking manifest
    // mismatch must not be reported because the version is checked first.
    const futureDocEntries = [
      {
        name: "manifest.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            archive_version: 1,
            format_version: 1,
            required_features: ["document.format.1"],
            assets: {},
          }),
        ),
      },
      {
        name: "document.json",
        data: new TextEncoder().encode(
          JSON.stringify({
            manifest: {
              format_version: 2,
              document_id: { value: "doc-future" },
              project_id: { value: "proj-future" },
              title: "Future",
            },
            tokens: [],
            components: [],
          }),
        ),
      },
    ];
    const futureDocResult = await unpackArchive(futureDocEntries);
    expect(futureDocResult.ok).toBe(false);
    expect(futureDocResult.newerFormat?.detected.formatVersion).toBe(2);
    expect(futureDocResult.errors.some((error) => error.includes("document.sha256 mismatch"))).toBe(
      false,
    );
  });

  it("refuses packages and documents with unknown required features", async () => {
    const archiveFeature = await unpackArchiveBytes(
      readFixture("archive-v1-required-feature-future.lhproj"),
    );
    expect(archiveFeature.ok).toBe(false);
    expect(archiveFeature.newerFormat?.unsupportedFeatures).toEqual(["future-layers-v2"]);
    expect(archiveFeature.errors.some((error) => error.includes("required features"))).toBe(true);
    expect(archiveFeature.newerFormat?.message).toMatch(/Update LayoutHero/);

    const documentFeature = await unpackArchiveBytes(
      readFixture("archive-v1-doc-required-feature-future.lhproj"),
    );
    expect(documentFeature.ok).toBe(false);
    expect(documentFeature.newerFormat?.unsupportedFeatures).toEqual(["doc-future-feature"]);
    expect(documentFeature.newerFormat?.preserveOriginal).toBe(true);
    expect(documentFeature.errors.some((error) => error.includes("Update LayoutHero"))).toBe(true);
  });

  it("blocks lossy save and automatic downgrade migration of future formats", async () => {
    const futureDocument = {
      manifest: {
        format_version: 2,
        document_id: { value: "doc-rs09-future" },
        project_id: { value: "proj-rs09-future" },
        title: "RS09 Future",
        future_layers: [{ id: "layer-future", blend: "mesh" }],
      },
      tokens: [],
      components: [],
    };
    const packFuture = await packArchive({
      document: futureDocument,
      assets: {},
      manifest: { assets: {} },
    });
    expect(packFuture.ok).toBe(false);
    expect(packFuture.newerFormat?.preserveOriginal).toBe(true);
    expect(packFuture.newerFormat?.downgrade).toBe("forbidden");
    expect(packFuture.errors.some((error) => error.includes("Refusing to save lossily"))).toBe(true);

    const currentDocument = JSON.parse(
      new TextDecoder().decode(
        decodeArchiveBytes(readFixture("archive-v1-doc-v1.lhproj")).entries.find(
          (entry) => entry.name === "document.json",
        )!.data,
      ),
    );
    const packFutureFeature = await packArchive({
      document: currentDocument,
      assets: {},
      manifest: { assets: {}, required_features: ["future-layer-v2"] },
    });
    expect(packFutureFeature.ok).toBe(false);
    expect(packFutureFeature.newerFormat?.unsupportedFeatures).toEqual(["future-layer-v2"]);
    expect(packFutureFeature.errors.some((error) => error.includes("Refusing to save lossily"))).toBe(
      true,
    );

    const futureJson = JSON.stringify(futureDocument);
    const migrated = migrateWithBackup(futureJson);
    expect(migrated.ok).toBe(false);
    if (!migrated.ok) {
      expect(migrated.error.code).toBe("UNSUPPORTED_VERSION");
      const details = migrated.error.details as {
        newerFormat?: boolean;
        preserveOriginal?: boolean;
        downgrade?: string;
      };
      expect(details.newerFormat).toBe(true);
      expect(details.preserveOriginal).toBe(true);
      expect(details.downgrade).toBe("forbidden");
      expect(migrated.error.message).toMatch(/Update LayoutHero/);
    }
    // migrateWithBackup leaves the original JSON string untouched and never downgrades.
    expect(futureJson).toBe(JSON.stringify(futureDocument));

    const parsed = parseDocumentJson(futureJson);
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error.code).toBe("UNSUPPORTED_VERSION");
      expect((parsed.error.details as { preserveOriginal?: boolean }).preserveOriginal).toBe(true);
    }
    expect(() => fromJson(futureJson)).toThrow();

    const validated = validate(futureDocument as unknown as Document);
    expect(validated.ok).toBe(false);
    if (!validated.ok) {
      expect(validated.error.code).toBe("UNSUPPORTED_VERSION");
      expect((validated.error.details as { newerFormat?: boolean }).newerFormat).toBe(true);
    }

    maybeWriteEvidence("RS09_REPORT_PATH", {
      generatedAt: new Date().toISOString(),
      futureArchive: {
        errors: (await unpackArchiveBytes(readFixture("archive-v2-doc-v2.lhproj"))).errors,
        newerFormat: (await unpackArchiveBytes(readFixture("archive-v2-doc-v2.lhproj"))).newerFormat,
      },
      requiredFeatureArchive: {
        errors: (await unpackArchiveBytes(readFixture("archive-v1-required-feature-future.lhproj")))
          .errors,
      },
      packFuture: {
        ok: packFuture.ok,
        errors: packFuture.errors,
        newerFormat: packFuture.newerFormat,
      },
      migrateFuture: {
        ok: migrated.ok,
        errors: migrated.ok ? [] : [migrated.error.message],
      },
    });
  });

  it("DS05/DS06 optional component features are additive and old documents stay valid", () => {
    const legacy = {
      manifest: { format_version: 1, revision: 1, pages: [] },
      tokens: [],
      components: [
        {
          id: "comp-old",
          name: "Old",
          root_node_id: "root-old",
          nodes: [],
          overrides_whitelist: [],
        },
      ],
    };
    expect(computeRequiredFeatures(legacy)).toEqual(["document.format.1"]);

    const withFeatures = {
      ...legacy,
      components: [
        {
          ...legacy.components[0],
          properties: [{ name: "label", type: "text", default: "Continue" }],
          slots: [
            { name: "content", node_id: "root-old", allowed_kinds: ["text"], min: 0, max: 2 },
          ],
        },
      ],
    };
    expect(computeRequiredFeatures(withFeatures)).toEqual([
      "components.properties",
      "components.slots",
      "document.format.1",
    ]);

    // Old documents without optional fields parse unchanged (no migration needed).
    const parsedLegacy = parseDocumentJson(JSON.stringify(legacy));
    expect(parsedLegacy.ok).toBe(false); // empty nodes list is invalid, but not a version error
    if (!parsedLegacy.ok) {
      expect(parsedLegacy.error.code).not.toBe("UNSUPPORTED_VERSION");
    }
  });
});
