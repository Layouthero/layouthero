// Where the bar of the points stands: under the top bar or above the tools. It leaves the edge of its layout only
// when it would lie on the shape being edited and the other edge hides less of it.

export interface PlaceBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type BarPlace = "top" | "bottom";

export function choosePlace(options: {
  /** The place it has now, or the one its layout gives it. */
  now: BarPlace;
  shape: PlaceBox;
  bar: { left: number; width: number; height: number };
  /** The upper edge of the bar at each place, in px of the canvas. */
  at: Record<BarPlace, number>;
}): BarPlace {
  const { now, shape, bar, at } = options;
  const hidden = (place: BarPlace): number =>
    Math.max(0, Math.min(shape.right, bar.left + bar.width) - Math.max(shape.left, bar.left)) *
    Math.max(0, Math.min(shape.bottom, at[place] + bar.height) - Math.max(shape.top, at[place]));
  const other: BarPlace = now === "top" ? "bottom" : "top";
  return hidden(other) < hidden(now) ? other : now;
}
