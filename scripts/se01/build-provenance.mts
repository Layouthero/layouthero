#!/usr/bin/env node
// SE01 — build the provenance register from pnpm-lock.yaml and Cargo.lock.
// Licenses are read from real installed package manifests and cached crate
// sources (never invented); missing rights stay NOASSERTION and are excluded
// from the distribution manifest. Exits non-zero when a shipping component
// has unresolved rights, so CI fails on unknown licenses.
//
// Run: node scripts/se01/build-provenance.ts [--out-dir docs/security]
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildDistributionManifest,
  buildProvenanceRegister,
  evaluateProvenance,
  isClosedPackage,
  parseCargoLock,
  parsePnpmLock,
} from "../../packages/quality/src/provenance.ts";
import type { ClosedPackage, ComponentMeta, MaterialRecord } from "../../packages/quality/src/provenance.ts";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function fail(message: string): never {
  console.error(`[se01] FAIL: ${message}`);
  process.exit(1);
}

function readLicenseFromManifest(manifest: Record<string, unknown>): string | null {
  if (typeof manifest["license"] === "string") return manifest["license"] as string;
  const license = manifest["license"];
  if (license && typeof license === "object" && typeof (license as Record<string, unknown>)["type"] === "string") {
    return (license as Record<string, unknown>)["type"] as string;
  }
  if (Array.isArray(manifest["licenses"]) && manifest["licenses"].length > 0) {
    const parts = (manifest["licenses"] as Array<Record<string, unknown> | string>)
      .map((entry) => (typeof entry === "string" ? entry : entry["type"]))
      .filter((entry): entry is string => typeof entry === "string");
    if (parts.length > 0) return parts.join(" OR ");
  }
  return null;
}

function readAuthor(manifest: Record<string, unknown>): string | null {
  const author = manifest["author"];
  if (typeof author === "string") return author;
  if (author && typeof author === "object" && typeof (author as Record<string, unknown>)["name"] === "string") {
    return (author as Record<string, unknown>)["name"] as string;
  }
  return null;
}

// --- npm metadata from the installed tree (matches the frozen lockfile) ----
const npmMeta: Record<string, ComponentMeta> = {};
const pnpmDir = join(ROOT, "node_modules/.pnpm");
if (!existsSync(pnpmDir)) fail("node_modules/.pnpm missing — run pnpm install --frozen-lockfile first");
for (const entry of readdirSync(pnpmDir)) {
  const nm = join(pnpmDir, entry, "node_modules");
  if (!existsSync(nm)) continue;
  for (const scope of readdirSync(nm)) {
    const names = scope.startsWith("@")
      ? readdirSync(join(nm, scope)).map((name) => `${scope}/${name}`)
      : [scope];
    for (const name of names) {
      const manifestPath = join(nm, name, "package.json");
      if (!existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
        const version = typeof manifest["version"] === "string" ? (manifest["version"] as string) : null;
        const realName = typeof manifest["name"] === "string" ? (manifest["name"] as string) : name;
        if (!version) continue;
        npmMeta[`${realName}@${version}`] = {
          license: readLicenseFromManifest(manifest),
          author: readAuthor(manifest),
          distribution: "npm registry (version pinned in pnpm-lock.yaml)",
        };
      } catch {
        // Unreadable manifest: leave the component without metadata (NOASSERTION).
      }
    }
  }
}

// --- workspace packages -----------------------------------------------------
const workspaceMeta: Record<string, ComponentMeta & { version: string }> = {};
const workspaceNames = new Set<string>();
// Own packages closed by a decision of the owner. A copy without this file has no exception.
const closedFile = join(ROOT, "open-source/closed-packages.json");
const closedPackages = existsSync(closedFile)
  ? (JSON.parse(readFileSync(closedFile, "utf8")) as { packages: ClosedPackage[] }).packages
  : [];
