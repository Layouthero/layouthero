import { documentInUse, toJson, type Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import {
  RESPONSIVE_PREVIEW_WIDTHS,
  layoutBox,
  projectLayoutBoxes,
  type LayoutEngine,
  type LayoutProjector,
  type StressProjection,
  type StressProjector,
} from "@layouthero/quality";

export { RESPONSIVE_PREVIEW_WIDTHS, projectLayoutBoxes };

/**
 * Layout-only projection: skips rasterization and PNG encoding when the engine supports `projectFrameWire`.
 * The wire form is taken as it is, so the document in use is chosen here, as `projectShapes` does: under a pin
 * the copies show the components of the pinned release.
 */
export function layoutOnlyEngine(renderer: RustRenderer): LayoutEngine {
  if (typeof renderer.projectFrameWire === "function") {
    return {
      projectShapes: (document, width, height) =>
        renderer.projectFrameWire!(toJson(documentInUse(document)), width, height, { profile: "shapes", raster: false }),
    };
  }
  return renderer;
}

/** The page copy the renderer is handed: no editor-only metadata (same derivation as the canvas). */
function cleanPageDocument(document: Document, page: Document["manifest"]["pages"][number]): Document {
  const { sections: _s, export_areas: _e, guides: _g, prototype: _p, ...rest } = page;
  const cleanPage = {
    ...rest,
    nodes: page.nodes.map((node) => {
      const { layout_grids: _lg, baseline_grid: _bg, guides: _ng, ...clean } = node;
      return clean;
    }),
  };
  return { ...document, manifest: { ...document.manifest, pages: [cleanPage] } } as Document;
}

/**
 * Boxes of the visible text nodes at one width, laid out by the real engine. Feeds the safe
 * overlap correction so its "no new collisions" check uses computed boxes, not authored ones.
 */
export function textCollisionProjector(renderer: Pick<RustRenderer, "projectShapes" | "projectFrameWire">): LayoutProjector {
  const engine = layoutOnlyEngine(renderer as RustRenderer);
  return (document, width) => {
    const textIds = new Set<string>();
    for (const page of document.manifest.pages) {
      for (const node of page.nodes) if (node.text && node.visible) textIds.add(node.id.value);
    }
    return projectLayoutBoxes(engine, document, [width])[0]!.boxes.filter((box) => textIds.has(box.id));
  };
}

/**
 * Real-engine layout of a (derived) document for the pseudo-localisation / RTL check: boxes and
 * engine diagnostics at one width. A page the renderer rejects contributes no boxes.
 */
export function stressProjector(renderer: Pick<RustRenderer, "projectShapes">): StressProjector {
  return (document, width): StressProjection => {
    const boxes: StressProjection["boxes"][number][] = [];
    const diagnostics: NonNullable<StressProjection["diagnostics"]>[number][] = [];
    for (const page of document.manifest.pages) {
      if (page.ordered_root_ids.length === 0) continue;
      try {
        const scene = renderer.projectShapes(cleanPageDocument(document, page), width, Math.round((width * 9) / 16));
        for (const n of scene.nodes) boxes.push(layoutBox(n));
        for (const d of scene.diagnostics) diagnostics.push({ code: d.code, nodeId: d.nodeId, message: d.message });
      } catch {
        // Unsupported page: its nodes are simply not judged.
      }
    }
    return { boxes, diagnostics };
  };
}
