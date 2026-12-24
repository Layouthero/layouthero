// Provenance register — SE01 (M5-03).
// Links every release component (npm packages, Rust crates, repo materials)
// to author, version, license and distribution place. Components with
// unresolved rights are excluded from the distribution manifest and fail
// the release gate until clarified. Pure functions; lockfile data and
// license metadata are injected so tests never touch network or installs.

export interface LockDepRef {
  name: string;
  specifier: string;
  version: string;
}

export interface PnpmLockImporter {
  path: string;
  dependencies: LockDepRef[];
  devDependencies: LockDepRef[];
}

export interface PnpmLockPackage {
  name: string;
  version: string;
  integrity: string | null;
}

export interface PnpmLock {
  lockfileVersion: string;
  importers: PnpmLockImporter[];
  packages: PnpmLockPackage[];
  /** snapshot key (name@version with optional peer suffix) -> dependency name -> version/key */
  snapshots: Record<string, Record<string, string>>;
}

export interface CargoLockPackage {
  name: string;
  version: string;
  source: string | null;
  checksum: string | null;
}

/** SPDX identifiers approved for distribution with this AGPL-3.0-only project.
 * OFL-1.1 applies to bundled fonts only (separate works, license text kept
 * beside the font files); it does not relicense the font software itself. */
export const APPROVED_SPDX: ReadonlySet<string> = new Set([
  "AGPL-3.0-only",
  "MIT",
  "MIT-0",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Zlib",
  "Unlicense",
  "CC0-1.0",
  "BlueOak-1.0.0",
  "MPL-2.0",
  "Unicode-3.0",
  "OFL-1.1",
]);

/** Normalize legacy Cargo-style "MIT/Apache-2.0" expressions to SPDX "MIT OR Apache-2.0". */
export function normalizeLicenseExpression(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes(" OR ") || trimmed.includes(" AND ") || trimmed.includes("(")) {
    return trimmed;
  }
  if (trimmed.includes("/")) {
    const parts = trimmed.split("/").map((part) => part.trim());
    if (parts.every((part) => /^[A-Za-z0-9.+-]+$/.test(part))) {
      return parts.join(" OR ");
    }
  }
  return trimmed;
}

export interface LicenseEvaluation {
  status: "approved" | "unresolved";
  spdx: string | null;
  reason?: string;
}

/** Approve only expressions whose every SPDX leaf is on the allowlist. */
export function evaluateLicense(raw: string | null | undefined): LicenseEvaluation {
  if (!raw || raw.trim().length === 0) {
    return { status: "unresolved", spdx: null, reason: "no license recorded (NOASSERTION)" };
  }
  const normalized = normalizeLicenseExpression(raw);
  if (normalized === "NOASSERTION" || normalized === "NONE") {
    return { status: "unresolved", spdx: null, reason: "NOASSERTION license" };
  }
  const leaves = normalized
    .replace(/[()]/g, " ")
    .split(/\s+(?:OR|AND)\s+|\s+/)
    .map((leaf) => leaf.trim())
    .filter((leaf) => leaf.length > 0);
  if (leaves.length === 0) {
    return { status: "unresolved", spdx: null, reason: "empty license expression" };
  }
  const unknown = leaves.filter((leaf) => !APPROVED_SPDX.has(leaf));
  if (unknown.length > 0) {
    return {
      status: "unresolved",
      spdx: normalized,
      reason: `license not on distribution allowlist: ${unknown.join(", ")}`,
    };
  }
  return { status: "approved", spdx: normalized };
}

// --- pnpm-lock.yaml (v9) subset parser -------------------------------------
// Handles block maps, block sequences, flow maps/sequences and quoted
// scalars — the constructs pnpm lockfileVersion 9 uses.

interface YamlLine {
  indent: number;
  content: string;
}

function yamlLines(text: string): YamlLine[] {
  const lines: YamlLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trim().length === 0 || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    lines.push({ indent, content: raw.trim() });
  }
  return lines;
}

function unquote(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function splitFlowInner(inner: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let current = "";
  for (const ch of inner) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === "{" || ch === "[") depth += 1;
    if (ch === "}" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim().length > 0) parts.push(current);
  return parts;
}

type YamlValue = string | YamlValue[] | { [key: string]: YamlValue };

