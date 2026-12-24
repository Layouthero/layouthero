// AGPL deployment source offer — SE02 (M5-03).
// Links a deployed image/artifact to the exact source revision, local changes,
// build scripts and instructions, with a visible public link. Missing required
// source files block publication; after a rollback the link resolves to the
// previous artifact's offer. No hosting is performed here — the offer is the
// record a deployment must publish (AGPL §13).

export interface SourceOfferInput {
  deploymentId: string;
  version: string;
  /** sha256 (or equivalent digest) of the deployed image/artifact. */
  imageDigest: string;
  /** Exact git commit SHA of the deployed source, including modifications. */
  sourceCommit: string;
  /** Public repository base URL, e.g. https://github.com/layouthero/layouthero */
  sourceBaseUrl: string;
  /** Optional patch carrying local modifications relative to the commit. */
  localChangesPatchUrl?: string;
}

export interface SourceOffer {
  deploymentId: string;
  version: string;
  imageDigest: string;
  sourceCommit: string;
  sourceTreeUrl: string;
  sourceArchiveUrl: string;
  buildScriptPath: string;
  buildInstructionsPath: string;
  licensePath: string;
  noticesPath: string;
  localChangesPatchUrl: string | null;
  /** Sources are downloadable anonymously without payment (AGPL §13). */
  access: "public-free";
}

/** Files that must exist in the source archive before publication is allowed. */
export const REQUIRED_SOURCE_FILES: readonly string[] = [
  "package.json",
  "pnpm-lock.yaml",
  "Cargo.lock",
  "LICENSE",
  "LICENSING.md",
  "README.md",
  "scripts/se02/source-build-drill.mjs",
];

/**
 * The offer promises public, free sources with no token in the URL, so the base
 * must be a plain https repository URL: no credentials, query, fragment or
 * characters that could break out of an HTML attribute.
 */
function assertPlainPublicHttpsUrl(raw: string): string {
  const trimmed = raw.replace(/\/+$/, "");
  if (/["'<>\s`]/.test(trimmed)) {
    throw new Error("sourceBaseUrl must not contain quotes, angle brackets or whitespace");
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new Error("sourceBaseUrl must be an absolute URL");
  }
  if (url.protocol !== "https:") throw new Error("sourceBaseUrl must use https");
  if (url.username || url.password) throw new Error("sourceBaseUrl must not contain credentials");
  if (url.search || url.hash || trimmed.includes("?") || trimmed.includes("#")) {
    throw new Error("sourceBaseUrl must not contain a query string or fragment");
  }
  return trimmed;
}

function escapeHtmlAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function createSourceOffer(input: SourceOfferInput): SourceOffer {
  const base = assertPlainPublicHttpsUrl(input.sourceBaseUrl);
  return {
    deploymentId: input.deploymentId,
    version: input.version,
    imageDigest: input.imageDigest,
    sourceCommit: input.sourceCommit,
    sourceTreeUrl: `${base}/tree/${input.sourceCommit}`,
    sourceArchiveUrl: `${base}/archive/${input.sourceCommit}.tar.gz`,
    buildScriptPath: "scripts/se02/source-build-drill.mjs",
    buildInstructionsPath: "README.md#development",
    licensePath: "LICENSE",
    noticesPath: "LICENSING.md",
    localChangesPatchUrl: input.localChangesPatchUrl ?? null,
    access: "public-free",
  };
}

export type SourceGateCode = "OPEN" | "BLOCKED";

export interface SourcePublicationGate {
  gate: SourceGateCode;
  missing: string[];
}

/** Missing source files block publication of the deployment. */
export function evaluateSourcePublicationGate(
  offer: SourceOffer,
  presentFiles: ReadonlySet<string>,
): SourcePublicationGate {
  const missing = REQUIRED_SOURCE_FILES.filter((file) => !presentFiles.has(file));
  if (!offer.sourceCommit || !/^[0-9a-f]{7,40}$/.test(offer.sourceCommit)) {
    missing.push("exact sourceCommit SHA");
  }
  if (!offer.imageDigest) missing.push("imageDigest");
  return { gate: missing.length === 0 ? "OPEN" : "BLOCKED", missing };
}

/** Visible link markup for the deployed version's sources. */
export function sourceLinkMarkup(offer: SourceOffer): string {
  const shortSha = offer.sourceCommit.slice(0, 12);
  return `<a href="${escapeHtmlAttribute(offer.sourceTreeUrl)}" rel="noopener noreferrer" target="_blank">Source code of this version (AGPL-3.0-only): ${shortSha}</a>`;
}

export interface DeploymentHistory {
  deploy(offer: SourceOffer): void;
  /** Roll back to the previous deployment; the link then points at its artifact. */
  rollback(): SourceOffer | null;
  activeOffer(): SourceOffer | null;
  /** Visible source link of the ACTIVE deployment (previous artifact after rollback). */
  sourceLink(): string | null;
  deployments(): SourceOffer[];
}

export function createDeploymentHistory(): DeploymentHistory {
  const history: SourceOffer[] = [];
  let activeIndex = -1;
  return {
    deploy(offer) {
      history.push(offer);
      activeIndex = history.length - 1;
    },
    rollback() {
      if (activeIndex <= 0) return null;
      activeIndex -= 1;
      return history[activeIndex]!;
    },
    activeOffer() {
      return activeIndex >= 0 ? history[activeIndex]! : null;
    },
    sourceLink() {
      const active = activeIndex >= 0 ? history[activeIndex]! : null;
      return active ? active.sourceTreeUrl : null;
    },
    deployments() {
      return [...history];
    },
  };
}
