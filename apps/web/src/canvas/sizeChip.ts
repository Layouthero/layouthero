// The chip with the size beside the selection. At rest it lies where it hides nothing of the design, when there is such a place.
import type { Page } from "@layouthero/core";
import { byId } from "./byId.ts";
import type { Rect } from "./types.ts";

/** The chip on screen: wide enough for "1440 × 1024", and its distance from the box, past the lower handle. */
const WIDTH = 84;
const HEIGHT = 18;
export const CHIP_GAP = 10;

export type ChipPlace = "below" | "above" | "right" | "left";
/** A place beside the box, at its lower edge inside, or the point of the document where the middle of the chip's top edge lies, just off the frame that holds the box. */
export type ChipSpot = ChipPlace | "inside" | { x: number; y: number };

/** Farther from the box than this many points of the screen the size would belong to nothing. */
const NEAR = 48;
/** A box this many chips high and wide still shows what is in it with a chip at its lower edge. */
const ROOMY = 3;
/** The room around the middle of a handle of spacing that the chip leaves to it, in points of the screen. */
const HANDLE = 16;

const overlaps = (a: Rect, b: Rect): boolean => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;

/** The chip of `box` at a place, in document coordinates. */
function chipRect(box: Rect, place: ChipPlace, zoom: number): Rect {
  const size = { width: WIDTH / zoom, height: HEIGHT / zoom };
  const gap = CHIP_GAP / zoom;
  if (place === "right" || place === "left") {
    return { x: place === "right" ? box.x + box.width + gap : box.x - gap - size.width, y: box.y + (box.height - size.height) / 2, ...size };
  }
  return { x: box.x + (box.width - size.width) / 2, y: place === "below" ? box.y + box.height + gap : box.y - gap - size.height, ...size };
}

/**
 * Where the chip of `box` (document coordinates) lies on no layer other than the frames that hold the selection, the
 * best place first: under the box, over it, beside it. Over a frame of the page stands its name, so the chip stays
 * inside the frame there. With `onPictures` only words count: a chip on the edge of a picture hides nothing to read.
 */
export function chipPlaces(page: Page, selection: readonly string[], box: Rect, zoom: number, boxForNode: (id: string) => Rect | null, onPictures = false): ChipPlace[] {
  const nodes = byId(page.nodes);
  const chosen = new Set(selection);
  const holders = new Set<string>();
  for (const id of selection) {
    for (let up = nodes.get(id)?.parent_id?.value; up && !holders.has(up); up = nodes.get(up)?.parent_id?.value) holders.add(up);
  }
  const free = (chip: Rect, ids: readonly { value: string }[]): boolean =>
    ids.every(({ value: id }) => {
      const node = nodes.get(id);
      if (!node?.visible || chosen.has(id)) return true;
      if (holders.has(id)) return free(chip, node.children);
      const other = boxForNode(id);
      if (!other || !overlaps(chip, other)) return true;
      if (!onPictures || node.kind === "text" || node.kind === "instance") return false;
      return free(chip, node.children);
    });
  const top = chipRect(box, "above", zoom).y;
  const named = page.ordered_root_ids.some(({ value: id }) => chosen.has(id) || (holders.has(id) && (boxForNode(id)?.y ?? 0) > top));
  return (["below", "above", "right", "left"] as const).filter((place) => !(place === "above" && named) && free(chipRect(box, place, zoom), page.ordered_root_ids));
}

/**
 * The first of the free places that is in view. The size is always shown, never cut and always at the layer: with no
 * free place beside it, it stands just off the frame that holds the layer (`roots`, that frame first) when its edge is
 * near, else at the lower edge inside a large layer, else over what lies beside a small one: where no words are
 * (`onPictures`), or under it. A place where a handle (`keep`, their middles) would be under it comes after all others.
 */
export function chipInView(places: readonly ChipPlace[], box: Rect, zoom: number, view: Rect, roots: readonly Rect[] = [], onPictures: readonly ChipPlace[] = [], keep: readonly { x: number; y: number }[] = []): ChipSpot {
  const within = (chip: Rect): boolean =>
    chip.x >= view.x && chip.y >= view.y && chip.x + chip.width <= view.x + view.width && chip.y + chip.height <= view.y + view.height;
  const handles = keep.map(({ x, y }) => ({ x: x - HANDLE / zoom / 2, y: y - HANDLE / zoom / 2, width: HANDLE / zoom, height: HANDLE / zoom }));
  const clear = (chip: Rect): boolean => !handles.some((handle) => overlaps(chip, handle));
  const inView = (place: ChipPlace): boolean => within(chipRect(box, place, zoom)) && clear(chipRect(box, place, zoom));
  const beside = places.find(inView);
  if (beside) return beside;
  const [width, height, gap] = [WIDTH / zoom, HEIGHT / zoom, CHIP_GAP / zoom];
  const root = roots[0];
  if (root && overlaps(box, view)) {
    const level = Math.min(Math.max(box.y + box.height / 2, view.y + height), view.y + view.height - height) - height / 2;
    const spots = [
      { x: root.x + root.width + gap, far: root.x + root.width - (box.x + box.width) },
      { x: root.x - gap - width, far: box.x - root.x },
    ];
    const spot = spots.find(({ x, far }) => {
      const chip = { x, y: level, width, height };
      return far * zoom <= NEAR && within(chip) && clear(chip) && !roots.some((frame) => overlaps(chip, frame));
    });
    if (spot) return { x: spot.x + width / 2, y: level };
  }
  const inside = { x: box.x + (box.width - width) / 2, y: box.y + box.height - gap - height, width, height };
  if (box.width >= ROOMY * width && box.height >= ROOMY * height && within(inside) && clear(inside)) return "inside";
  const all = ["below", "above", "right", "left"] as const;
  return onPictures.find(inView) ?? all.find(inView) ?? all.find((place) => within(chipRect(box, place, zoom))) ?? "below";
}