function parseFlow(value: string): YamlValue {
  const trimmed = value.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const result: Record<string, YamlValue> = {};
    for (const part of splitFlowInner(trimmed.slice(1, -1))) {
      const eq = part.indexOf(":");
      if (eq === -1) continue;
      result[unquote(part.slice(0, eq))] = parseFlow(part.slice(eq + 1));
    }
    return result;
  }
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return splitFlowInner(trimmed.slice(1, -1)).map((part) => parseFlow(part));
  }
  return unquote(trimmed);
}

function parseYamlBlock(lines: YamlLine[], start: number, indent: number): { value: YamlValue; next: number } {
  // Sequence?
  if (start < lines.length && lines[start]!.indent === indent && lines[start]!.content.startsWith("- ")) {
    const items: YamlValue[] = [];
    let i = start;
    while (i < lines.length && lines[i]!.indent === indent && lines[i]!.content.startsWith("- ")) {
      items.push(unquote(lines[i]!.content.slice(2)));
      i += 1;
    }
    return { value: items, next: i };
  }
  const result: Record<string, YamlValue> = {};
  let i = start;
  while (i < lines.length && lines[i]!.indent === indent) {
    const line = lines[i]!.content;
    const colon = line.indexOf(":");
    if (colon === -1) break;
    const key = unquote(line.slice(0, colon));
    const rest = line.slice(colon + 1).trim();
    if (rest.length > 0) {
      result[key] = parseFlow(rest);
      i += 1;
      continue;
    }
    // Nested block (map or sequence) at deeper indent, or empty value.
    if (i + 1 < lines.length && lines[i + 1]!.indent > indent) {
      const childIndent = lines[i + 1]!.indent;
      const parsed = parseYamlBlock(lines, i + 1, childIndent);
      result[key] = parsed.value;
      i = parsed.next;
    } else {
      result[key] = "";
      i += 1;
    }
  }
  return { value: result, next: i };
}

function asRecord(value: YamlValue): Record<string, YamlValue> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : {};
}

function asString(value: YamlValue): string {
  return typeof value === "string" ? value : "";
}

/** Split "name@version(peer@x)(...)" into base name and version. */
export function splitPackageKey(key: string): { name: string; version: string } {
  const base = key.split("(")[0]!;
  const at = base.lastIndexOf("@");
  if (at <= 0) return { name: base, version: "" };
  return { name: base.slice(0, at), version: base.slice(at + 1) };
}

export function parsePnpmLock(text: string): PnpmLock {
  const lines = yamlLines(text);
  const parsed = parseYamlBlock(lines, 0, 0).value;
  const root = asRecord(parsed);
  const lockfileVersion = asString(root["lockfileVersion"] ?? "");

  const importers: PnpmLockImporter[] = [];
  for (const [path, raw] of Object.entries(asRecord(root["importers"] ?? {}))) {
    const record = asRecord(raw);
    const readDeps = (field: string): LockDepRef[] =>
      Object.entries(asRecord(record[field] ?? {})).map(([name, info]) => {
        const dep = asRecord(info);
        return { name, specifier: asString(dep["specifier"] ?? ""), version: asString(dep["version"] ?? "") };
      });
    importers.push({ path, dependencies: readDeps("dependencies"), devDependencies: readDeps("devDependencies") });
  }

  const packages: PnpmLockPackage[] = [];
  for (const [key, raw] of Object.entries(asRecord(root["packages"] ?? {}))) {
    const { name, version } = splitPackageKey(key);
    const resolution = asRecord(asRecord(raw)["resolution"] ?? {});
    const integrity = asString(resolution["integrity"] ?? "");
    packages.push({ name, version, integrity: integrity.length > 0 ? integrity : null });
  }

  const snapshots: Record<string, Record<string, string>> = {};
  for (const [key, raw] of Object.entries(asRecord(root["snapshots"] ?? {}))) {
    const deps: Record<string, string> = {};
    for (const [name, version] of Object.entries(asRecord(asRecord(raw)["dependencies"] ?? {}))) {
      deps[name] = asString(version);
    }
    snapshots[key] = deps;
  }

  return { lockfileVersion, importers, packages, snapshots };
}