const workspaceDirs = ["apps/web", ...readdirSync(join(ROOT, "packages")).map((name) => `packages/${name}`)];
for (const dir of workspaceDirs) {
  const manifestPath = join(ROOT, dir, "package.json");
  if (!existsSync(manifestPath)) continue;
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  const name = manifest["name"] as string;
  const version = (manifest["version"] as string) ?? "0.0.0";
  workspaceNames.add(name);
  const license = readLicenseFromManifest(manifest);
  workspaceMeta[name] = {
    version,
    license,
    author: "whereapp",
    distribution: `this repository (${dir})`,
    closed: isClosedPackage(closedPackages, { name, path: dir, private: manifest["private"] === true, license }),
  };
}

// --- crate metadata from workspace manifests + cargo registry cache --------
const cargoLockText = readFileSync(join(ROOT, "Cargo.lock"), "utf8");
const cargoLock = parseCargoLock(cargoLockText);
const crateMeta: Record<string, ComponentMeta> = {};
const registrySrc = join(homedir(), ".cargo/registry/src");
const registryDirs = existsSync(registrySrc)
  ? readdirSync(registrySrc).map((name) => join(registrySrc, name))
  : [];
const workspaceCargoDirs = readdirSync(join(ROOT, "benchmarks/native")).map((name) =>
  join(ROOT, "benchmarks/native", name),
);
for (const pkg of cargoLock) {
  const key = `${pkg.name}@${pkg.version}`;
  if (pkg.source === null) {
    for (const dir of workspaceCargoDirs) {
      const manifestPath = join(dir, "Cargo.toml");
      if (!existsSync(manifestPath)) continue;
      const text = readFileSync(manifestPath, "utf8");
      const nameMatch = /^\s*name\s*=\s*"([^"]+)"/m.exec(text);
      if (nameMatch?.[1] !== pkg.name) continue;
      const license = /^\s*license\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? null;
      crateMeta[key] = {
        license,
        author: "whereapp",
        distribution: `this repository (${relative(ROOT, dir)})`,
      };
      break;
    }
    continue;
  }
  for (const dir of registryDirs) {
    const manifestPath = join(dir, `${pkg.name}-${pkg.version}`, "Cargo.toml");
    if (!existsSync(manifestPath)) continue;
    const text = readFileSync(manifestPath, "utf8");
    const license = /^\s*license\s*=\s*"([^"]+)"/m.exec(text)?.[1] ?? null;
    const authorsBlock = /^\s*authors\s*=\s*\[([^\]]*)\]/m.exec(text)?.[1];
    const author = authorsBlock
      ? authorsBlock
          .split(",")
          .map((part) => part.trim().replace(/^"|"$/g, ""))
          .filter((part) => part.length > 0)
          .join(", ") || null
      : null;
    crateMeta[key] = {
      license,
      author,
      distribution: "crates.io (version pinned in Cargo.lock)",
    };
    break;
  }
}

// --- shipping crate graph (normal deps only, per release target) -----------
const shippingCrates = new Set<string>();
function collectCargoTree(args: string[]): void {
  const result = spawnSync("cargo", ["tree", "--locked", "-e", "normal", "--prefix", "none", ...args], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    fail(`cargo tree ${args.join(" ")} failed: ${result.stderr?.slice(0, 1000)}`);
  }
  for (const line of result.stdout.split("\n")) {
    const match = /^([A-Za-z0-9_-]+) v([0-9][^\s]*)/.exec(line.trim());
    if (match) shippingCrates.add(`${match[1]}@${match[2]}`);
  }
}
collectCargoTree(["--target", "wasm32-unknown-unknown", "-p", "lh-adapter"]);
// The picture encoders, each a wasm file of its own.
collectCargoTree(["--target", "wasm32-unknown-unknown", "-p", "lh-encode-jpg", "-p", "lh-encode-avif"]);
collectCargoTree(["-p", "lh-cli"]);

