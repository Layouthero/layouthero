// A percent of a side that hugs its content has no size (the engine's `size_rel_cycle`). The export and
// the project check say it with one sentence.
import type { Node } from "./index";

export interface PercentOfHug {
  axis: "width" | "height";
  of: "parent" | "main_frame";
  percent: number;
  /** The stored pixels used instead; null where Fill or Hug of the layer itself decides. */
  size: number | null;
}

/** The percents of `node` that nothing can answer. `main` is the top frame the layer stands in. */
export function percentsOfHug(node: Node, parent: Node | null | undefined, main: Node | null | undefined): PercentOfHug[] {
  // A pinned layer takes its size from its offsets and its stored size.
  if (!node.size_rel || !parent || node.placement) return [];
  return (["width", "height"] as const).flatMap((axis, index) => {
    const rel = node.size_rel?.[axis];
    if (!rel) return [];
    const basis = rel.of === "parent" ? parent : main;
    if (!basis || basis.size_mode[index] !== "hug") return [];
    return [{ axis, of: rel.of, percent: rel.percent, size: node.size_mode[index] === "fixed" ? Math.round(node.geometry[axis] * 100) / 100 : null }];
  });
}

export function percentOfHugSentence({ axis, of, percent, size }: PercentOfHug): string {
  const basis = of === "parent" ? "parent" : "main frame";
  const used = size === null ? "The layer's Fill or Hug setting is used instead." : `Its last size, ${size} px, is used.`;
  return `The ${basis} takes its ${axis} from its content, so ${percent}% of it has no size. ${used} Give the ${basis} a Fixed or Fill ${axis}, or give this layer a size in px.`;
}
