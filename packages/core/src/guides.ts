// V5-F08: ruler guides of a page and of a frame, and the limits of square grids. They are help for the person who
// draws: no picture and no export draws them. Mirrors `editor_fields.rs`.
import { MAX_COORDINATE, isValidId, type Id, type Rgba } from "./index";
import { canvasColorError } from "./paintFields";

/** The most guides of the page, and of each frame. */
export const MAX_GUIDES = 200;
/** The side of a square of a square grid, in px. */
export const MIN_SQUARE_GRID_SIZE = 2;
export const MAX_SQUARE_GRID_SIZE = 4096;

/** `x`: a vertical line at a distance from the left edge; `y`: a horizontal one at a distance from the top. */
export type GuideAxis = "x" | "y";

/** A guide of a page stands in canvas coordinates, one of a frame in the coordinates of its frame. */
export interface Guide {
  /** Unique among the guides of its owner only, so a copied frame keeps its ids. */
  id: Id;
  axis: GuideAxis;
  position: number;
  /** Not dragged or removed on the canvas; a command changes it. */
  locked?: true;
  /** Opaque. Absent: the color of the editor. */
  color?: Rgba;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Why a list of guides cannot be kept, or null. `ownerKind` is the kind of the layer that holds it, absent for a
 * page. A guide is in the form of the document in memory, with an id object.
 */
export function guidesError(raw: unknown, context: string, ownerKind?: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  const at = `${context}.guides`;
  if (!Array.isArray(raw)) return `${at} must be an array`;
  if (raw.length > 0 && ownerKind !== undefined && ownerKind !== "frame") return `${at}: only frames have guides`;
  if (raw.length > MAX_GUIDES) return `${at}: a page or a frame has at most ${MAX_GUIDES} guides`;
  const seen = new Set<string>();
  for (const [index, guide] of raw.entries()) {
    const one = `${at}[${index}]`;
    if (!isRecord(guide)) return `${one} must be an object`;
    const id = isRecord(guide.id) ? guide.id.value : undefined;
    if (typeof id !== "string" || !isValidId(id)) return `${one}.id is not an id`;
    if (seen.has(id)) return `${one}: two guides have the id "${id}"`;
    seen.add(id);
    if (guide.axis !== "x" && guide.axis !== "y") return `${one}.axis must be "x" or "y"`;
    const { position, locked, color } = guide;
    if (typeof position !== "number" || !(Math.abs(position) <= MAX_COORDINATE)) {
      return `${one}.position must be a number within the coordinate limit`;
    }
    if (locked !== undefined && locked !== null && typeof locked !== "boolean") return `${one}.locked must be true or false`;
    if (color !== undefined && color !== null) {
      const wrong = canvasColorError(color, `${one}.color`);
      if (wrong) return wrong;
    }
  }
  return null;
}

/** The guide with its own keys only, as it is kept: `locked` only when true. */
export function cleanGuide(guide: Guide): Guide {
  const { id, axis, position, locked, color } = guide;
  return {
    id: { value: id.value },
    axis,
    position,
    ...(locked === true ? { locked } : {}),
    ...(color ? { color: { r: color.r, g: color.g, b: color.b, a: color.a } } : {}),
  };
}

/** The stored form of a list of guides: ids as strings, keys in the order the other writers use. */
export function guidesToWire(guides: readonly Guide[]): Record<string, unknown>[] {
  return guides.map((guide) => {
    const { id, ...rest } = cleanGuide(guide);
    return { id: id.value, ...rest };
  });
}

/** A frame needs `guides.1` for its guides and for a row or square grid; columns and baselines are older. */
export function nodeUsesGuides(node: Record<string, unknown>): boolean {
  const grids = Array.isArray(node.layout_grids) ? node.layout_grids : [];
  return (
    (Array.isArray(node.guides) && node.guides.length > 0) ||
    grids.some((grid) => isRecord(grid) && (grid.kind === "rows" || grid.kind === "square"))
  );
}

export function documentUsesPageGuides(document: Record<string, unknown>): boolean {
  const manifest = isRecord(document.manifest) ? document.manifest : {};
  const pages = Array.isArray(manifest.pages) ? manifest.pages : [];
  return pages.some((page) => isRecord(page) && Array.isArray(page.guides) && page.guides.length > 0);
}
