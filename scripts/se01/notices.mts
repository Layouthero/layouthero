// SE01 — third-party notices for the production web build.
// Components come from the real production dependency trees:
//   - JavaScript: `pnpm --filter web list --prod` (every package reachable from apps/web dependencies;
//     workspace packages are LayoutHero itself and are skipped; @types/* are type-only and never bundled)
//   - Rust: `cargo metadata --filter-platform wasm32-unknown-unknown` for lh-adapter and the picture
//     encoders, normal dependency edges only (what is compiled into their wasm files; dev- and build-only
//     crates are not linked in)
//   - A library compiled into a wasm file that an npm package ships is named in BUILT_INTO
// Licence texts are read from the installed package / crate sources. Nothing is invented: a component
// without a licence file is listed with its declared SPDX expression and says so.
// No timestamps or absolute paths: the output is a pure function of the lockfiles.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const NOTICES_FILE = "apps/web/public/THIRD-PARTY-NOTICES.txt";

export interface LicenseFile {
  name: string;
  text: string;
}

export interface NoticeComponent {
  ecosystem: "npm" | "cargo";
  name: string;
  version: string;
  /** Declared SPDX expression (or "UNKNOWN"). */
  license: string;
  url: string;
  files: LicenseFile[];
}

const LICENSE_NAME = /^(licen[sc]e|copying|unlicen[sc]e|notice|patents)([-_. ].*)?$/i;
const MAX_LICENSE_BYTES = 200_000;

function run(command: string, args: string[]): string {
  return execFileSync(command, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

function normalize(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
}

function readLicenseFiles(dir: string): LicenseFile[] {
  const files: LicenseFile[] = [];
  for (const name of readdirSync(dir).sort()) {
    const full = join(dir, name);
    if (!LICENSE_NAME.test(name)) continue;
    const stat = statSync(full);
    if (!stat.isFile() || stat.size > MAX_LICENSE_BYTES) continue;
    const text = normalize(readFileSync(full, "utf8"));
    if (text) files.push({ name, text });
  }
  return files;
}

function repoUrl(manifest: Record<string, unknown>): string {
  const repo = manifest["repository"];
  const raw = typeof repo === "string" ? repo : repo && typeof repo === "object" ? (repo as Record<string, unknown>)["url"] : undefined;
  const value = typeof raw === "string" ? raw : typeof manifest["homepage"] === "string" ? (manifest["homepage"] as string) : "";
  return value.replace(/^git\+/, "").replace(/\.git$/, "");
}

function licenseOfNpm(manifest: Record<string, unknown>): string {
  const license = manifest["license"];
  if (typeof license === "string") return license;
  if (license && typeof license === "object" && typeof (license as Record<string, unknown>)["type"] === "string") {
    return (license as Record<string, unknown>)["type"] as string;
  }
  return "UNKNOWN";
}

interface PnpmNode {
  version?: string;
  path?: string;
  dependencies?: Record<string, PnpmNode>;
}

/** Own closed packages. The app takes them in by path, so its own tree does not name them. A copy without the list has none. */
function closedPackageNames(): string[] {
  const list = join(ROOT, "open-source/closed-packages.json");
  if (!existsSync(list)) return [];
  return (JSON.parse(readFileSync(list, "utf8")) as { packages: Array<{ name: string }> }).packages.map((entry) => entry.name);
}

/** License files of libraries inside the wasm of an npm package, which stand below the package's root. */
const BUILT_INTO: Readonly<Record<string, readonly string[]>> = {
  // libwebp, the WebP encoder. The module reports version 1.1.0; the notes of the package say 1.0.2.
  "@jsquash/webp": ["codec/LICENSE.codec.md"],
};

const builtInto = (name: string, dir: string): LicenseFile[] => (BUILT_INTO[name] ?? []).map((path) => ({ name: path, text: normalize(readFileSync(join(dir, path), "utf8")) }));

/** JavaScript packages of the production tree of apps/web (third-party only). */
export function collectNpmComponents(): NoticeComponent[] {
  const filters = ["web", ...closedPackageNames()].flatMap((name) => ["--filter", name]);
  const out = JSON.parse(run("pnpm", [...filters, "list", "--prod", "--depth", "Infinity", "--json"])) as Array<{ dependencies?: Record<string, PnpmNode> }>;
  const found = new Map<string, NoticeComponent>();
  const walk = (deps: Record<string, PnpmNode> | undefined): void => {
    for (const [name, node] of Object.entries(deps ?? {})) {
      const isWorkspace = typeof node.version === "string" && node.version.startsWith("link:");
      if (!isWorkspace && !name.startsWith("@types/") && node.path && node.version) {
        const key = `${name}@${node.version}`;
        if (!found.has(key)) {
          const manifest = JSON.parse(readFileSync(join(node.path, "package.json"), "utf8")) as Record<string, unknown>;
          found.set(key, {
            ecosystem: "npm",
            name,
            version: node.version,
            license: licenseOfNpm(manifest),
            url: repoUrl(manifest),
            files: [...readLicenseFiles(node.path), ...builtInto(name, node.path)],
          });
        }
      }
      walk(node.dependencies);
    }
  };
  for (const project of out) walk(project.dependencies);
  return [...found.values()];
}

interface CargoPackage {
  id: string;
  name: string;
  version: string;
  source: string | null;
  license: string | null;
  repository: string | null;
  manifest_path: string;
}

/** The crates of LayoutHero that are built into a wasm file of the web build. */
const WASM_CRATES = ["lh-adapter", "lh-encode-jpg", "lh-encode-avif"];

/** Crates compiled into the production WASM (third-party only). */
export function collectCargoComponents(): NoticeComponent[] {
  const meta = JSON.parse(
    run("cargo", ["metadata", "--format-version", "1", "--locked", "--offline", "--filter-platform", "wasm32-unknown-unknown"]),
  ) as {
    packages: CargoPackage[];
    resolve: { nodes: Array<{ id: string; deps: Array<{ pkg: string; dep_kinds: Array<{ kind: string | null }> }> }> };
  };
  const byId = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const stack = WASM_CRATES.map((name) => {
    const root = meta.packages.find((p) => p.name === name);
    if (!root) throw new Error(`${name} not found in cargo metadata`);
    return root.id;
  });
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)?.deps ?? []) {
      if (dep.dep_kinds.some((kind) => kind.kind === null)) stack.push(dep.pkg);
    }
  }
  const out: NoticeComponent[] = [];
  for (const id of seen) {
    const pkg = byId.get(id)!;
    if (pkg.source === null) continue; // workspace crates are LayoutHero itself
    out.push({
      ecosystem: "cargo",
      name: pkg.name,
      version: pkg.version,
      license: pkg.license ?? "UNKNOWN",
      url: pkg.repository ?? "",
      files: readLicenseFiles(dirname(pkg.manifest_path)),
    });
  }
  return out;
}

