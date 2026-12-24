// SE05 — official build identity (M5-05).
// Classifies a build manifest as the official LayoutHero build or a fork
// using only a signing-key fingerprint and an origin domain, compared against
// a pinned list in this repository. Anything unknown, unsigned or not pinned
// is never reported as official.
//
// The pins below are FAKE test fixtures (reserved .test domain and synthetic
// key ids). Real release-key fingerprints and domains are OPEN — see
// docs/production-plan/evidence/SE05/README.md.

export interface OfficialDistributionPins {
  /** Synthetic signing-key fingerprint ids trusted for the official build. */
  readonly keyFingerprints: readonly string[];
  /** Origin hostnames that may serve the official build. */
  readonly originDomains: readonly string[];
  /** Product name an official manifest must carry. */
  readonly officialName: string;
}

/** FAKE fixtures only — replace with real pins after maintainer decision. */
export const OFFICIAL_DISTRIBUTION_PINS: OfficialDistributionPins = {
  officialName: "LayoutHero",
  keyFingerprints: ["TEST-FAKE-SE05-KEY-0001"],
  originDomains: ["official.layouthero.test", "downloads.layouthero.test"],
};

export interface BuildManifest {
  name?: string | null;
  signingKeyFingerprint?: string | null;
  originDomain?: string | null;
}

export type BuildIdentity = "official" | "fork";

export interface BuildIdentityResult {
  identity: BuildIdentity;
  reasons: string[];
}

function normalizeDomain(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const domain = value.trim().toLowerCase().replace(/\.$/, "");
  if (!domain || /[\s/@:]/.test(domain)) return null;
  return domain;
}

export function classifyBuild(
  manifest: BuildManifest,
  pins: OfficialDistributionPins = OFFICIAL_DISTRIBUTION_PINS,
): BuildIdentityResult {
  const reasons: string[] = [];

  if (manifest.name !== pins.officialName) {
    reasons.push("name-mismatch");
  }

  const fingerprint =
    typeof manifest.signingKeyFingerprint === "string"
      ? manifest.signingKeyFingerprint
      : "";
  if (!fingerprint) {
    reasons.push("unsigned");
  } else if (!pins.keyFingerprints.includes(fingerprint)) {
    reasons.push("unknown-signing-key");
  }

  const domain = normalizeDomain(manifest.originDomain);
  if (!domain) {
    reasons.push("missing-origin-domain");
  } else if (!pins.originDomains.includes(domain)) {
    reasons.push("unpinned-origin-domain");
  }

  return {
    identity: reasons.length === 0 ? "official" : "fork",
    reasons,
  };
}
