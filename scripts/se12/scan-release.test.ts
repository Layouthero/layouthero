// SE12 — scan real release artifacts (apps/web/dist) for secrets.
// Run after `pnpm run build`:
//   node scripts/se12/scan-release.mjs
// or directly:
//   pnpm --filter @layouthero/secrets exec vitest run --root <repo> scripts/se12/scan-release.test.ts
// Writes docs/production-plan/evidence/SE12/release-scan.json and fails on findings.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { scanReleaseArtifacts } from "../../packages/secrets/src/releaseScan";

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const DIST = join(ROOT, "apps/web/dist");
// Committed SE12 evidence is regenerated only on request (SE12_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
const EVIDENCE_DIR =
  process.env.SE12_WRITE === "1"
    ? join(ROOT, "docs/production-plan/evidence/SE12")
    : join(tmpdir(), "layouthero-se12");

const TEXT_EXTENSIONS = new Set([".html", ".js", ".mjs", ".css", ".json", ".map", ".svg", ".txt", ".xml", ".webmanifest"]);

function collectFiles(dir: string): Array<{ path: string; content: string }> {
  const files: Array<{ path: string; content: string }> = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(full));
      continue;
    }
    const dot = entry.name.lastIndexOf(".");
    if (dot === -1 || !TEXT_EXTENSIONS.has(entry.name.slice(dot).toLowerCase())) continue;
    files.push({ path: relative(ROOT, full), content: readFileSync(full, "utf8") });
  }
  return files;
}

describe("SE12 release artifact secret scan", () => {
  it("scans the built web release artifacts and fails on any finding", () => {
    if (!existsSync(DIST)) {
      throw new Error("apps/web/dist missing — run `pnpm run build` before the release scan");
    }
    const files = collectFiles(DIST);
    expect(files.length).toBeGreaterThan(0);
    const result = scanReleaseArtifacts(files);

    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(
      join(EVIDENCE_DIR, "release-scan.json"),
      JSON.stringify(
        {
          schema: "layouthero-se12-release-scan/1",
          generatedAt: new Date().toISOString(),
          scannedFiles: result.scannedFiles,
          ok: result.ok,
          findings: result.findings,
        },
        null,
        2,
      ) + "\n",
    );
    console.log(`[se12-scan] files=${result.scannedFiles} ok=${result.ok} findings=${result.findings.length}`);
    expect(result.findings).toEqual([]);
    expect(result.ok).toBe(true);
  });
});
