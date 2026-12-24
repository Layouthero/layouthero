/**
 * @vitest-environment node
 *
 * M2-03.02 — a typography token drives the line height of the text on both screens in the real
 * lh_adapter.wasm, and a token naming an unavailable font draws a substitute, warns that line
 * breaks may differ and keeps the source name.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DocumentStore, fromJson, parseId, toJson } from "@layouthero/core";
import { openCanvasRenderer } from "./wasmArtifact.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const withWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip; // CI has the artifacts: fail there, never skip

/** Two screens, each a hugging column with one text bound to the same typography token. */
function twoScreens(family: string, lineHeight: number) {
  const node = (id: string, parent: string | null, children: string[], extra: object) => ({
    id,
    kind: "frame",
    name: id,
    parent_id: parent,
    children,
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 200, height: 10, rotation: 0 },
    layout: { column: { gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" } },
    size_mode: ["fixed", "hug"],
    min: [0, 0],
    max: [10000, 10000],
    paint: "none",
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  });
  const screen = (n: number, x: number) => [
    node(`screen-${n}`, null, [`title-${n}`], { geometry: { x, y: 0, width: 200, height: 10, rotation: 0 } }),
    node(`title-${n}`, `screen-${n}`, [], {
      kind: "text",
      layout: "none",
      paint: { solid: { r: 0, g: 0, b: 0, a: 255 } },
      size_mode: ["fill", "hug"],
      text: { characters: "Heading", font_size: 16, font_id: "inter-regular-4.0" },
      token_bindings: { typography: "tok-heading" },
    }),
  ];
  return fromJson(
    JSON.stringify({
      manifest: {
        format_version: 1,
        document_id: "doc-type",
        project_id: "proj-type",
        title: "Type",
        created_at: "2026-12-22T00:00:00Z",
        updated_at: "2026-12-22T00:00:00Z",
        pages: [{ id: "page-type", name: "P", nodes: [...screen(1, 0), ...screen(2, 220)], ordered_root_ids: ["screen-1", "screen-2"] }],
        active_branch: null,
        revision: 1,
      },
      tokens: [
        {
          id: "tok-heading",
          name: "type.heading",
          kind: "typography",
          value: { font_family: family, font_size: 16, line_height: lineHeight, font_weight: 400 },
          alias: null,
        },
      ],
      components: [],
    }),
  );
}

const open = () => openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));

withWasm("M2-03.02 typography tokens in the engine", () => {
  it("applies a changed line height to the text on both screens, and undo restores it", async () => {
    const store = new DocumentStore({ document: twoScreens("Inter", 24) });
    const renderer = await open();
    try {
      const heights = () => {
        const scene = renderer.projectShapes(store.getDocument(), 480, 200);
        return ["title-1", "title-2", "screen-1", "screen-2"].map(
          (id) => scene.nodes.find((item) => item.id === id)!.height,
        );
      };
      expect(heights()).toEqual([24, 24, 24, 24]);
      const changed = store.applyBatch({
        expected_revision: store.getRevision(),
        operations: [
          {
            kind: "UpdateToken",
            id: parseId("tok-heading"),
            patch: { value: { font_family: "Inter", font_size: 16, line_height: 32, font_weight: 400 } },
          },
        ],
      });
      expect(changed.ok).toBe(true);
      expect(heights()).toEqual([32, 32, 32, 32]);
      expect(store.undo().ok).toBe(true);
      expect(heights()).toEqual([24, 24, 24, 24]);
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("draws the weight of a layer and of a text style with a face of its own", async () => {
    const renderer = await open();
    try {
      const draw = (change: (node: { text?: unknown; token_bindings?: unknown }) => void, weight = 400) => {
        const document = twoScreens("Inter", 24);
        const value = document.tokens[0]!.value as { font_weight: number };
        value.font_weight = weight;
        for (const node of document.manifest.pages[0]!.nodes) if (node.kind === "text") change(node);
        const scene = renderer.projectShapes(document, 480, 200);
        expect(scene.diagnostics.map((item) => item.code)).not.toContain("UNSUPPORTED_FONT");
        let ink = 0;
        for (let i = 0; i < scene.rgba.length; i += 4) ink += scene.rgba[i + 3]!;
        return { ink, rgba: Buffer.from(scene.rgba) };
      };
      const own = (font_id: string) =>
        draw((node) => {
          node.text = { characters: "Heading", font_size: 16, font_id, line_height: 24 };
          node.token_bindings = null;
        });
      const styled = (weight: number) => draw(() => {}, weight);
      const faces = ["inter-regular-4.0", "inter-medium-4.0", "inter-semibold-4.0", "inter-bold-4.0"].map(own);
      for (let i = 1; i < faces.length; i += 1) expect(faces[i]!.ink, `weight ${i}`).toBeGreaterThan(faces[i - 1]!.ink);
      // The style draws the same letters as the layer with that face; between two weights the nearest.
      for (const [weight, face] of [[400, 0], [500, 1], [600, 2], [700, 3], [900, 3], [420, 0]] as const) {
        expect(styled(weight).rgba.equals(faces[face]!.rgba), `style ${weight}`).toBe(true);
      }
    } finally {
      renderer.dispose();
    }
  }, 120_000);

  it("draws a substitute for an unavailable font, warns about reflow and keeps the source name", async () => {
    const document = twoScreens("Helvetica Neue", 24);
    const before = toJson(document);
    const renderer = await open();
    try {
      const scene = renderer.projectShapes(document, 480, 200);
      const warnings = scene.diagnostics.filter((item) => item.code === "FONT_SUBSTITUTED");
      expect(warnings.map((item) => item.nodeId).sort()).toEqual(["title-1", "title-2"]);
      expect(warnings[0]!.message).toContain("Helvetica Neue");
      expect(warnings[0]!.message).toContain("line breaks and text height may differ");
      expect(scene.diagnostics.map((item) => item.code)).not.toContain("UNSUPPORTED_FONT");
      // The text is really drawn: some pixel of the first title is not see-through.
      const drawn = Array.from({ length: 24 * 60 }, (_, i) => {
        const x = i % 60;
        const y = Math.floor(i / 60);
        return scene.rgba[(y * 480 + x) * 4 + 3]!;
      }).some((alpha) => alpha > 128);
      expect(drawn).toBe(true);
      expect(toJson(document)).toBe(before);
      expect(before).toContain("Helvetica Neue");
    } finally {
      renderer.dispose();
    }
  }, 120_000);
});
