export interface Edges { left: number; top: number; right: number; bottom: number }

/** The engine draws at most this many pixels a side in one go. */
export const MAX_SIDE = 4096;

export function meet(a: Edges, b: Edges): Edges | null {
  const box = {
    left: Math.max(a.left, b.left), top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom),
  };
  return box.left < box.right && box.top < box.bottom ? box : null;
}

function cover(a: Edges, b: Edges): Edges {
  return {
    left: Math.min(a.left, b.left), top: Math.min(a.top, b.top),
    right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom),
  };
}

/** Boxes that touch become one, so that pictures far apart do not draw all that lies between them. */
export function patches(boxes: readonly Edges[]): Edges[] {
  const found: Edges[] = [];
  for (const box of boxes) {
    let grown = box;
    for (let at = found.findIndex((one) => meet(one, grown)); at >= 0; at = found.findIndex((one) => meet(one, grown))) {
      grown = cover(grown, found.splice(at, 1)[0]!);
    }
    found.push(grown);
  }
  return found;
}

/** `area` in parts the engine takes, each with the pixels around it that its blurs read. */
export function parts(area: Edges, whole: Edges, halo: number): { part: Edges; read: Edges }[] {
  const step = MAX_SIDE - 2 * halo;
  const found: { part: Edges; read: Edges }[] = [];
  for (let top = area.top; top < area.bottom; top += step) {
    for (let left = area.left; left < area.right; left += step) {
      const part = { left, top, right: Math.min(area.right, left + step), bottom: Math.min(area.bottom, top + step) };
      const read = meet(whole, { left: part.left - halo, top: part.top - halo, right: part.right + halo, bottom: part.bottom + halo })!;
      found.push({ part, read });
    }
  }
  return found;
}
