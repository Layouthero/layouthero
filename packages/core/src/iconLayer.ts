// V5-F09: a new layer that shows an icon. Apart from the sets, so that the canvas, which needs only this, does
// not take the search and the reading of the sets with it into the first load of the editor.
import { createId, type Id, type Node } from "./index";
import type { Rgba } from "./surface";
import type { IconDrawing } from "./icons";

export const DEFAULT_ICON_SIZE = 24;
export const DEFAULT_ICON_COLOR: Rgba = { r: 31, g: 36, b: 48, a: 255 };

export interface IconLayerInput {
  drawing: IconDrawing;
  x: number;
  y: number;
  /** Width and height in px. */
  size?: number;
  color?: Rgba;
  parent_id?: Id | null;
  id?: Id;
}

/** A new layer that shows an icon, ready for CreateNode. */
export function iconLayer({ drawing, x, y, size = DEFAULT_ICON_SIZE, color = DEFAULT_ICON_COLOR, parent_id = null, id = createId() }: IconLayerInput): Node {
  return {
    id, kind: "rect", name: drawing.icon.name, parent_id, children: [], visible: true, locked: false,
    geometry: { x, y, width: size, height: size, rotation: 0 },
    layout: { kind: "none" }, size_mode: ["fixed", "fixed"], min: [0, 0], max: [10_000, 10_000],
    paint: { kind: "solid", ...color }, asset_ref: null, component_ref: null, overrides: {}, semantic_role: null,
    surface: {
      curves: structuredClone(drawing.curves),
      drawing_box: { ...drawing.drawing_box },
      ...(drawing.fill_rule ? { fill_rule: drawing.fill_rule } : {}),
    },
    icon: { ...drawing.icon },
  };
}