// --- materials: fonts, graphics, templates ---------------------------------
const allMaterials: MaterialRecord[] = [
  {
    // A library inside the wasm file of an npm package, which the lockfile does not name. The module reports
    // 1.1.0; the notes of the package say 1.0.2.
    path: "packages/export/src/encoders.ts",
    name: "libwebp 1.1.0, the WebP encoder in webp_enc.wasm of @jsquash/webp 1.5.0",
    author: "Google Inc. (https://github.com/webmproject/libwebp)",
    license: "BSD-3-Clause",
    distribution: "web build and command line; license text in apps/web/public/THIRD-PARTY-NOTICES.txt",
    version: "1.1.0",
  },
  {
    path: "benchmarks/native/text/fonts/Inter-Regular.ttf",
    name: "Inter Regular (bundled text-engine font)",
    author: "The Inter Project Authors (https://github.com/rsms/inter)",
    license: "OFL-1.1",
    distribution: "this repository; notice: benchmarks/native/text/fonts/OFL.txt",
    version: null,
  },
  ...["Medium", "SemiBold", "Bold"].map((weight) => ({
    path: `benchmarks/native/text/fonts/Inter-${weight}.ttf`,
    name: `Inter ${weight} (bundled text-engine font)`,
    author: "The Inter Project Authors (https://github.com/rsms/inter)",
    license: "OFL-1.1",
    distribution: "this repository; notice: benchmarks/native/text/fonts/OFL.txt",
    version: null,
  })),
  {
    path: "benchmarks/native/text/fonts/NotoSansHebrew-Regular.ttf",
    name: "Noto Sans Hebrew Regular (bundled text-engine font)",
    author: "The Noto Project Authors (https://github.com/notofonts/hebrew)",
    license: "OFL-1.1",
    distribution: "this repository; notice: benchmarks/native/text/fonts/NotoSansHebrew-OFL.txt",
    version: null,
  },
  {
    path: "benchmarks/native/text/fonts/Amiri-Regular.ttf",
    name: "Amiri Regular (bundled text-engine font)",
    author: "The Amiri Project Authors (https://github.com/aliftype/amiri)",
    license: "OFL-1.1",
    distribution: "this repository; notice: benchmarks/native/text/fonts/Amiri-OFL.txt",
    version: null,
  },
  {
    path: "apps/web/public/favicon.svg",
    name: "LayoutHero browser icon (original drawing)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (apps/web/public)",
    version: null,
  },
  {
    path: "apps/web/src/test/pictures",
    name: "Test pictures, half red and half blue (made for the tests)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (apps/web/src/test/pictures)",
    version: null,
  },
  {
    path: "apps/web/src/kits",
    name: "Starter kit templates (original code)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (apps/web/src/kits)",
    version: null,
  },
  ...["docs/images", "open-source/files/docs/images"].map((path) => ({
    path,
    name: "Picture of the editor for the README (own screenshot of an own example)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: `this repository (${path})`,
    version: null,
  })),
  {
    path: "design",
    name: "Design references and graphics (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (design/)",
    version: null,
  },
  {
    path: "docs/production-plan/evidence",
    name: "Production evidence screenshots (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (docs/production-plan/evidence)",
    version: null,
  },
  {
    path: "docs/acceptance/evidence",
    name: "Acceptance evidence screenshots (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (docs/acceptance/evidence)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v4-baseline",
    name: "Format baseline set: invented designs and their rendered pictures (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v4-baseline)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-fonts",
    name: "Project fonts baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-fonts)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-text-runs",
    name: "Text styles baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-text-runs)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-paragraphs",
    name: "Paragraphs baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-paragraphs)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-lists",
    name: "Lists baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-lists)",
    version: null,
  },
  {
    path: "packages/core/data/icons",
    name: "Icon sets Lucide 1.96.0 and Phosphor 2.1.1, written as data by scripts/v5-f09/build-icon-data.mts",
    author: "Lucide Icons and Contributors (parts: Cole Bemis); Phosphor Icons",
    license: "ISC AND MIT",
    distribution: "this repository and the web build (license texts in the third-party notices)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-icons",
    name: "Icons baseline: an invented design with drawings of Lucide (ISC) and Phosphor (MIT), and its rendered picture",
    author: "whereapp; icon drawings by Lucide Icons and Contributors and by Phosphor Icons",
    license: "AGPL-3.0-only AND ISC AND MIT",
    distribution: "this repository (packages/core/src/__fixtures__/v41-icons)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-variables",
    name: "Variables baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-variables)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-library",
    name: "Token library baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-library)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-kinds",
    name: "Token kinds baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-kinds)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-styles-corners",
    name: "Saved styles with corners baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-styles-corners)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-path-box",
    name: "Stretched paths baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-path-box)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-modes",
    name: "Modes and saved styles baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-modes)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-components",
    name: "Component properties baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-components)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-component-sets",
    name: "Variants baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-component-sets)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-component-slots",
    name: "Slots baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-component-slots)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-emoji",
    name: "Color emoji baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-emoji)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-cjk",
    name: "Japanese and Korean baseline: an invented design and its picture drawn with box letters (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-cjk)",
    version: null,
  },
  {
    path: "packages/core/src/hanForms.ts",
    name: "Letters of one Chinese only, from the Unihan database 18.0.0 (scripts/fonts/make-han-forms.mts)",
    author: "Unicode, Inc.",
    license: "Unicode-3.0",
    distribution: "this repository and the built app",
    version: "18.0.0",
  },
  {
    path: "packages/core/src/__fixtures__/v41-chinese",
    name: "Chinese baseline: an invented design (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-chinese)",
    version: null,
  },
  {
    path: "benchmarks/native/text/src/emoji_tables.rs",
    name: "Emoji properties of Unicode 16.0, generated from emoji-data.txt by scripts/e03/make-emoji-tables.mjs",
    author: "Unicode, Inc.",
    license: "Unicode-3.0",
    distribution: "this repository; notice: LICENSES/Unicode-3.0.txt",
    version: "16.0",
  },
  {
    path: "packages/core/src/__fixtures__/v41-component-words",
    name: "Component words baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-component-words)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-own-size",
    name: "Own size baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-own-size)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-guides",
    name: "Guides baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-guides)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-grid-tracks",
    name: "Grid tracks baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-grid-tracks)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-grid-place",
    name: "Grid place baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-grid-place)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-structure",
    name: "Page structure baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-structure)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-reading",
    name: "Screen reader baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-reading)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/v41-shapes",
    name: "Shapes baseline: an invented design and its rendered picture (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/v41-shapes)",
    version: null,
  },
  {
    path: "packages/core/src/__fixtures__/fonts",
    name: "Box test fonts and a color test font of squares, generated by scripts/fonts/make-test-fonts.mjs (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (packages/core/src/__fixtures__/fonts)",
    version: null,
  },
  {
    path: "examples/design-check",
    name: "Design check example: invented design and its rendered pictures (original)",
    author: "whereapp",
    license: "AGPL-3.0-only",
    distribution: "this repository (examples/design-check)",
    version: null,
  },
  {
    path: "LICENSES/MIT-legacy.txt",
    name: "Legacy MIT notice for pre-AGPL revisions",
    author: "whereapp",
    license: "MIT",
    distribution: "this repository (LICENSES/)",
    version: null,
  },
  {
    path: "benchmarks/m0/openpencil/evidence",
    name: "OpenPencil benchmark evidence artifacts (not shipped; origin unasserted)",
    author: "unknown",
    license: "NOASSERTION",
    distribution: "benchmark evidence only — excluded from distribution until clarified",
    version: null,
    shipping: false,
  },
];
/** A part of the repository may be left out of a copy; it needs no record there. */
const materials = allMaterials.filter((material) => existsSync(join(ROOT, material.path)));

