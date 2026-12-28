// V5-F14: the page as the engine paints it, as shapes. A vector file is written from this; the types mirror
// benchmarks/native/adapter/src/vector.rs. Lengths are px of the page.

/** `[offset, r, g, b, a]` */
export type ShapeStop = [number, number, number, number, number];
export type ShapeMatrix = [number, number, number, number, number, number];

export type ShapeFill =
  | { k: "solid"; rgb: [number, number, number]; a: number }
  /** `points` are x0, y0, x1, y1 in the unit square that `matrix` lays on the page. */
  | { k: "linear"; points: [number, number, number, number]; matrix: ShapeMatrix; stops: ShapeStop[] }
  | { k: "radial"; centre: [number, number]; radius: number; matrix: ShapeMatrix; stops: ShapeStop[] };

/** A solid line along a path, with a miter limit of 4. */
export interface ShapePen {
  width: number;
  cap: "butt" | "round" | "square";
  join: "miter" | "round" | "bevel";
}

export interface ShapePath {
  t: "path";
  layer: string;
  d: string;
  evenodd?: true;
  fill: ShapeFill;
  /** The paint goes along the path, not into it. */
  stroke?: ShapePen;
}

export interface ShapeImage {
  t: "image";
  layer: string;
  /** The stored bytes of an asset, or a PNG of `ShapeScene.pictures`. */
  src: { asset: string } | { picture: number };
  /** Where the picture lies, or its first tile: x, y, width, height, before `turn`. */
  rect: [number, number, number, number];
  turn?: ShapeMatrix;
  /** The picture repeats over all the space around it. */
  tile?: true;
  opacity?: number;
}

export interface ShapeGroup {
  t: "group";
  clip?: string;
  clip_evenodd?: true;
  /** `alpha` shows the group as far as the shapes cover, `outside` as far as they do not. */
  mask?: { kind: "alpha" | "outside"; c: ShapeNode[] };
  /** Standard deviation of the Gaussian blur of the group. */
  blur?: number;
  opacity?: number;
  /** The CSS name of the blend mode. */
  blend?: string;
  /** The group blends inside itself only. */
  isolate?: true;
  c: ShapeNode[];
}

/** Letters that stand together on a line. */
export interface ShapeText {
  t: "text";
  layer: string;
  /** In reading order. */
  text: string;
  /** The left end on the baseline, before `turn`, and how far the engine's letters reach. */
  x: number;
  y: number;
  width: number;
  size: number;
  /** The id of the face. */
  face: string;
  /** The letters read from right to left. */
  rtl?: true;
  turn?: ShapeMatrix;
  fill: ShapeFill;
}

export type ShapeNode = ShapeGroup | ShapePath | ShapeImage | ShapeText;

/** Something of a layer that the shapes do not hold. */
export interface ShapeLoss {
  layer: string;
  what: string;
  /** The file holds it as a picture; otherwise it is left out. */
  picture: boolean;
}

export interface ShapeScene {
  nodes: ShapeNode[];
  losses: ShapeLoss[];
  /** PNG files in base64. */
  pictures: string[];
  /** Layers whose text stays outlines although text was asked for. */
  outlined?: string[];
}

export interface ShapeOptions {
  /** Assets whose stored bytes can stand in the file as they are. */
  originals?: readonly string[];
  /** What SVG cannot express is embedded as a picture (the default); otherwise it is left out. */
  pictures?: boolean;
  /** Pixels of such a picture to a px of the page, 1 to 4; 2 by default. */
  pictureScale?: number;
  /** The part of the page the file shows; the layout viewport by default. It may be larger than the viewport. */
  shown?: { x: number; y: number; width: number; height: number };
  /** Letters of one colour are given as text, not as their outlines. */
  text?: boolean;
  /** The most base64 characters of one picture; by default what readers of XML take in one attribute. */
  largestPicture?: number;
  /**
   * The file is shown by a viewer at this many pixels to a px of the page. Where a viewer would draw differently
   * than the engine (an adjusted or tiled picture that is enlarged, a soft shadow of letters or of a path), the
   * engine's picture goes in.
   */
  displayScale?: number;
  /** For a format without a blur: a soft shadow is a picture of the shadow alone. */
  softPictures?: boolean;
  /** How pictures are drawn at another size. */
  resampling?: "smooth" | "sharp" | "pixels";
}
