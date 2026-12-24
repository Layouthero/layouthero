// C5-02 — real restore drill: pack a .lhproj archive, write it to a temp dir,
// read it back, restore, and compare revisions/assets/hashes. Corrupted and
// truncated copies must be rejected. Writes restore-drill.json evidence.
//
// Run: pnpm --filter @layouthero/core exec vitest run --root <repo> scripts/c5-02/restore-drill.test.ts
import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packArchive, unpackArchiveBytes, hashBytes } from "../../packages/core/src/archive";

// Committed C5-02 evidence is regenerated only on request (C5_02_WRITE=1): a normal run writes to a
// temp dir, because timestamps and durations differ on every run.
const EVIDENCE_DIR =
  process.env.C5_02_WRITE === "1"
    ? fileURLToPath(new URL("../../docs/competitive/evidence/C5-02/", import.meta.url))
    : join(tmpdir(), "layouthero-c5-02");

interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

describe("C5-02 restore drill (.lhproj pack → temp file → restore)", () => {
  it("restores revision, assets and hashes; rejects corrupted/truncated copies", async () => {
    const checks: Check[] = [];
    const check = (name: string, ok: boolean, detail: string) => {
      checks.push({ name, ok, detail });
      return ok;
    };

    // Fixture: two content-addressed assets, one token, revision 7.
    const assetA = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#3366ff"/></svg>',
    );
    const assetB = new TextEncoder().encode("c5-02-restore-drill-raster-placeholder-bytes");
    const shaA = await hashBytes(assetA);
    const shaB = await hashBytes(assetB);

    const document = {
      manifest: {
        format_version: 1,
        document_id: { value: "doc-c5-02" },
        project_id: { value: "proj-c5-02" },
        title: "C5-02 restore drill",
        revision: 7,
        pages: [
          {
            id: { value: "page-1" },
            nodes: [
              { id: { value: "node-1" }, asset_ref: shaA },
              { id: { value: "node-2" }, asset_ref: shaB, token_bindings: { fill: { value: "tok-1" } } },
            ],
          },
        ],
      },
      tokens: [{ id: { value: "tok-1" }, value: "#3366ff" }],
      components: [],
    };

    const manifest = {
      assets: {
        [shaA]: { sha256: shaA, mime_type: "image/svg+xml", byte_size: assetA.byteLength, dimensions: { width: 16, height: 16 } },
        [shaB]: { sha256: shaB, mime_type: "image/png", byte_size: assetB.byteLength, dimensions: { width: 8, height: 8 } },
      },
    };

    const packed = await packArchive({ document, assets: { [shaA]: assetA, [shaB]: assetB }, manifest });
    check("pack", packed.ok && !!packed.bytes, packed.ok ? `packed ${packed.bytes!.byteLength} bytes` : packed.errors.join("; "));
    expect(packed.ok).toBe(true);

    // Real filesystem round-trip through a temp dir.
    const tempDir = mkdtempSync(join(tmpdir(), "lh-c5-02-restore-"));
    const archiveFile = join(tempDir, "drill.lhproj");
    writeFileSync(archiveFile, packed.bytes!);
    const reread = new Uint8Array(readFileSync(archiveFile));
    const archiveSha = await hashBytes(reread);
    check("temp-file-roundtrip", reread.byteLength === packed.bytes!.byteLength && (await hashBytes(packed.bytes!)) === archiveSha, `${archiveFile} sha256=${archiveSha}`);

    const restored = await unpackArchiveBytes(reread);
    check("restore-ok", restored.ok, restored.ok ? "unpackArchiveBytes ok" : restored.errors.join("; "));
    expect(restored.ok).toBe(true);

    const summary = restored.archive!.manifest.document!;
    const revisionOk = summary.revision === 7 && summary.document_id === "doc-c5-02" && summary.project_id === "proj-c5-02";
    check("revision-identity", revisionOk, `revision=${summary.revision} document_id=${summary.document_id} project_id=${summary.project_id}`);
    expect(revisionOk).toBe(true);

    const assetsOk =
      restored.archive!.assets[shaA] !== undefined &&
      restored.archive!.assets[shaB] !== undefined &&
      Buffer.from(restored.archive!.assets[shaA]).equals(Buffer.from(assetA)) &&
      Buffer.from(restored.archive!.assets[shaB]).equals(Buffer.from(assetB));
    check("asset-bytes", assetsOk, `restored ${Object.keys(restored.archive!.assets).length} assets byte-identical`);
    expect(assetsOk).toBe(true);

    const deps = restored.archive!.manifest.dependencies!;
    const depsOk = deps.assets.includes(shaA) && deps.assets.includes(shaB) && deps.tokens.includes("tok-1");
    check("dependency-summary", depsOk, `assets=${deps.assets.length} tokens=${deps.tokens.join(",")}`);
    expect(depsOk).toBe(true);

    // Corrupted copy: flip the last byte (inside the final asset payload).
    const corrupted = reread.slice();
    corrupted[corrupted.byteLength - 1] ^= 0xff;
    const corruptedResult = await unpackArchiveBytes(corrupted);
    check("corrupt-rejected", !corruptedResult.ok, corruptedResult.ok ? "UNEXPECTED: corrupted archive accepted" : corruptedResult.errors.join("; "));
    expect(corruptedResult.ok).toBe(false);

    // Truncated copy must be rejected.
    const truncated = reread.slice(0, reread.byteLength - 8);
    const truncatedResult = await unpackArchiveBytes(truncated);
    check("truncated-rejected", !truncatedResult.ok, truncatedResult.ok ? "UNEXPECTED: truncated archive accepted" : truncatedResult.errors.join("; "));
    expect(truncatedResult.ok).toBe(false);

    const ok = checks.every((c) => c.ok);
    const report = {
      task: "C5-02",
      drill: "lhproj-pack-temp-file-restore",
      performed_at: new Date().toISOString(),
      temp_dir: tempDir,
      archive_file: archiveFile,
      archive: { byte_length: reread.byteLength, sha256: archiveSha },
      restored: {
        revision: summary.revision,
        document_id: summary.document_id,
        project_id: summary.project_id,
        title: summary.title,
        document_sha256: summary.sha256,
        asset_digests: [shaA, shaB],
      },
      checks,
      ok,
    };
    mkdirSync(EVIDENCE_DIR, { recursive: true });
    writeFileSync(join(EVIDENCE_DIR, "restore-drill.json"), JSON.stringify(report, null, 2) + "\n");

    // Temp drill dir is disposable; the evidence file records its path and hashes.
    rmSync(tempDir, { recursive: true, force: true });
    expect(ok).toBe(true);
  });
});
