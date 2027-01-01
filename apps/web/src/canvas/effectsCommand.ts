/** Shadows, blur and blend mode of all selected layers, each change as one undo step. */
import type { BlurEffect, Document, Node, NodeSurface, Operation, ProgressiveBlur, ShadowEffect } from "@layouthero/core";
import { buildSurfaceCommand, cloneSurface, newShadow, setLayerBlend, shownSurface, withContentPaint } from "./surfaceEdit.ts";
import { blursOfSurface, setBlurs } from "./effectsControls.tsx";

const WITH_EFFECTS: ReadonlySet<string> = new Set(["frame", "rect", "ellipse", "text", "image"]);
export const DOWN_THE_LAYER: ProgressiveBlur = { x0: 0.5, y0: 0, x1: 0.5, y1: 1, start: 0 };

/** The one shadow of a layer; null without one, undefined when it has more of them or cannot have any. */
export function shadowOf(node: Node): ShadowEffect | null | undefined {
  if (!WITH_EFFECTS.has(node.kind)) return undefined;
  const shadows = shownSurface(node).shadows ?? [];
  return shadows.length > 1 ? undefined : (shadows[0] ?? null);
}

/** The first blur of a layer; null without one, undefined when the layer cannot have any. */
export function blurOf(node: Node): BlurEffect | null | undefined {
  return WITH_EFFECTS.has(node.kind) ? (shownSurface(node).blur ?? null) : undefined;
}

/** Whether the shadow of this layer can also lie behind it: a box's drop shadow. */
export function canLieBehind(node: Node, shadow: ShadowEffect): boolean {
  const surface = shownSurface(node);
  const path = Boolean(node.shape) || Boolean(surface.network) || (surface.curves?.length ?? 0) > 0;
  return shadow.kind === "outer" && node.kind !== "text" && (node.kind === "image" || !path);
}

export type EffectChange =
  | { kind: "blend"; mode: string }
  /** Only layers without a shadow get one. */
  | { kind: "addShadow"; shadow: ShadowEffect["kind"] }
  | { kind: "shadow"; patch: Partial<Pick<ShadowEffect, "color" | "blur" | "offset_x" | "offset_y">> }
  | { kind: "behind"; behind: boolean }
  | { kind: "removeShadow" }
  /** "none" takes every blur away. Letters cannot blur what is behind them and are left as they are. */
  | { kind: "blurKind"; value: BlurEffect["kind"] | "none" }
  | { kind: "blurRadius"; radius: number }
  | { kind: "progressive"; on: boolean };

function changedSurface(node: Node, change: EffectChange): NodeSurface | null {
  const next = cloneSurface(shownSurface(node));
  if (change.kind === "blend") {
    setLayerBlend(node, next, change.mode);
    return next;
  }
  if (change.kind === "addShadow" || change.kind === "shadow" || change.kind === "behind" || change.kind === "removeShadow") {
    const shadow = shadowOf(node);
    if (shadow === undefined) return null;
    if (change.kind === "addShadow") {
      if (shadow) return null;
      next.shadows = [newShadow([], change.shadow)];
      return next;
    }
    if (!shadow) return null;
    if (change.kind === "removeShadow") next.shadows = [];
    else if (change.kind === "shadow") next.shadows = [{ ...shadow, ...change.patch, ...(change.patch.color ? { color: { ...change.patch.color } } : {}) }];
    else {
      if (!canLieBehind(node, shadow)) return null;
      const { behind: _was, ...rest } = shadow;
      next.shadows = [change.behind ? { ...rest, behind: true } : rest];
    }
    return next;
  }
  const blur = blurOf(node);
  if (blur === undefined) return null;
  const blurs = blursOfSurface(next);
  if (change.kind === "blurKind") {
    if (change.value === "none") setBlurs(next, []);
    else if (change.value === "background" && node.kind === "text") return null;
    else setBlurs(next, [blur ? { ...blur, kind: change.value } : { kind: change.value, radius: 8 }, ...blurs.slice(1)]);
    return next;
  }
  if (!blur) return null;
  if (change.kind === "blurRadius") setBlurs(next, [{ ...blur, radius: change.radius }, ...blurs.slice(1)]);
  else {
    const { progressive: was, ...plain } = blur;
    setBlurs(next, [change.on ? { ...plain, progressive: was ?? { ...DOWN_THE_LAYER } } : plain, ...blurs.slice(1)]);
  }
  return next;
}

/** The operations for the layers that the change makes different; the others are left out. */
export function effectOperations(document: Document, nodes: readonly Node[], change: EffectChange): Operation[] {
  return nodes.flatMap((node): Operation[] => {
    const next = changedSurface(node, change);
    if (!next || JSON.stringify(next) === JSON.stringify(cloneSurface(shownSurface(node)))) return [];
    const built = buildSurfaceCommand(document, node.id.value, withContentPaint(node, next));
    return built.ok ? built.batch.operations : [];
  });
}
