/**
 * @vitest-environment node
 *
 * Area PNG export with the real Rust WASM renderer: private layers leave the picture when the
 * document is reduced, and stay when it is not. An area whose layers are all left out is an
 * empty picture, not an error.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FORMAT_VERSION, parseId, withoutPrivateLayers, type Document, type Node } from "@layouthero/core";
import { openCanvasRenderer } from "../canvas/wasmArtifact.ts";
import { exportAreasToPng } from "./exportAreas.ts";
import { decodePngForTest } from "../test/pngFixture.ts";

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const wasmPath = path.join(repoDir, "target/wasm32-unknown-unknown/release/lh_adapter.wasm");
const describeWasm = fs.existsSync(wasmPath) || process.env.CI ? describe : describe.skip;

const RED: [number, number, number] = [210, 20, 30];

function node(id: string, x: number, y: number, w: number, h: number, extra: Partial<Node> = {}): Node {
  return {
    id: parseId(id),
    kind: "rect",
    name: id,
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x, y, width: w, height: h, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "solid", r: RED[0], g: RED[1], b: RED[2], a: 255 },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...extra,
  };
}

function documentWith(nodes: Node[], components: Document["components"] = []): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-private-areas"),
      project_id: parseId("proj-private-areas"),
      title: "Private areas",
      created_at: "2026-12-21T00:00:00Z",
      updated_at: "2026-12-21T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page 1",
          nodes,
          ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id),
          export_areas: [{ id: parseId("area-hero"), name: "Hero", rect: { x: 20, y: 10, width: 120, height: 80 } }],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components,
  };
}

async function withRenderer<T>(run: (renderer: Awaited<ReturnType<typeof openCanvasRenderer>>) => Promise<T>): Promise<T> {
  const renderer = await openCanvasRenderer(new Uint8Array(fs.readFileSync(wasmPath)));
  try {
    return await run(renderer);
  } finally {
    renderer.dispose();
  }
}

function redPixels(png: ReturnType<typeof decodePngForTest>): number {
  let count = 0;
  for (let i = 0; i < png.rgba.length; i += 4) {
    if (png.rgba[i + 3]! > 0 && png.rgba[i]! > 150 && png.rgba[i + 1]! < 80 && png.rgba[i + 2]! < 80) count += 1;
  }
  return count;
}

async function exportFirst(renderer: Awaited<ReturnType<typeof openCanvasRenderer>>, document: Document, label = "") {
  const result = await exportAreasToPng({ document, pageId: "page-1", scale: 1, renderer });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return decodePngForTest(result.files[0]!.bytes);
}

describeWasm("private layers in area pictures with the real renderer", () => {
  it("a private red rectangle gives no red pixel when reduced, and red when not", async () => {
    await withRenderer(async (renderer) => {
      const document = documentWith([node("secret", 20, 10, 120, 80, { semantic_role: "private" })]);
      expect(redPixels(await exportFirst(renderer, document))).toBeGreaterThan(0);
      const reduced = withoutPrivateLayers(document);
      expect(reduced.left.map((layer) => layer.name)).toEqual(["secret"]);
      expect(redPixels(await exportFirst(renderer, reduced.document, "mask reduced"))).toBe(0);
    });
  });

  it("a private layer inside a component shown by an instance leaves the picture when reduced", async () => {
    await withRenderer(async (renderer) => {
      const component = {
        id: parseId("k"),
        name: "Card",
        group: "g",
        root_node_id: parseId("kr"),
        overrides_whitelist: [],
        variant_axes: [],
        variants: [],
        nodes: [
          node("kr", 0, 0, 120, 80, { kind: "frame", children: [parseId("kp")], paint: { kind: "none" } }),
          node("kp", 0, 0, 120, 80, { parent_id: parseId("kr"), semantic_role: "private" }),
        ],
      };
      const document = documentWith(
        [node("inst", 20, 10, 120, 80, { kind: "instance", component_ref: parseId("k"), paint: { kind: "none" } })],
        [component] as unknown as Document["components"],
      );
      expect(redPixels(await exportFirst(renderer, document, "component whole"))).toBeGreaterThan(0);
      const reduced = withoutPrivateLayers(document);
      expect(reduced.left.map((layer) => layer.name)).toContain("kp");
      expect(redPixels(await exportFirst(renderer, reduced.document, "component reduced"))).toBe(0);
    });
  });

  it("a public layer masked by a private one leaves the picture when reduced", async () => {
    await withRenderer(async (renderer) => {
      const document = documentWith([
        node("masked", 20, 10, 120, 80, { surface: { mask: { kind: "alpha", mask_id: "masker" } } }),
        node("masker", 50, 30, 40, 30, { semantic_role: "private", paint: { kind: "none" } }),
      ]);
      const whole = await exportFirst(renderer, document, "mask whole");
      expect(redPixels(whole)).toBeGreaterThan(0);
      const reduced = withoutPrivateLayers(document);
      expect(reduced.left.map((layer) => layer.name)).toContain("masker");
      expect(redPixels(await exportFirst(renderer, reduced.document, "mask reduced"))).toBe(0);
    });
  });
});
