// GO19 — Community publication package (local-only): rights, provenance, remix
// attribution, private-data stripping and secret scan before a shareable bundle.
import { scanReleaseArtifacts } from "@layouthero/secrets";
import { evaluateLicense } from "./provenance";
import {
  packArchive,
  sha256HexSync,
  toJson,
  type AssetManifest,
  type Document,
  FORMAT_VERSION,
} from "@layouthero/core";

export const COMMUNITY_PUBLICATION_SCHEMA = "layouthero-community-publication-v1" as const;

export interface RemixProvenance {
  sourcePublicationId: string;
  sourceAuthorDisplayName: string;
  sourceLicense: string;
  remixedAt: string;
}

export type CommunityCommentVisibility = "public" | "private" | "internal";

export interface CommunityComment {
  id: string;
  body: string;
  visibility: CommunityCommentVisibility;
  authorId: string;
}

export interface AssetRightsRecord {
  /** SPDX or compatible license for this asset in the publication. */
  license?: string;
  /** Explicit confirmation the publisher may redistribute this asset. */
  rightsGranted: boolean;
  attribution?: string;
}

export interface CommunityPublishInput {
  publicationId: string;
  author: { id: string; displayName: string };
  /** SPDX license applying to the published design (after remix composition). */
  projectLicense: string;
  document: Document;
  manifest: AssetManifest;
  assets: Record<string, Uint8Array>;
  assetRights: Record<string, AssetRightsRecord>;
  comments?: CommunityComment[];
  remix?: RemixProvenance;
  /** Optional extension packages referenced by the design (for SE15 follow-up). */
  bundledExtensions?: Array<{ extensionId: string; version: string; packageSha256?: string }>;
  privateSidecar?: Record<string, unknown>;
  extraTextArtifacts?: Array<{ path: string; content: string }>;
}

export type CommunityPublishCode =
  | "ASSET_RIGHTS_DENIED"
  | "ASSET_LICENSE_UNRESOLVED"
  | "PROJECT_LICENSE_UNRESOLVED"
  | "SECRET_DETECTED"
  | "REMIX_PROVENANCE_INCOMPLETE"
  | "PACK_FAILED";

export interface CommunityAttribution {
  authorId: string;
  authorDisplayName: string;
  projectLicense: string;
  remix?: RemixProvenance;
  assetCredits: Array<{ sha256: string; license: string; attribution?: string }>;
}

export interface CommunityPublicationManifest {
  schema: typeof COMMUNITY_PUBLICATION_SCHEMA;
  publicationId: string;
  fileVersion: string;
  documentRevision: number;
  formatVersion: number;
  attribution: CommunityAttribution;
  publicCommentCount: number;
  strippedPrivateCommentCount: number;
  strippedSidecarKeys: string[];
  bundledExtensions: Array<{ extensionId: string; version: string; packageSha256?: string }>;
  archiveSha256: string | null;
  createdAt: string;
}

export interface CommunityPublication {
  manifest: CommunityPublicationManifest;
  /** Sanitized document JSON (no private comments; sidecar omitted). */
  documentJson: string;
  /** Full .lhproj bytes when packing succeeded. */
  lhprojBytes: Uint8Array | null;
  publicComments: Array<{ id: string; body: string; authorId: string }>;
}

export type CommunityPublishResult =
  | { ok: true; publication: CommunityPublication }
  | { ok: false; code: CommunityPublishCode; reason: string; details?: unknown };

export interface PackageComparisonRow {
  check: string;
  expected: string;
  actual: string;
  pass: boolean;
}

export interface PackageComparisonReport {
  publicationId: string;
  rows: PackageComparisonRow[];
  ok: boolean;
}

function assertRemix(input: CommunityPublishInput): CommunityPublishResult | null {
  if (!input.remix) return null;
  const { sourcePublicationId, sourceAuthorDisplayName, sourceLicense, remixedAt } = input.remix;
  if (
    !sourcePublicationId.trim() ||
    !sourceAuthorDisplayName.trim() ||
    !sourceLicense.trim() ||
    !remixedAt.trim()
  ) {
    return {
      ok: false,
      code: "REMIX_PROVENANCE_INCOMPLETE",
      reason: "remix publications require source id, author, license and remixedAt",
    };
  }
  const license = evaluateLicense(sourceLicense);
  if (license.status !== "approved") {
    return {
      ok: false,
      code: "REMIX_PROVENANCE_INCOMPLETE",
      reason: license.reason ?? "remix source license is not approved for distribution",
    };
  }
  return null;
}

