import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fromJson, toJson } from "@layouthero/core";
import { openRustRenderer } from "@layouthero/renderer";
import { expect, it } from "vitest";
import { parseRecoveryBundle } from "../storage/serialization.ts";

const repo = fileURLToPath(new URL("../../../../", import.meta.url));
const evidence = join(repo, "docs/production-plan/evidence/M1-12");
// Committed M1-12 outputs are regenerated only on request (M1_12_WRITE=1): a normal run writes to a
// temp dir. recovery-export.json is a committed input and is always read from `evidence`.
const outDir = process.env.M1_12_WRITE === "1" ? evidence : join(tmpdir(), "layouthero-m1-12-out");

it("renders the actual browser recovery export identically in native CLI and WASM", async () => {
  const bundle = parseRecoveryBundle(readFileSync(join(evidence, "recovery-export.json"), "utf8"));
  if (!bundle.ok) throw bundle.error;
  const { activeSnapshot: snapshot } = bundle.value.bundle;

  const scratch = mkdtempSync(join(tmpdir(), "layouthero-m1-12-"));
  const wasm = readFileSync(join(repo, "apps/web/dist/lh_adapter.wasm"));
  const renderer = await openRustRenderer(wasm);
  try {
    const width = 1280;
    const height = 720;
    const scene = renderer.project(bundle.value.activeDocument, width, height);
    expect(scene.revision).toBe(snapshot.documentRevision);
    expect(scene.nodes.some((node) => node.painted)).toBe(true);
    writeFileSync(join(scratch, "recovered.json"), snapshot.documentJson);
    execFileSync(join(repo, "target/release/lh-cli"), [
      "--root", scratch, "--json", "render", "recovered.json",
      "--width", String(width), "--height", String(height), "--png", "native.png",
    ], { cwd: scratch });
    const nativePng = readFileSync(join(scratch, "native.png"));
    const wasmPng = Buffer.from(scene.png);
    expect(nativePng.equals(wasmPng)).toBe(true);

    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, "headless-render.png"), nativePng);
    writeFileSync(join(outDir, "headless-render-recovery.png"), wasmPng);
    writeFileSync(join(outDir, "headless-render-report.json"), JSON.stringify({
      ok: true,
      source: "Playwright recovery export",
      revision: scene.revision,
      nodes: scene.nodes.length,
      viewport: [width, height],
      pngBytes: nativePng.length,
      nativeAndWasmPngByteIdentical: true,
    }, null, 2) + "\n");
  } finally {
    renderer.dispose();
    rmSync(scratch, { recursive: true, force: true });
  }
});

it("selects the same single page in native CLI --page and the web projection view", async () => {
  const document = fromJson(
    readFileSync(join(repo, "benchmarks/native/cli/fixtures/two-pages-overlap.json"), "utf8"),
  );
  const scratch = mkdtempSync(join(tmpdir(), "layouthero-page-selection-"));
  const wasm = readFileSync(join(repo, "apps/web/dist/lh_adapter.wasm"));
  const renderer = await openRustRenderer(wasm);
  try {
    const width = 64;
    const height = 48;
    writeFileSync(join(scratch, "two-pages.json"), toJson(document));
    const nativePngs: Buffer[] = [];
    for (const page of document.manifest.pages) {
      const pageId = page.id.value;
      const pageView = { ...document, manifest: { ...document.manifest, pages: [page] } };
      const webScene = renderer.projectShapes(pageView, width, height);
      execFileSync(join(repo, "target/release/lh-cli"), [
        "--root", scratch, "--json", "render", "two-pages.json",
        "--width", String(width), "--height", String(height),
        "--page", pageId,
        "--png", `native-${pageId}.png`,
        "--scene", `native-${pageId}.scene.json`,
      ], { cwd: scratch });
      const nativePng = readFileSync(join(scratch, `native-${pageId}.png`));
      const nativeScene = JSON.parse(
        readFileSync(join(scratch, `native-${pageId}.scene.json`), "utf8"),
      );
      expect(nativePng.equals(Buffer.from(webScene.png))).toBe(true);
      expect(nativeScene.nodes).toEqual(webScene.nodes);
      expect(nativeScene.nodes.map((node: { id: string }) => node.id)).toContain(
        pageId === "page-1" ? "root-1" : "root-2",
      );
      nativePngs.push(nativePng);
    }
    expect(nativePngs).toHaveLength(2);
    expect(nativePngs[0]!.equals(nativePngs[1]!)).toBe(false);
  } finally {
    renderer.dispose();
    rmSync(scratch, { recursive: true, force: true });
  }
});