export function parseCargoLock(text: string): CargoLockPackage[] {
  const packages: CargoLockPackage[] = [];
  for (const block of text.split(/\[\[package\]\]/).slice(1)) {
    const name = /^\s*name\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    const version = /^\s*version\s*=\s*"([^"]+)"/m.exec(block)?.[1];
    if (!name || !version) continue;
    const source = /^\s*source\s*=\s*"([^"]+)"/m.exec(block)?.[1] ?? null;
    const checksum = /^\s*checksum\s*=\s*"([^"]+)"/m.exec(block)?.[1] ?? null;
    packages.push({ name, version, source, checksum });
  }
  return packages;
}

// --- Register ---------------------------------------------------------------

export interface ComponentMeta {
  license: string | null;
  author: string | null;
  /** Where the component is distributed from (registry, crates.io, repo path). */
  distribution: string;
  /** An own package that is closed by a recorded decision: listed, never distributed. */
  closed?: boolean;
}

/** One own package that may stay closed, by a decision of the owner. */
export interface ClosedPackage {
  name: string;
  path: string;
}

/** The exception holds only for the named package, at its path, private and without a public license. */
export function isClosedPackage(
  closed: readonly ClosedPackage[],
  found: { name: string; path: string; private: boolean; license: string | null },
): boolean {
  return (
    found.private &&
    found.license === "UNLICENSED" &&
    closed.some((entry) => entry.name === found.name && entry.path === found.path)
  );
}

export interface MaterialRecord {
  /** Repo path or path prefix this record covers. */
  path: string;
  name: string;
  author: string;
  license: string;
  distribution: string;
  version: string | null;
  /** Whether the material ships in the release (default true). */
  shipping?: boolean;
}

export interface ProvenanceEntry {
  id: string;
  kind: "npm" | "crate" | "material";
  name: string;
  version: string | null;
  author: string | null;
  license: string | null;
  licenseStatus: "approved" | "unresolved";
  licenseReason?: string;
  distribution: string;
  integrity: string | null;
  shipping: boolean;
}

export interface ProvenanceInputs {
  pnpmLock: PnpmLock;
  cargoLock: CargoLockPackage[];
  /** key: name@version (npm, base version without peer suffix) */
  npmMeta: Record<string, ComponentMeta>;
  /** key: name@version (crate) */
  crateMeta: Record<string, ComponentMeta>;
  /** workspace packages (link: targets): name -> version + rights metadata */
  workspaceMeta: Record<string, ComponentMeta & { version: string }>;
  /** crate name@version set reachable in the shipping (normal-dep) graph */
  shippingCrates: ReadonlySet<string>;
  /** workspace package names (link: targets) treated as shipping code */
  workspaceNames: ReadonlySet<string>;
  materials: MaterialRecord[];
  /** binary asset files found in the repo scan (fonts/graphics), repo-relative */
  assetFiles: string[];
}

function npmKey(name: string, version: string): string {
  return `${name}@${version.split("(")[0]}`;
}

/** Compute the shipping npm set by walking prod dependencies through snapshots. */
export function shippingNpmKeys(lock: PnpmLock, workspaceNames: ReadonlySet<string>): Set<string> {
  const shipping = new Set<string>();
  const queue: string[] = [];
  for (const importer of lock.importers) {
    for (const dep of importer.dependencies) {
      if (dep.version.startsWith("link:")) {
        shipping.add(dep.name);
        continue;
      }
      queue.push(npmKey(dep.name, dep.version));
    }
  }
  while (queue.length > 0) {
    const key = queue.pop()!;
    if (shipping.has(key)) continue;
    shipping.add(key);
    const { name } = splitPackageKey(key);
    if (workspaceNames.has(name)) continue;
    // Snapshot keys carry peer suffixes; match by base key prefix.
    for (const [snapshotKey, deps] of Object.entries(lock.snapshots)) {
      if (snapshotKey !== key && !snapshotKey.startsWith(`${key}(`)) continue;
      for (const [depName, depVersion] of Object.entries(deps)) {
        if (depVersion.startsWith("link:")) {
          shipping.add(depName);
          continue;
        }
        queue.push(npmKey(depName, depVersion));
      }
    }
  }
  return shipping;
}

