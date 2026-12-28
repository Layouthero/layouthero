// The picture of one export area, as the area export of the editor has always drawn it: a copy of the page scaled
// to the chosen size, with the corner of the area at its origin. The picture export draws a PNG of an area with
// today's settings here too, so its bytes are the same.
import { documentInUse, parseId, type Document, type ExportAreaRect, type ExportAreaScale, type Node } from "@layouthero/core";
import type { RendererScene, RustRenderer } from "@layouthero/renderer";
import { layersOutside, seeThrough } from "./areaReach";
import { scaledDocument } from "./scaleDocument";
import { shadowGrownRect } from "./shadowBounds";
import { layoutOnly, tiledPng, withoutViewportFill } from "./tiles";

/** Longest side the engine draws and writes as a PNG in one call. */
const ONE_CALL_SIDE = 4096;

/**
 * Derived document for one export area: active page only, scaled by `scale`
 * via the ED14 pixel-preview scaling helper, then translated so the
 * area origin lands at (0,0). Editor-only metadata is stripped before projection.
 * The canonical document is never mutated.
 */
export function buildExportAreaDerivedDocument(document: Document, pageId: string, rect: ExportAreaRect, scale: ExportAreaScale): Document | null {
  const scaled = scaledDocument(documentInUse(document), scale);
  const page = scaled.manifest.pages.find((item) => item.id.value === pageId);
  if (!page) return null;
  const dx = -rect.x * scale;
  const dy = -rect.y * scale;
  // Only roots carry world coordinates; children are relative to their parent and must not move.
  const nodes = page.nodes.map((node) => (node.parent_id ? node : { ...node, geometry: { ...node.geometry, x: node.geometry.x + dx, y: node.geometry.y + dy } }));
  const { sections: _sections, export_areas: _areas, prototype: _prototype, ...pageRest } = page;
  // A page with nothing left (every layer of it left out) is an empty picture, not an error:
  // the engine refuses a document with no root nodes, so give it one that paints nothing.
  const placeholder: Node = {
    id: parseId("empty-area-placeholder"),
    kind: "rect",
    name: "",
    parent_id: null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
  const withPlaceholder = nodes.length === 0 ? { nodes: [placeholder], ordered_root_ids: [placeholder.id] } : { nodes };
  return { ...scaled, manifest: { ...scaled.manifest, pages: [{ ...pageRest, ...withPlaceholder }] } };
}

export interface AreaPlan {
  /** The window the layout runs in: the size of the area at its scale. */
  width: number;
  height: number;
  /** What is drawn, the derived document as it is and with the roots that fill the window given its size. */
  derived: Document;
  drawn: Document;
  large: boolean;
  /** Boxes and diagnostics; from a small area also the PNG of the area itself. */
  scene: Pick<RendererScene, "nodes" | "diagnostics"> & { png?: Uint8Array };
  /** The pixels of the picture: the area, or more with its shadows. */
  region: { x: number; y: number; width: number; height: number };
}

export function planArea(renderer: RustRenderer, derived: Document, { width, height }: { width: number; height: number }, includeShadows: boolean): AreaPlan {
  const large = width > ONE_CALL_SIDE || height > ONE_CALL_SIDE;
  const drawn = large ? withoutViewportFill(derived, width, height) : derived;
  const scene = large ? layoutOnly(renderer, drawn, width, height) : renderer.projectShapes(derived, width, height);
  const region =
    includeShadows && renderer.projectShapesRegion
      ? shadowGrownRect({ width, height }, derived.manifest.pages[0]!.nodes, scene.nodes)
      : { x: 0, y: 0, width, height };
  if (region.x === 0 && region.y === 0 && region.width === width && region.height === height) return { width, height, derived, drawn, large, scene, region };
  // The room the shadows add shows them, not what lies beside the area.
  const outsiders = layersOutside(derived, scene.nodes, { width, height });
  return { width, height, derived: seeThrough(derived, outsiders), drawn: seeThrough(drawn, outsiders), large, scene, region };
}

/** The PNG of a planned area, with the boxes of its layers in pixels of that PNG. The caller has checked the size. */
export async function drawArea(renderer: RustRenderer, plan: AreaPlan, signal?: AbortSignal): Promise<AreaPlan["scene"]> {
  const { width, height, region } = plan;
  let scene = plan.scene;
  if (plan.large || region.width > ONE_CALL_SIDE || region.height > ONE_CALL_SIDE) {
    const png = await tiledPng({ renderer, document: plan.drawn, width, height, region, ...(signal ? { signal } : {}) });
    scene = { ...scene, png };
  } else if (region.width !== width || region.height !== height) {
    // Layout still runs at the area size; only the rasterised window grows.
    scene = renderer.projectShapesRegion!(plan.derived, width, height, region);
  }
  if (region.x === 0 && region.y === 0) return scene;
  // Back into PNG pixels: the passes over the picture work from the bitmap's corner.
  return { ...scene, nodes: scene.nodes.map((node) => ({ ...node, x: node.x - region.x, y: node.y - region.y })) };
}
