/**
 * @vitest-environment node
 */
// V5-E03 (0.3.10): a picture or PDF is not made with boxes where Japanese or Korean letters belong, and is
// made once their file is there.
import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CJK_FONTS, cjkFontFile, FORMAT_VERSION, parseId, PINNED_FONT_ID, type Document, type Node } from "@layouthero/core";
import { keptCjkFont, type RustRenderer } from "@layouthero/renderer";
import { collectAuditOptions } from "../canvas/auditInputs.ts";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wasmPath = path.join(webDir, "../../target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const [JA] = CJK_FONTS;
const fontPath = path.join(webDir, "public/fonts", cjkFontFile(JA!));
/** Skipped without the fetched files (node scripts/fonts/fetch-emoji-font.mts); the CI job that has them runs it. */
const describeWasm = fs.existsSync(fontPath) && (fs.existsSync(wasmPath) || process.env.CI) ? describe : describe.skip;

const node = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 60, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});

function japanese(): Document {
  const word = node("word", "text", "card", { text: { characters: "こんにちは世界", font_size: 24, font_id: PINNED_FONT_ID } });
  const frame = node("card", "frame", null, { children: [word.id], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-27T00:00:00Z", updated_at: "2026-12-27T00:00:00Z", active_branch: null, revision: 1, required_features: ["text.cjk.1"],
      pages: [{ id: parseId("page-1"), name: "Page", nodes: [frame, word], ordered_root_ids: [frame.id], export_areas: [{ id: parseId("area"), name: "Card", rect: { x: 0, y: 0, width: 200, height: 60 } }] }],
    },
    tokens: [], components: [], script_fonts: { cjk: "ja" },
  };
}

describeWasm("pictures with Japanese letters (V5-E03, 0.3.10)", () => {
  const bytes = () => new Uint8Array(fs.readFileSync(wasmPath));
  const exported = async () => {
    const renderer = await openCanvasRenderer(bytes());
    try {
      return await exportAreasToPng({ document: japanese(), pageId: "page-1", scale: 1, renderer });
    } finally {
      renderer.dispose();
    }
  };

  // The order matters: once a font is kept, this thread has it.
  it("are refused while the file cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    const result = await exported();
    vi.unstubAllGlobals();
    expect(result.ok ? "exported" : result.error).toMatch(/japanese|japońskie/i);
  }, 120_000);

  it("Review reads the file before it measures, and the picture is made then", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(new Uint8Array(fs.readFileSync(path.join(webDir, "public", url.slice(1)))))));
    const missing: string[] = [];
    await collectAuditOptions(japanese(), undefined, async () => {
      const renderer = await openCanvasRenderer(bytes());
      return {
        ...renderer,
        projectShapes: (...args: Parameters<RustRenderer["projectShapes"]>) => {
          const scene = renderer.projectShapes(...args);
          missing.push(...scene.diagnostics.filter((item) => item.code.endsWith("FONT_MISSING") || item.code === "MISSING_GLYPH").map((item) => item.code));
          return scene;
        },
        dispose: () => renderer.dispose(),
      };
    });
    expect(keptCjkFont(JA!)?.length).toBe(JA!.bytes);
    expect(missing).toEqual([]);
    vi.unstubAllGlobals();
    const result = await exported();
    expect(result.ok && result.files.length).toBe(1);
  }, 120_000);
});
