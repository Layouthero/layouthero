// The engine's computed boxes for the layout rules. One function for the UI audit and the CLI, so
// both judge the same geometry.
import type { Document, Node } from "@layouthero/core";
import type { LayoutProjection } from "./types";
import { DEFAULT_MEASURE_BATCH, pauseNow, throwIfAborted, type AsyncAuditControls } from "./asyncWork";

/** The part of the renderer the projection needs (RustRenderer satisfies it). */
export interface LayoutEngine {
  projectShapes(
    document: Document,
    width: number,
    height: number,
  ): { nodes: ReadonlyArray<{ id: string; x: number; y: number; width: number; height: number; rotation?: number }> };
}

/** Preview widths of the responsive control (UX10). Height follows the canvas 16:9 preview. */
export const RESPONSIVE_PREVIEW_WIDTHS = [320, 390, 768, 1440] as const;

/** A layer's box without the rest of its scene entry; `rotation` only when it is turned. */
export function layoutBox(n: LayoutProjection["boxes"][number]): LayoutProjection["boxes"][number] {
  return { id: n.id, x: n.x, y: n.y, width: n.width, height: n.height, ...(n.rotation ? { rotation: n.rotation } : {}) };
}

/**
 * Texts whose box can hide a part of them: the height does not follow the text, or the box crosses the
 * edge of a free frame. A turned text is left out: its lines and its box do not share a corner.
 */
function textsToMeasure(nodes: readonly Node[], boxes: ReadonlyMap<string, LayoutProjection["boxes"][number]>): Node[] {
  const byId = new Map(nodes.map((node) => [node.id.value, node]));
  return nodes.filter((node) => {
    const box = boxes.get(node.id.value);
    if (node.kind !== "text" || !node.visible || !node.text?.characters?.trim() || !box || box.rotation) return false;
    if (node.size_mode[1] !== "hug") return true;
    const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const frame = parent && boxes.get(parent.id.value);
    if (!frame || parent.layout.kind !== "none") return false;
    return box.x < frame.x || box.y < frame.y || box.x + box.width > frame.x + frame.width || box.y + box.height > frame.y + frame.height;
  });
}

/**
 * How much room the engine needs for each of these texts: the width of the text on one line and the
 * height at the width of its box. The texts are laid out again, alone on a page.
 */
function measureTexts(
  renderer: LayoutEngine,
  document: Document,
  page: Document["manifest"]["pages"][number],
  texts: readonly Node[],
  boxes: ReadonlyMap<string, LayoutProjection["boxes"][number]>,
  width: number,
): Map<string, { width: number; height: number }> {
  const alone = (node: Node, id: string, across: "hug" | "fixed", boxWidth: number): Node => {
    const { placement: _p, grid_span: _g, grid_cell: _c, width_overrides: _w, ...rest } = node;
    return {
      ...rest,
      id: { value: id },
      parent_id: null,
      children: [],
      size_mode: [across, "hug"],
      min: [0, 0],
      max: [1_000_000, 1_000_000],
      geometry: { x: 0, y: 0, width: boxWidth, height: 1, rotation: 0 },
    };
  };
  const nodes = texts.flatMap((node, index) => {
    const box = boxes.get(node.id.value)!;
    return [alone(node, `measure-${index}-line`, "hug", box.width), alone(node, `measure-${index}-wrapped`, "fixed", box.width)];
  });
  const scene = renderer.projectShapes(
    { ...document, manifest: { ...document.manifest, pages: [{ id: page.id, name: page.name, nodes, ordered_root_ids: nodes.map((node) => node.id) }] } },
    width,
    Math.round((width * 9) / 16),
  );
  const found = new Map(scene.nodes.map((node) => [node.id, node]));
  return new Map(
    texts.flatMap((node, index) => {
      const line = found.get(`measure-${index}-line`);
      const wrapped = found.get(`measure-${index}-wrapped`);
      return line && wrapped ? [[node.id.value, { width: line.width, height: wrapped.height }] as const] : [];
    }),
  );
}

/**
 * Engine-computed boxes of every node at each responsive preview width, for the quality rules.
 * Read-only: the document is never mutated, only a per-page copy without editor-only metadata is
 * handed to the renderer (the same derivation the canvas uses). A page the renderer rejects is
 * skipped, so the audit falls back to authored geometry for it.
 */
function* projectLayoutBoxesSteps(
  renderer: LayoutEngine,
  document: Document,
  widths: readonly number[],
  measureBatch: number,
  out: LayoutProjection[],
): Generator<void> {
  for (const page of document.manifest.pages) {
    if (page.ordered_root_ids.length === 0) continue;
    const { sections: _s, export_areas: _e, guides: _g, prototype: _p, ...rest } = page;
    const cleanPage = {
      ...rest,
      nodes: page.nodes.map((node) => {
        const { layout_grids: _lg, baseline_grid: _bg, guides: _ng, ...clean } = node;
        return clean;
      }),
    };
    const pageDocument = { ...document, manifest: { ...document.manifest, pages: [cleanPage] } };
    for (let index = 0; index < widths.length; index += 1) {
      const width = widths[index]!;
      try {
        const scene = renderer.projectShapes(pageDocument, width, Math.round((width * 9) / 16));
        const boxes = scene.nodes.map(layoutBox);
        const byId = new Map(boxes.map((box) => [box.id, box]));
        const texts = textsToMeasure(cleanPage.nodes, byId);
        yield;
        let measured: Map<string, { width: number; height: number }> | null = null;
        if (texts.length > 0) {
          measured = new Map();
          const step = Number.isFinite(measureBatch) && measureBatch > 0 ? measureBatch : texts.length;
          for (let start = 0; start < texts.length; start += step) {
            const batch = measureTexts(renderer, document, page, texts.slice(start, start + step), byId, width);
            for (const [id, size] of batch) measured.set(id, size);
            if (start + step < texts.length || step < texts.length) yield;
          }
        }
        out[index]!.boxes = out[index]!.boxes.concat(
          measured ? boxes.map((box) => (measured.has(box.id) ? { ...box, text: measured.get(box.id)! } : box)) : boxes,
        );
      } catch {
        // Unsupported page: authored geometry stays in force for its nodes.
        yield;
      }
    }
  }
}

export function projectLayoutBoxes(
  renderer: LayoutEngine,
  document: Document,
  widths: readonly number[] = RESPONSIVE_PREVIEW_WIDTHS,
): LayoutProjection[] {
  const out: LayoutProjection[] = widths.map((width) => ({ width, boxes: [] }));
  for (const _step of projectLayoutBoxesSteps(renderer, document, widths, Infinity, out)) {
    // Sync path drains every step without yielding.
  }
  return out;
}

/** Cooperative async {@link projectLayoutBoxes} that yields between widths and small text-measurement batches. */
export async function projectLayoutBoxesAsync(
  renderer: LayoutEngine,
  document: Document,
  widths: readonly number[] = RESPONSIVE_PREVIEW_WIDTHS,
  controls?: AsyncAuditControls,
): Promise<LayoutProjection[]> {
  throwIfAborted(controls?.signal);
  const out: LayoutProjection[] = widths.map((width) => ({ width, boxes: [] }));
  const batch = controls?.measureBatch ?? DEFAULT_MEASURE_BATCH;
  for (const _step of projectLayoutBoxesSteps(renderer, document, widths, batch, out)) {
    await pauseNow(controls);
  }
  return out;
}