export function collectComponents(): NoticeComponent[] {
  return [...collectNpmComponents(), ...collectCargoComponents()].sort(
    (a, b) => a.ecosystem.localeCompare(b.ecosystem) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version),
  );
}

/** One line per component; the test parses exactly this shape. */
export function componentId(c: Pick<NoticeComponent, "ecosystem" | "name" | "version">): string {
  return `${c.ecosystem}:${c.name}@${c.version}`;
}

/** The icon sets whose drawings the build carries, read from the record and the license texts beside the data. */
export interface NoticeIconSet {
  name: string;
  version: string;
  license: string;
  url: string;
  text: string;
}

export function collectIconSets(): NoticeIconSet[] {
  const dir = join(ROOT, "packages/core/data/icons");
  const { packages } = JSON.parse(readFileSync(join(dir, "record.json"), "utf8")) as { packages: Array<Omit<NoticeIconSet, "text">> };
  return packages.map(({ name, version, license, url }) => {
    const set = name.includes("phosphor") ? "phosphor" : "lucide";
    return { name, version, license, url, text: normalize(readFileSync(join(dir, `LICENSE-${set}.txt`), "utf8")) };
  });
}

export function renderNotices(components: NoticeComponent[], iconSets: NoticeIconSet[] = collectIconSets()): string {
  const textIds = new Map<string, string>();
  const texts: Array<{ id: string; text: string }> = [];
  const idOf = (text: string): string => {
    const hash = createHash("sha256").update(text).digest("hex").slice(0, 12);
    if (!textIds.has(hash)) {
      textIds.set(hash, `T-${hash}`);
      texts.push({ id: `T-${hash}`, text });
    }
    return textIds.get(hash)!;
  };
  const lines: string[] = [
    "LayoutHero — third-party notices",
    "",
    "LayoutHero itself is licensed AGPL-3.0-only (see LICENSE and the source link in Help).",
    "The components below are included in the production web build: JavaScript packages bundled into the",
    "app and Rust crates compiled into its WebAssembly files: the engine and the JPG and AVIF encoders. The",
    "WebP encoder is libwebp 1.1.0, inside @jsquash/webp. Generated by scripts/se01/build-notices.mts from",
    "pnpm-lock.yaml and Cargo.lock; licence texts are copied from each component's own source.",
    "",
    "== Components ==",
    "Format: - <ecosystem>:<name>@<version> | <declared licence> | <licence texts> | <source>",
    "",
  ];
  for (const c of components) {
    const refs = c.files.map((file) => `${idOf(file.text)}(${file.name})`);
    lines.push(
      `- ${componentId(c)} | ${c.license} | ${refs.length > 0 ? refs.join(" ") : "no licence file in the published source; declared licence above"} | ${c.url || "-"}`,
    );
  }
  lines.push("", "== Icon sets ==", "Drawings of icons that the app ships as data. Brand logos are left out.", "");
  for (const set of iconSets) lines.push(`- icons:${set.name}@${set.version} | ${set.license} | ${idOf(set.text)}(LICENSE) | ${set.url}`);
  lines.push("", "== Licence texts ==", "");
  for (const { id, text } of texts.sort((a, b) => a.id.localeCompare(b.id))) {
    lines.push(`----- ${id} -----`, text, "");
  }
  return lines.join("\n");
}

/** Component ids listed in a rendered notices file. */
export function parseNoticeIds(rendered: string): string[] {
  return rendered
    .split("\n")
    .map((line) => /^- ((?:npm|cargo):\S+) \|/.exec(line)?.[1])
    .filter((id): id is string => Boolean(id));
}

/** Ids of components that have no entry in the rendered notices (the gate the test enforces). */
export function missingNotices(components: Array<Pick<NoticeComponent, "ecosystem" | "name" | "version">>, rendered: string): string[] {
  const listed = new Set(parseNoticeIds(rendered));
  return components.map(componentId).filter((id) => !listed.has(id));
}

export function noticesPath(): string {
  return join(ROOT, NOTICES_FILE);
}

export function readCommittedNotices(): string | null {
  return existsSync(noticesPath()) ? readFileSync(noticesPath(), "utf8") : null;
}
