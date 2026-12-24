// SE01 — provenance register: acceptance (every release component has a
// record with author/version/license/distribution) and negative probe
// (unresolved rights exclude the component from distribution and fail CI).
import { describe, expect, it } from "vitest";
import {
  APPROVED_SPDX,
  buildDistributionManifest,
  buildProvenanceRegister,
  evaluateLicense,
  evaluateProvenance,
  isClosedPackage,
  normalizeLicenseExpression,
  parseCargoLock,
  parsePnpmLock,
  shippingNpmKeys,
  type ProvenanceInputs,
} from "./provenance";

const PNPM_FIXTURE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    devDependencies:
      vitest:
        specifier: ^5.1.2
        version: 5.1.2

  apps/web:
    dependencies:
      '@layouthero/core':
        specifier: workspace:*
        version: link:../../packages/core
      clsx:
        specifier: ^2.1.1
        version: 2.1.1
    devDependencies:
      typescript:
        specifier: ~7.0.2
        version: 7.0.2

packages:

  clsx@2.1.1:
    resolution: {integrity: sha512-clsxfixture==}
    engines: {node: '>=6'}

  vitest@5.1.2:
    resolution: {integrity: sha512-vitestfixture==}
    hasBin: true

  typescript@7.0.2:
    resolution: {integrity: sha512-tsfixture==}
    engines: {node: '>=14.17'}
    hasBin: true

  '@fixture/transitive@1.0.0':
    resolution: {integrity: sha512-transitivefixture==}
    cpu: [x64]
    os: [linux]

snapshots:

  clsx@2.1.1: {}

  vitest@5.1.2:
    dependencies:
      '@fixture/transitive': 1.0.0
    transitivePeerDependencies:
      - supports-color

  typescript@7.0.2: {}

  '@fixture/transitive@1.0.0': {}
`;

const CARGO_FIXTURE = `version = 4

[[package]]
name = "lh-core"
version = "0.1.0"
dependencies = [
 "serde",
]

[[package]]
name = "serde"
version = "1.0.230"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "abc123serde"