export function buildProvenanceRegister(inputs: ProvenanceInputs): ProvenanceEntry[] {
  const entries: ProvenanceEntry[] = [];
  const shippingNpm = shippingNpmKeys(inputs.pnpmLock, inputs.workspaceNames);

  for (const [name, meta] of Object.entries(inputs.workspaceMeta)) {
    const evaluation = evaluateLicense(meta.license);
    entries.push({
      id: `pkg:npm/${name}@${meta.version}`,
      kind: "npm",
      name,
      version: meta.version,
      author: meta.author,
      license: evaluation.spdx,
      licenseStatus: evaluation.status,
      licenseReason: meta.closed ? "closed package of the owner, not distributed" : evaluation.reason,
      distribution: meta.distribution,
      integrity: null,
      shipping: !meta.closed,
    });
  }

  for (const pkg of inputs.pnpmLock.packages) {
    const key = npmKey(pkg.name, pkg.version);
    const meta = inputs.npmMeta[key];
    const evaluation = evaluateLicense(meta?.license ?? null);
    entries.push({
      id: `pkg:npm/${pkg.name}@${pkg.version}`,
      kind: "npm",
      name: pkg.name,
      version: pkg.version,
      author: meta?.author ?? null,
      license: evaluation.spdx,
      licenseStatus: evaluation.status,
      licenseReason: evaluation.reason,
      distribution: meta?.distribution ?? "npm registry (version pinned in pnpm-lock.yaml)",
      integrity: pkg.integrity,
      shipping: shippingNpm.has(key),
    });
  }

  for (const pkg of inputs.cargoLock) {
    const key = `${pkg.name}@${pkg.version}`;
    const meta = inputs.crateMeta[key];
    const evaluation = evaluateLicense(meta?.license ?? null);
    const workspace = pkg.source === null;
    entries.push({
      id: `pkg:cargo/${pkg.name}@${pkg.version}`,
      kind: "crate",
      name: pkg.name,
      version: pkg.version,
      author: meta?.author ?? (workspace ? "whereapp" : null),
      license: evaluation.spdx,
      licenseStatus: evaluation.status,
      licenseReason: evaluation.reason,
      distribution:
        meta?.distribution ??
        (workspace ? "this repository (benchmarks/native)" : "crates.io (version pinned in Cargo.lock)"),
      integrity: pkg.checksum,
      shipping: workspace ? true : inputs.shippingCrates.has(key),
    });
  }

  for (const material of inputs.materials) {
    const evaluation = evaluateLicense(material.license);
    entries.push({
      id: `material:${material.path}`,
      kind: "material",
      name: material.name,
      version: material.version,
      author: material.author,
      license: evaluation.spdx,
      licenseStatus: evaluation.status,
      licenseReason: evaluation.reason,
      distribution: material.distribution,
      integrity: null,
      shipping: material.shipping !== false,
    });
  }

  // Every scanned binary asset must be covered by a material record.
  for (const file of inputs.assetFiles) {
    const covered = inputs.materials.some(
      (material) => file === material.path || file.startsWith(`${material.path}/`),
    );
    if (covered) continue;
    entries.push({
      id: `material:${file}`,
      kind: "material",
      name: file,
      version: null,
      author: null,
      license: null,
      licenseStatus: "unresolved",
      licenseReason: "asset file has no provenance record (author/license unknown)",
      distribution: "this repository",
      integrity: null,
      shipping: true,
    });
  }

  entries.sort((a, b) => a.id.localeCompare(b.id));
  return entries;
}

export interface ProvenanceGate {
  ok: boolean;
  includedCount: number;
  unresolvedShipping: ProvenanceEntry[];
  excluded: ProvenanceEntry[];
}

/** Components with unresolved rights are excluded from distribution until clarified. */
export function buildDistributionManifest(entries: ProvenanceEntry[]): {
  components: ProvenanceEntry[];
  excluded: ProvenanceEntry[];
} {
  const components = entries.filter((entry) => entry.shipping && entry.licenseStatus === "approved");
  const excluded = entries.filter((entry) => entry.licenseStatus === "unresolved");
  return { components, excluded };
}

export function evaluateProvenance(entries: ProvenanceEntry[]): ProvenanceGate {
  const manifest = buildDistributionManifest(entries);
  const unresolvedShipping = manifest.excluded.filter((entry) => entry.shipping);
  return {
    ok: unresolvedShipping.length === 0,
    includedCount: manifest.components.length,
    unresolvedShipping,
    excluded: manifest.excluded,
  };
}
