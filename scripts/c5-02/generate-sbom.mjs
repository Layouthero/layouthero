#!/usr/bin/env node
// C5-02 — generate sbom.json from real installed workspace dependency data.
// Source: `pnpm -r list --json --depth Infinity` (installed tree, not guesses).
// Licenses are read from each installed package's package.json; missing
// licenses are recorded as NOASSERTION, never invented. Rust crates come from
// the pinned Cargo.lock. No new dependencies are required.
//
// Run: node scripts/c5-02/generate-sbom.mjs
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const OUT_DIR = join(ROOT, "docs/competitive/evidence/C5-02");
const OUT_FILE = join(OUT_DIR, "sbom.json");

function fail(message) {
  console.error(`[sbom] FAIL: ${message}`);
  process.exit(1);
}

const listed = spawnSync("pnpm", ["-r", "list", "--json", "--depth", "Infinity"], {
  cwd: ROOT,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
if (listed.status !== 0) {
  fail(`pnpm -r list failed (exit ${listed.status}): ${listed.stderr?.slice(0, 2000)}`);
}
let projects;
try {
  projects = JSON.parse(listed.stdout);
} catch (cause) {
  fail(`cannot parse pnpm list JSON: ${cause}`);
}
if (!Array.isArray(projects) || projects.length === 0) fail("pnpm list returned no workspaces");

function readLicense(pkgPath) {
  try {
    const manifest = JSON.parse(readFileSync(join(pkgPath, "package.json"), "utf8"));
    if (typeof manifest.license === "string") return manifest.license;
    if (manifest.license && typeof manifest.license.type === "string") return manifest.license.type;
    if (Array.isArray(manifest.licenses) && manifest.licenses.length > 0) {
      return manifest.licenses.map((l) => (typeof l === "string" ? l : l.type)).filter(Boolean).join(" OR ");
    }
  } catch {
    // fall through to NOASSERTION
  }
  return null;
}

// name@version -> component data
const components = new Map();

function addComponent(name, version, path, kind) {
  const key = `${name}@${version}`;
  const existing = components.get(key);
  if (existing) {
    if (kind === "prod") existing.kind = "prod";
    if (path && !existing.path) existing.path = path;
    return;
  }
  components.set(key, { name, version, path: path ?? null, kind });
}

function walkDeps(deps, kind) {
  if (!deps || typeof deps !== "object") return;
  for (const [name, info] of Object.entries(deps)) {
    if (!info || typeof info !== "object") continue;
    const version = info.version;
    if (!version) continue;
    // Workspace links are already emitted as workspace components.
    if (version.startsWith("link:") || version.startsWith("file:")) continue;
    addComponent(name, version, info.path, kind);
    walkDeps(info.dependencies, kind);
  }
}

const workspaceComponents = [];
for (const project of projects) {
  const license = project.path ? readLicense(project.path) : null;
  workspaceComponents.push({
    type: "library",
    "bom-ref": `pkg:npm/${encodeURIComponent(project.name)}@${project.version}`,
    name: project.name,
    version: project.version,
    purl: `pkg:npm/${encodeURIComponent(project.name)}@${project.version}`,
    licenses: license ? [{ license: { id: license } }] : [{ expression: "NOASSERTION" }],
    properties: [{ name: "layouthero:component-kind", value: "workspace" }],
  });
  walkDeps(project.dependencies, "prod");
  walkDeps(project.devDependencies, "dev");
  walkDeps(project.optionalDependencies, "optional");
}

// Rust crates from the pinned Cargo.lock (real, version-locked data).
const cargoComponents = [];
const cargoLockPath = join(ROOT, "Cargo.lock");
if (existsSync(cargoLockPath)) {
  const lock = readFileSync(cargoLockPath, "utf8");
  const blocks = lock.split(/\[\[package\]\]/).slice(1);
  for (const block of blocks) {
    const name = block.match(/^\s*name\s*=\s*"([^"]+)"/m)?.[1];
    const version = block.match(/^\s*version\s*=\s*"([^"]+)"/m)?.[1];
    if (!name || !version) continue;
    cargoComponents.push({
      type: "library",
      "bom-ref": `pkg:cargo/${name}@${version}`,
      name,
      version,
      purl: `pkg:cargo/${name}@${version}`,
      properties: [{ name: "layouthero:component-kind", value: "cargo" }],
    });
  }
}

const npmComponents = [];
let missingLicenses = 0;
for (const comp of components.values()) {
  const license = comp.path ? readLicense(comp.path) : null;
  if (!license) missingLicenses += 1;
  npmComponents.push({
    type: "library",
    "bom-ref": `pkg:npm/${encodeURIComponent(comp.name)}@${comp.version}`,
    name: comp.name,
    version: comp.version,
    purl: `pkg:npm/${encodeURIComponent(comp.name)}@${comp.version}`,
    scope: comp.kind === "dev" ? "optional" : "required",
    licenses: license ? [{ license: { id: license } }] : [{ expression: "NOASSERTION" }],
    properties: [{ name: "layouthero:component-kind", value: comp.kind }],
  });
}
npmComponents.sort((a, b) => a.purl.localeCompare(b.purl));

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.5",
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    tools: [{ name: "scripts/c5-02/generate-sbom.mjs", version: "1.0.0" }],
    component: {
      type: "application",
      "bom-ref": "pkg:npm/layouthero@0.0.0",
      name: "layouthero",
      version: "0.0.0",
      licenses: [{ license: { id: "AGPL-3.0-only" } }],
    },
    properties: [
      { name: "layouthero:source", value: "pnpm -r list --json --depth Infinity (installed tree) + Cargo.lock" },
      { name: "layouthero:workspace-count", value: String(projects.length) },
    ],
  },
  components: [...workspaceComponents, ...npmComponents, ...cargoComponents],
};

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_FILE, JSON.stringify(sbom, null, 2) + "\n");

const prodCount = npmComponents.filter((c) => c.scope === "required").length;
console.log(
  `[sbom] OK: ${OUT_FILE}\n` +
    `[sbom] workspaces=${workspaceComponents.length} npm=${npmComponents.length} (prod=${prodCount}, dev=${npmComponents.length - prodCount}) cargo=${cargoComponents.length} missing-license=${missingLicenses}`,
);
if (npmComponents.length === 0) fail("no npm components collected");
