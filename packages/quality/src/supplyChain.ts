// Supply-chain verification — SE13 (M5-03).
// Pins: every registry package must carry an integrity hash (pnpm) or
// checksum (Cargo). Artifact checksums must match the recorded manifest.
// Inventory drift against the approved baseline needs a reason and an owner
// for every difference. Any mismatch blocks publication.

import type { CargoLockPackage, PnpmLock } from "./provenance";

export interface PinIssue {
  component: string;
  kind: "npm" | "crate";
  problem: string;
}

export function verifyLockfilePins(
  pnpmLock: PnpmLock,
  cargoLock: CargoLockPackage[],
): { ok: boolean; issues: PinIssue[] } {
  const issues: PinIssue[] = [];
  for (const pkg of pnpmLock.packages) {
    if (!pkg.integrity) {
      issues.push({
        component: `${pkg.name}@${pkg.version}`,
        kind: "npm",
        problem: "missing integrity hash in pnpm-lock.yaml",
      });
    }
  }
  for (const pkg of cargoLock) {
    if (pkg.source !== null && !pkg.checksum) {
      issues.push({
        component: `${pkg.name}@${pkg.version}`,
        kind: "crate",
        problem: "missing checksum in Cargo.lock",
      });
    }
  }
  return { ok: issues.length === 0, issues };
}

export interface ArtifactChecksum {
  path: string;
  sha256: string;
}

export interface ChecksumVerification {
  ok: boolean;
  mismatches: Array<{ path: string; expected: string; actual: string }>;
  missing: string[];
  unexpected: string[];
}

export function verifyArtifactChecksums(
  expected: ArtifactChecksum[],
  actual: ArtifactChecksum[],
): ChecksumVerification {
  const expectedMap = new Map(expected.map((entry) => [entry.path, entry.sha256]));
  const actualMap = new Map(actual.map((entry) => [entry.path, entry.sha256]));
  const mismatches: ChecksumVerification["mismatches"] = [];
  const missing: string[] = [];
  const unexpected: string[] = [];
  for (const [path, sha] of expectedMap) {
    const got = actualMap.get(path);
    if (got === undefined) missing.push(path);
    else if (got !== sha) mismatches.push({ path, expected: sha, actual: got });
  }
  for (const path of actualMap.keys()) {
    if (!expectedMap.has(path)) unexpected.push(path);
  }
  return {
    ok: mismatches.length === 0 && missing.length === 0 && unexpected.length === 0,
    mismatches,
    missing,
    unexpected,
  };
}

export interface InventoryItem {
  id: string;
  version: string | null;
}

export interface DriftEntry {
  id: string;
  change: "added" | "removed" | "version-changed";
  from: string | null;
  to: string | null;
  reason?: string;
  owner?: string;
}

/** Component identity without the version suffix (pkg:npm/name@1.2.3 → pkg:npm/name). */
function identityOf(id: string): string {
  if (!id.startsWith("pkg:")) return id;
  const at = id.lastIndexOf("@");
  return at > 0 ? id.slice(0, at) : id;
}

export function diffInventory(baseline: InventoryItem[], current: InventoryItem[]): DriftEntry[] {
  const baseMap = new Map(baseline.map((item) => [identityOf(item.id), item]));
  const curMap = new Map(current.map((item) => [identityOf(item.id), item]));
  const drift: DriftEntry[] = [];
  for (const [identity, item] of curMap) {
    const base = baseMap.get(identity);
    if (!base) {
      drift.push({ id: item.id, change: "added", from: null, to: item.version });
    } else if (base.version !== item.version) {
      drift.push({ id: item.id, change: "version-changed", from: base.version, to: item.version });
    }
  }
  for (const [identity, item] of baseMap) {
    if (!curMap.has(identity)) drift.push({ id: item.id, change: "removed", from: item.version, to: null });
  }
  drift.sort((a, b) => a.id.localeCompare(b.id));
  return drift;
}

export function annotateDrift(
  drift: DriftEntry[],
  annotations: Record<string, { reason: string; owner: string }>,
): DriftEntry[] {
  return drift.map((entry) => {
    const annotation = annotations[entry.id];
    return annotation ? { ...entry, reason: annotation.reason, owner: annotation.owner } : { ...entry };
  });
}

/** Release tooling pins (CI must use exactly these). */
export const RELEASE_TOOL_PINS = {
  pnpm: "9.15.0",
  node: "22",
  cargoAudit: "0.23.0",
} as const;

export function verifyReleaseToolPins(actual: {
  pnpm?: string;
  node?: string;
  cargoAudit?: string;
}): { ok: boolean; issues: string[] } {
  const issues: string[] = [];
  if (actual.pnpm !== RELEASE_TOOL_PINS.pnpm) {
    issues.push(`pnpm '${actual.pnpm ?? "unknown"}' != pinned ${RELEASE_TOOL_PINS.pnpm}`);
  }
  if (actual.node !== RELEASE_TOOL_PINS.node) {
    issues.push(`node '${actual.node ?? "unknown"}' != pinned ${RELEASE_TOOL_PINS.node}`);
  }
  if (actual.cargoAudit !== RELEASE_TOOL_PINS.cargoAudit) {
    issues.push(`cargo-audit '${actual.cargoAudit ?? "unknown"}' != pinned ${RELEASE_TOOL_PINS.cargoAudit}`);
  }
  return { ok: issues.length === 0, issues };
}

export interface SupplyChainEvidence {
  pinsOk: boolean;
  checksumsOk: boolean;
  toolsPinned: boolean;
  drift: DriftEntry[];
}

export type SupplyChainGateCode = "OPEN" | "BLOCKED";

export function evaluateSupplyChainGate(evidence: SupplyChainEvidence): {
  gate: SupplyChainGateCode;
  problems: string[];
} {
  const problems: string[] = [];
  if (!evidence.pinsOk) problems.push("lockfile pins incomplete");
  if (!evidence.checksumsOk) problems.push("artifact checksum mismatch");
  if (!evidence.toolsPinned) problems.push("release tooling not pinned");
  for (const entry of evidence.drift) {
    if (!entry.reason || !entry.owner) {
      problems.push(`unexplained inventory drift: ${entry.id} (${entry.change})`);
    }
  }
  return { gate: problems.length === 0 ? "OPEN" : "BLOCKED", problems };
}
