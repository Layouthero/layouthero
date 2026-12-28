/**
 * @vitest-environment node
 */
// V5-E03: a picture or PDF is not made with boxes where emoji belong because the emoji font did not load.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EMOJI_FONT, FORMAT_VERSION, parseId, PINNED_FONT_ID, type Component, type Document, type Node } from "@layouthero/core";
import { keepEmojiFont } from "@layouthero/renderer";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { rasterizeFrame } from "../play/framePreview.ts";
import { exportAreasToPng } from "./exportAreas.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const node = (id: string, kind: Node["kind"], parent: string | null, extra: Partial<Node> = {}): Node => ({
  id: parseId(id), kind, name: id, parent_id: parent ? parseId(parent) : null, children: [], visible: true, locked: false,
  geometry: { x: 0, y: 0, width: 200, height: 60, rotation: 0 }, layout: { kind: "none" }, size_mode: ["fixed", "fixed"],
  min: [0, 0], max: [4000, 4000], paint: { kind: "solid", r: 0, g: 0, b: 0, a: 255 }, asset_ref: null, component_ref: null,
  overrides: {}, semantic_role: null, ...extra,
});
const text = (id: string, parent: string) => node(id, "text", parent, { text: { characters: "Hi 😀", font_size: 24, font_id: PINNED_FONT_ID } });

function document(child: Node, components: Component[] = []): Document {
  const frame = node("card", "frame", null, { children: [child.id], paint: { kind: "solid", r: 255, g: 255, b: 255, a: 255 } });
  return {
    manifest: {
      format_version: FORMAT_VERSION, document_id: parseId("doc"), project_id: parseId("proj"), title: "T",
      created_at: "2026-12-26T00:00:00Z", updated_at: "2026-12-26T00:00:00Z", active_branch: null, revision: 1, required_features: ["text.emoji.1"],
      pages: [{ id: parseId("page-1"), name: "Page", nodes: [frame, child], ordered_root_ids: [frame.id], export_areas: [{ id: parseId("area"), name: "Card", rect: { x: 0, y: 0, width: 200, height: 60 } }] }],
    },
    tokens: [], components, script_fonts: { emoji: true },
  };
}

const plain = () => document(text("label", "card"));
const inInstance = () =>
  document(node("chip", "instance", "card", { component_ref: parseId("c"), paint: { kind: "none" } }), [
    { id: parseId("c"), name: "Chip", root_node_id: parseId("root"), nodes: [node("root", "frame", null, { children: [parseId("word")], paint: { kind: "none" } }), text("word", "root")], overrides_whitelist: [], variant_axes: [], variants: [] } as unknown as Component,
  ]);

describeWasm("pictures with color emoji (V5-E03)", () => {
  const exported = async (made: Document) => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      return await exportAreasToPng({ document: made, pageId: "page-1", scale: 1, renderer });
    } finally {
      renderer.dispose();
    }
  };

  // The order matters: once a font is kept, this thread has it.
  it.each([["a layer", plain], ["the content of an instance", inInstance]])("are refused without the emoji font, for %s", async (_, made) => {
    const result = await exported(made());
    expect(result.ok ? "exported" : result.error).toMatch(/emoji/i);
  }, 120_000);

  // A screen of Play is looked at, not handed on: with boxes it can still be read and clicked through,
  // offline or on a first visit.
  it("do not take the screens of Play away", async () => {
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const shown = await rasterizeFrame({ document: plain(), frameId: "card", renderer });
      expect(shown.ok ? "drawn" : shown.error).toBe("drawn");
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("are made once the font is there", async () => {
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts/box-color.ttf"))));
    const result = await exported(plain());
    expect(result.ok && result.files.length).toBe(1);
  }, 120_000);

  it.each([[2, 400, 120], [3, 600, 180]] as const)("are made at %sx, as large as the scale says", async (scale, width, height) => {
    keepEmojiFont(EMOJI_FONT.sha256, new Uint8Array(fs.readFileSync(path.join(repoDir, "packages/core/src/__fixtures__/fonts/box-color.ttf"))));
    const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
    try {
      const result = await exportAreasToPng({ document: plain(), pageId: "page-1", scale, renderer });
      expect(result.ok && result.files[0]).toMatchObject({ width, height });
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