// --- repo asset scan ---------------------------------------------------------
const ASSET_EXTENSIONS = new Set([".woff", ".woff2", ".ttf", ".otf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".ico", ".svg"]);
// Scan tracked files only, so ignored local artifacts (e.g. benchmark output)
// cannot make the gate differ between a developer checkout and CI.
const tracked = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" });
if (tracked.status !== 0) fail(`git ls-files failed: ${tracked.stderr?.slice(0, 500)}`);
const assetFiles: string[] = tracked.stdout
  .split("\0")
  .filter((path) => {
    const dot = path.lastIndexOf(".");
    return dot !== -1 && ASSET_EXTENSIONS.has(path.slice(dot).toLowerCase());
  });

// --- build register + gate ---------------------------------------------------
const pnpmLock = parsePnpmLock(readFileSync(join(ROOT, "pnpm-lock.yaml"), "utf8"));
const entries = buildProvenanceRegister({
  pnpmLock,
  cargoLock,
  npmMeta,
  crateMeta,
  workspaceMeta,
  shippingCrates,
  workspaceNames,
  materials,
  assetFiles,
});
const gate = evaluateProvenance(entries);
const manifest = buildDistributionManifest(entries);

// --out-dir <dir> | --out-dir=<dir>; relative paths resolve against the cwd. Default: docs/security.
function parseOutDir(argv: string[]): string {
  const i = argv.findIndex((arg) => arg === "--out-dir" || arg.startsWith("--out-dir="));
  if (i < 0) return join(ROOT, "docs/security");
  const value = argv[i]!.startsWith("--out-dir=") ? argv[i]!.slice("--out-dir=".length) : argv[i + 1];
  if (!value || value.startsWith("--")) fail("--out-dir requires a directory");
  return resolve(process.cwd(), value);
}
const outDir = parseOutDir(process.argv.slice(2));
mkdirSync(outDir, { recursive: true });
const baseCommit = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).stdout.trim();
const register = {
  schema: "layouthero-provenance-register/1",
  generatedAt: new Date().toISOString(),
  baseCommit,
  method:
    "pnpm-lock.yaml + Cargo.lock pins; licenses from installed package.json manifests and cached crate Cargo.toml; shipping crate graph from cargo tree -e normal (wasm32 lh-adapter and picture encoders + host lh-cli); materials from repo asset scan",
  counts: {
    entries: entries.length,
    shipping: entries.filter((entry) => entry.shipping).length,
    approvedShipping: manifest.components.length,
    excluded: manifest.excluded.length,
    unresolvedShipping: gate.unresolvedShipping.length,
    assetFilesScanned: assetFiles.length,
  },
  gate: { ok: gate.ok, unresolvedShipping: gate.unresolvedShipping.map((entry) => entry.id) },
  entries,
};
writeFileSync(join(outDir, "provenance-register.json"), JSON.stringify(register, null, 2) + "\n");
writeFileSync(
  join(outDir, "distribution-manifest.json"),
  JSON.stringify(
    {
      schema: "layouthero-distribution-manifest/1",
      generatedAt: register.generatedAt,
      baseCommit,
      components: manifest.components,
      excluded: manifest.excluded,
    },
    null,
    2,
  ) + "\n",
);

console.log(
  `[se01] entries=${entries.length} shipping=${register.counts.shipping} approvedShipping=${manifest.components.length} excluded=${manifest.excluded.length} assets=${assetFiles.length}`,
);
if (!gate.ok) {
  for (const entry of gate.unresolvedShipping) {
    console.error(`[se01] unresolved shipping component: ${entry.id} — ${entry.licenseReason ?? "unknown rights"}`);
  }
  fail("shipping components with unresolved rights are excluded from distribution; clarify before release");
}
const shownDir = outDir === join(ROOT, "docs/security") ? "docs/security" : outDir;
console.log(`[se01] OK: ${shownDir}/provenance-register.json + distribution-manifest.json`);
