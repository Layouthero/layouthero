// What the engine did not draw. A picture of a design that lacks a layer says so with the layer's name.
import type { Document } from "@layouthero/core";
import type { RendererScene } from "./session.ts";

/** Diagnostics after which the layer, or the part of an instance, is not in the picture. */
const LEAVING: ReadonlySet<string> = new Set([
  "UNSUPPORTED_FIELD",
  "UNSUPPORTED_NODE_KIND",
  "UNSUPPORTED_ASSET",
  "UNSUPPORTED_COMPONENT_REF",
  "UNSUPPORTED_OVERRIDES",
  "MISSING_TEXT_CONTENT",
  "FONT_FILE_MISSING",
  "UNSUPPORTED_FONT",
  "TEXT_SHAPE_FAILED",
  "MISSING_SOURCE",
  "COMPONENT_CYCLE",
]);

export interface LeftOutLayer {
  id: string;
  name: string;
}

/**
 * The layer of the page that a report of the engine is about. The engine names a part of a component instance
 * `instance__part`, also for an instance in an instance; the page only has the instance.
 */
export function reportedLayer(nodeId: string, isLayer: (id: string) => boolean): string {
  for (let id = nodeId; id !== ""; id = id.slice(0, Math.max(0, id.lastIndexOf("__")))) if (isLayer(id)) return id;
  return nodeId;
}

/**
 * The layers the engine left out of this scene, each once. Hidden layers are not news, and neither is a
 * layer that is drawn all the same (a text without a field it cannot read). For a part of a component
 * instance the instance is named. A field that belongs to no layer names none.
 */
export function layersLeftOut(document: Pick<Document, "manifest">, scene: Pick<RendererScene, "nodes" | "diagnostics">): LeftOutLayer[] {
  // Stand-ins of the engine may give a picture alone.
  const { diagnostics = [], nodes = [] } = scene;
  const hidden = new Set(diagnostics.filter((entry) => entry.code === "NOT_PAINTED_HIDDEN").map((entry) => entry.nodeId));
  const drawn = new Set(nodes.filter((node) => node.painted).map((node) => node.id));
  const names = new Map(document.manifest.pages.flatMap((page) => page.nodes).map((node) => [node.id.value, node.name]));
  const ids = new Set<string>();
  for (const { code, nodeId } of diagnostics) {
    if (!nodeId || !LEAVING.has(code) || hidden.has(nodeId)) continue;
    const layer = reportedLayer(nodeId, (id) => names.has(id));
    // The scene says of an instance only whether anything of it is drawn, not which part is.
    if (hidden.has(layer) || (layer === nodeId && drawn.has(layer))) continue;
    ids.add(layer);
  }
  return [...ids].map((id) => ({ id, name: names.get(id) || id }));
}