export async function buildCommunityPublication(
  input: CommunityPublishInput,
): Promise<CommunityPublishResult> {
  const remixGate = assertRemix(input);
  if (remixGate) return remixGate;

  const projectLicense = evaluateLicense(input.projectLicense);
  if (projectLicense.status !== "approved") {
    return {
      ok: false,
      code: "PROJECT_LICENSE_UNRESOLVED",
      reason: projectLicense.reason ?? "project license is not approved for community publication",
    };
  }

  const assetCredits: CommunityAttribution["assetCredits"] = [];
  for (const [sha256, entry] of Object.entries(input.manifest.assets)) {
    const rights = input.assetRights[sha256];
    if (!rights?.rightsGranted) {
      return {
        ok: false,
        code: "ASSET_RIGHTS_DENIED",
        reason: `asset ${sha256.slice(0, 8)}… has no redistribution rights`,
        details: { sha256 },
      };
    }
    const licenseRaw = rights.license ?? entry.license ?? null;
    const evaluated = evaluateLicense(licenseRaw);
    if (evaluated.status !== "approved") {
      return {
        ok: false,
        code: "ASSET_LICENSE_UNRESOLVED",
        reason: evaluated.reason ?? `asset ${sha256.slice(0, 8)}… license is not cleared for publication`,
        details: { sha256, license: licenseRaw },
      };
    }
    assetCredits.push({
      sha256,
      license: evaluated.spdx!,
      ...(rights.attribution ?? entry.source ? { attribution: rights.attribution ?? entry.source } : {}),
    });
  }

  const comments = input.comments ?? [];
  const publicComments = comments
    .filter((c) => c.visibility === "public")
    .map((c) => ({ id: c.id, body: c.body, authorId: c.authorId }));
  const strippedPrivateCommentCount = comments.filter(
    (c) => c.visibility === "private" || c.visibility === "internal",
  ).length;

  const documentJson = toJson(input.document);
  const scanFiles: Array<{ path: string; content: string }> = [
    { path: "document.json", content: documentJson },
    ...(input.extraTextArtifacts ?? []),
  ];
  if (input.privateSidecar) {
    scanFiles.push({ path: "sidecar.json", content: JSON.stringify(input.privateSidecar) });
  }
  const scan = scanReleaseArtifacts(scanFiles);
  if (!scan.ok) {
    return {
      ok: false,
      code: "SECRET_DETECTED",
      reason: "publication blocked: suspected secrets in project content",
      details: scan.findings,
    };
  }

  const strippedSidecarKeys = input.privateSidecar ? Object.keys(input.privateSidecar) : [];

  const packed = await packArchive({
    document: input.document,
    assets: input.assets,
    manifest: input.manifest,
  });
  if (!packed.ok || !packed.bytes) {
    return {
      ok: false,
      code: "PACK_FAILED",
      reason: packed.errors?.join("; ") ?? "archive pack failed",
    };
  }

  const attribution: CommunityAttribution = {
    authorId: input.author.id,
    authorDisplayName: input.author.displayName,
    projectLicense: projectLicense.spdx!,
    ...(input.remix ? { remix: input.remix } : {}),
    assetCredits,
  };

  const fileVersion = `fmt${FORMAT_VERSION}-rev${input.document.manifest.revision}`;

  const publication: CommunityPublication = {
    manifest: {
      schema: COMMUNITY_PUBLICATION_SCHEMA,
      publicationId: input.publicationId,
      fileVersion,
      documentRevision: input.document.manifest.revision,
      formatVersion: FORMAT_VERSION,
      attribution,
      publicCommentCount: publicComments.length,
      strippedPrivateCommentCount,
      strippedSidecarKeys,
      bundledExtensions: input.bundledExtensions ?? [],
      archiveSha256: sha256HexSync(packed.bytes),
      createdAt: new Date().toISOString(),
    },
    documentJson,
    lhprojBytes: packed.bytes,
    publicComments,
  };

  return { ok: true, publication };
}

/** Compare a source draft against a built publication (evidence / acceptance). */
export function comparePublicationPackages(
  source: CommunityPublishInput,
  built: CommunityPublication,
): PackageComparisonReport {
  const rows: PackageComparisonRow[] = [];
  const push = (check: string, expected: string, actual: string) => {
    rows.push({ check, expected, actual, pass: expected === actual });
  };

  push("publicationId", source.publicationId, built.manifest.publicationId);
  push("authorDisplayName", source.author.displayName, built.manifest.attribution.authorDisplayName);
  push("projectLicense", evaluateLicense(source.projectLicense).spdx ?? "unresolved", built.manifest.attribution.projectLicense);

  const privateCommentCount = (source.comments ?? []).filter(
    (c) => c.visibility !== "public",
  ).length;
  push("privateCommentsStripped", String(privateCommentCount), String(built.manifest.strippedPrivateCommentCount));

  const documentContainsPrivateComment = (source.comments ?? []).some(
    (c) => c.visibility !== "public" && built.documentJson.includes(c.body),
  );
  push("documentHasNoPrivateCommentBodies", "false", String(documentContainsPrivateComment));

  if (source.remix) {
    push("remixSourceAuthor", source.remix.sourceAuthorDisplayName, built.manifest.attribution.remix?.sourceAuthorDisplayName ?? "");
    push("remixSourceLicense", evaluateLicense(source.remix.sourceLicense).spdx ?? "", built.manifest.attribution.remix?.sourceLicense ?? "");
  }

  const unresolvedAssets = Object.keys(source.manifest.assets).filter((sha) => {
    const rights = source.assetRights[sha];
    if (!rights?.rightsGranted) return true;
    const licenseRaw = rights.license ?? source.manifest.assets[sha]?.license;
    return evaluateLicense(licenseRaw).status !== "approved";
  });
  push("allAssetsCleared", "0", String(unresolvedAssets.length));

  return {
    publicationId: source.publicationId,
    rows,
    ok: rows.every((r) => r.pass),
  };
}

export function renderPackageComparisonMarkdown(report: PackageComparisonReport): string {
  const lines = [
    `# GO19 package comparison — ${report.publicationId}`,
    "",
    "| Check | Expected | Actual | Pass |",
    "|---|---|---|---|",
    ...report.rows.map(
      (r) => `| ${r.check} | ${r.expected} | ${r.actual} | ${r.pass ? "yes" : "no"} |`,
    ),
    "",
    `Overall: **${report.ok ? "PASS" : "FAIL"}**`,
  ];
  return lines.join("\n");
}