[[package]]
name = "windows-only-dep"
version = "0.62.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "def456windows"
`;

function baseInputs(): ProvenanceInputs {
  return {
    pnpmLock: parsePnpmLock(PNPM_FIXTURE),
    cargoLock: parseCargoLock(CARGO_FIXTURE),
    npmMeta: {
      "clsx@2.1.1": { license: "MIT", author: "Luke Edwards", distribution: "npm registry" },
      "vitest@5.1.2": { license: "MIT", author: "Vitest team", distribution: "npm registry" },
      "typescript@7.0.2": { license: "Apache-2.0", author: "Microsoft", distribution: "npm registry" },
      "@fixture/transitive@1.0.0": { license: "ISC", author: "Fixture", distribution: "npm registry" },
    },
    crateMeta: {
      "lh-core@0.1.0": { license: "AGPL-3.0-only", author: "whereapp", distribution: "this repository" },
      "serde@1.0.230": { license: "MIT OR Apache-2.0", author: "serde contributors", distribution: "crates.io" },
      "windows-only-dep@0.62.2": { license: "MIT OR Apache-2.0", author: "Microsoft", distribution: "crates.io" },
    },
    shippingCrates: new Set(["lh-core@0.1.0", "serde@1.0.230"]),
    workspaceNames: new Set(["@layouthero/core"]),
    workspaceMeta: {
      "@layouthero/core": {
        version: "0.1.0",
        license: "AGPL-3.0-only",
        author: "whereapp",
        distribution: "this repository (packages/core)",
      },
    },
    materials: [
      {
        path: "docs/production-plan/evidence",
        name: "evidence screenshots",
        author: "whereapp",
        license: "AGPL-3.0-only",
        distribution: "this repository",
        version: null,
      },
    ],
    assetFiles: ["docs/production-plan/evidence/M1-04/browser.png"],
  };
}

describe("SE01 lockfile parsing", () => {
  it("parses pnpm-lock v9 importers, packages and snapshots", () => {
    const lock = parsePnpmLock(PNPM_FIXTURE);
    expect(lock.lockfileVersion).toBe("9.0");
    expect(lock.importers.map((i) => i.path).sort()).toEqual([".", "apps/web"]);
    const web = lock.importers.find((i) => i.path === "apps/web")!;
    expect(web.dependencies.map((d) => d.name).sort()).toEqual(["@layouthero/core", "clsx"]);
    expect(web.devDependencies[0]!.name).toBe("typescript");
    expect(lock.packages).toHaveLength(4);
    const clsx = lock.packages.find((p) => p.name === "clsx")!;
    expect(clsx.version).toBe("2.1.1");
    expect(clsx.integrity).toBe("sha512-clsxfixture==");
    expect(lock.snapshots["vitest@5.1.2"]).toEqual({ "@fixture/transitive": "1.0.0" });
  });

  it("parses Cargo.lock names, versions, sources and checksums", () => {
    const crates = parseCargoLock(CARGO_FIXTURE);
    expect(crates).toHaveLength(3);
    const core = crates.find((c) => c.name === "lh-core")!;
    expect(core.source).toBeNull();
    expect(core.checksum).toBeNull();
    const serde = crates.find((c) => c.name === "serde")!;
    expect(serde.checksum).toBe("abc123serde");
    expect(serde.source).toContain("crates.io-index");
  });

  it("classifies prod transitive deps as shipping and dev-only deps as not shipping", () => {
    const lock = parsePnpmLock(PNPM_FIXTURE);
    const shipping = shippingNpmKeys(lock, new Set(["@layouthero/core"]));
    expect(shipping.has("clsx@2.1.1")).toBe(true);
    expect(shipping.has("@layouthero/core")).toBe(true);
    expect(shipping.has("vitest@5.1.2")).toBe(false);
    expect(shipping.has("typescript@7.0.2")).toBe(false);
    // vitest is dev-only, so its transitive dep is not shipping either.
    expect(shipping.has("@fixture/transitive@1.0.0")).toBe(false);
  });
});

describe("SE01 license policy", () => {
  it("approves allowlisted SPDX ids and dual-license expressions", () => {
    expect(evaluateLicense("MIT").status).toBe("approved");
    expect(evaluateLicense("MIT OR Apache-2.0").status).toBe("approved");
    expect(evaluateLicense("Apache-2.0/MIT").status).toBe("approved");
    expect(normalizeLicenseExpression("MIT/Apache-2.0")).toBe("MIT OR Apache-2.0");
    expect(evaluateLicense("(MIT OR Apache-2.0) AND Unicode-3.0").status).toBe("approved");
    expect(evaluateLicense("AGPL-3.0-only").status).toBe("approved");
    expect(evaluateLicense("OFL-1.1").status).toBe("approved");
  });

  it("rejects unknown, missing and incompatible licenses", () => {
    expect(evaluateLicense(null).status).toBe("unresolved");
    expect(evaluateLicense("").status).toBe("unresolved");
    expect(evaluateLicense("NOASSERTION").status).toBe("unresolved");
    expect(evaluateLicense("GPL-2.0-only").status).toBe("unresolved");
    expect(evaluateLicense("MIT OR PROPRIETARY").status).toBe("unresolved");
    expect(APPROVED_SPDX.has("GPL-2.0-only")).toBe(false);
  });
});

describe("SE01 provenance register", () => {
  it("Odbiór: every release component has a record with author, version, license and distribution", () => {
    const entries = buildProvenanceRegister(baseInputs());
    const gate = evaluateProvenance(entries);
    expect(gate.ok).toBe(true);
    expect(gate.unresolvedShipping).toEqual([]);

    const byId = new Map(entries.map((e) => [e.id, e]));
    const clsx = byId.get("pkg:npm/clsx@2.1.1")!;
    expect(clsx.author).toBe("Luke Edwards");
    expect(clsx.version).toBe("2.1.1");
    expect(clsx.license).toBe("MIT");
    expect(clsx.distribution).toBe("npm registry");
    expect(clsx.integrity).toBe("sha512-clsxfixture==");
    expect(clsx.shipping).toBe(true);

    const serde = byId.get("pkg:cargo/serde@1.0.230")!;
    expect(serde.license).toBe("MIT OR Apache-2.0");
    expect(serde.shipping).toBe(true);
    expect(serde.integrity).toBe("abc123serde");

    const core = byId.get("pkg:cargo/lh-core@0.1.0")!;
    expect(core.license).toBe("AGPL-3.0-only");
    expect(core.author).toBe("whereapp");

    const workspace = byId.get("pkg:npm/@layouthero/core@0.1.0")!;
    expect(workspace.license).toBe("AGPL-3.0-only");
    expect(workspace.author).toBe("whereapp");
    expect(workspace.shipping).toBe(true);
    expect(workspace.distribution).toContain("packages/core");

    // Target-gated crate outside the shipping graph is recorded but not shipped.
    const windows = byId.get("pkg:cargo/windows-only-dep@0.62.2")!;
    expect(windows.shipping).toBe(false);

    const manifest = buildDistributionManifest(entries);
    expect(manifest.components.some((c) => c.id === "pkg:npm/clsx@2.1.1")).toBe(true);
    expect(manifest.components.some((c) => c.id === "pkg:npm/vitest@5.1.2")).toBe(false);
    expect(manifest.components.some((c) => c.id === "pkg:cargo/windows-only-dep@0.62.2")).toBe(false);
    expect(manifest.excluded).toEqual([]);
  });

  it("Próba negatywna: component with unresolved rights is excluded from distribution and fails the gate", () => {
    const inputs = baseInputs();
    inputs.npmMeta["clsx@2.1.1"] = { license: null, author: null, distribution: "npm registry" };
    const entries = buildProvenanceRegister(inputs);
    const gate = evaluateProvenance(entries);
    expect(gate.ok).toBe(false);
    expect(gate.unresolvedShipping.map((e) => e.id)).toEqual(["pkg:npm/clsx@2.1.1"]);
    const manifest = buildDistributionManifest(entries);
    expect(manifest.components.some((c) => c.name === "clsx")).toBe(false);
    expect(manifest.excluded.some((c) => c.name === "clsx")).toBe(true);
  });

  it("Próba negatywna: incompatible license on a shipping crate blocks the gate", () => {
    const inputs = baseInputs();
    inputs.crateMeta["serde@1.0.230"] = {
      license: "GPL-2.0-only",
      author: "serde contributors",
      distribution: "crates.io",
    };
    const gate = evaluateProvenance(buildProvenanceRegister(inputs));
    expect(gate.ok).toBe(false);
    expect(gate.unresolvedShipping.map((e) => e.id)).toEqual(["pkg:cargo/serde@1.0.230"]);
  });

  it("Próba negatywna: unregistered asset file is unresolved until a material record exists", () => {
    const inputs = baseInputs();
    inputs.assetFiles.push("apps/web/public/third-party-font.woff2");
    const entries = buildProvenanceRegister(inputs);
    const gate = evaluateProvenance(entries);
    expect(gate.ok).toBe(false);
    expect(gate.unresolvedShipping.map((e) => e.id)).toEqual([
      "material:apps/web/public/third-party-font.woff2",
    ]);
    // Adding a reviewed record with an approved license resolves it.
    inputs.materials.push({
      path: "apps/web/public/third-party-font.woff2",
      name: "third-party font",
      author: "Font Author",
      license: "OFL-1.1",
      distribution: "this repository",
      version: "1.0",
    });
    const resolved = evaluateProvenance(buildProvenanceRegister(inputs));
    expect(resolved.ok).toBe(true);
  });

  it("dev-only component with unknown license is recorded but does not block distribution", () => {
    const inputs = baseInputs();
    inputs.npmMeta["vitest@5.1.2"] = { license: null, author: null, distribution: "npm registry" };
    const entries = buildProvenanceRegister(inputs);
    const gate = evaluateProvenance(entries);
    expect(gate.ok).toBe(true);
    expect(gate.excluded.map((e) => e.id)).toEqual(["pkg:npm/vitest@5.1.2"]);
    expect(buildDistributionManifest(entries).components.some((c) => c.name === "vitest")).toBe(false);
  });

  it("a closed own package is listed, does not block and never enters the distribution manifest", () => {
    const inputs = baseInputs();
    const closed = { version: "0.1.0", license: "UNLICENSED", author: "whereapp", distribution: "this repository" };
    inputs.workspaceMeta["@layouthero/closed-part"] = { ...closed };
    expect(evaluateProvenance(buildProvenanceRegister(inputs)).ok).toBe(false);

    inputs.workspaceMeta["@layouthero/closed-part"] = { ...closed, closed: true };
    const entries = buildProvenanceRegister(inputs);
    expect(evaluateProvenance(entries).ok).toBe(true);
    const manifest = buildDistributionManifest(entries);
    expect(manifest.components.some((c) => c.name === "@layouthero/closed-part")).toBe(false);
    expect(manifest.excluded.map((c) => c.name)).toEqual(["@layouthero/closed-part"]);
  });

  it("the exception for closed packages covers only the named package, at its path, private and unlicensed", () => {
    const list = [{ name: "@layouthero/closed-part", path: "packages/closed-part" }];
    const found = { name: "@layouthero/closed-part", path: "packages/closed-part", private: true, license: "UNLICENSED" };
    expect(isClosedPackage(list, found)).toBe(true);
    expect(isClosedPackage([], found)).toBe(false);
    expect(isClosedPackage(list, { ...found, name: "@layouthero/other" })).toBe(false);
    expect(isClosedPackage(list, { ...found, path: "packages/other" })).toBe(false);
    expect(isClosedPackage(list, { ...found, private: false })).toBe(false);
    expect(isClosedPackage(list, { ...found, license: null })).toBe(false);
    expect(isClosedPackage(list, { ...found, license: "GPL-2.0-only" })).toBe(false);
  });
});
