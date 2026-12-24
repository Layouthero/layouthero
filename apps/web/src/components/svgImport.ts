// How an SVG file from the project becomes something on the canvas.
import { svgSize, svgToLayers, type Geometry, type SvgLayers } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import type { Asset } from "./AssetPanel.tsx";

/** The size a picture is placed at: its own. Stored SVG files have no size in their record, so the file is asked. */
export function placedSize(asset: Pick<Asset, "mime_type" | "url" | "width" | "height">): { width: number; height: number } {
  if (asset.mime_type !== "image/svg+xml") return { width: asset.width ?? 120, height: asset.height ?? 120 };
  const { width, height } = svgSize(atob(asset.url.slice(asset.url.indexOf(",") + 1)));
  // A layer is at least 1 px on each side; a smaller drawing grows as a whole.
  const scale = Math.max(1, 1 / Math.min(width, height));
  return { width: Number((width * scale).toFixed(3)), height: Number((height * scale).toFixed(3)) };
}

/** The largest place with the proportions of `picture` inside `box`, about the same centre. */
export function insideBox(box: Pick<Geometry, "x" | "y" | "width" | "height">, picture: { width: number; height: number }): Pick<Geometry, "x" | "y" | "width" | "height"> {
  const scale = Math.min(box.width / picture.width, box.height / picture.height);
  const [width, height] = [picture.width * scale, picture.height * scale];
  // The proportions of a stored size are rounded: less than a pixel of difference is the same picture shape.
  if (Math.abs(width - box.width) < 1 && Math.abs(height - box.height) < 1) return { x: box.x, y: box.y, width: box.width, height: box.height };
  const round = (value: number) => Number(value.toFixed(2));
  return { x: round(box.x + (box.width - width) / 2), y: round(box.y + (box.height - height) / 2), width: Math.max(1, round(width)), height: Math.max(1, round(height)) };
}

/** A layer named after its file: the layer list is read by a person. */
export function layerNameOf(fileName: string | undefined): string {
  return fileName?.replace(/\.[^.]*$/, "").trim().slice(0, 120) ?? "";
}

/** The drawing as editable layers, or why it stays one picture. `svg` has passed the import checks. */
export function layersOfSvg(svg: string, fileName: string): SvgLayers {
  return svgToLayers(svg, {
    root: layerNameOf(fileName) || "SVG",
    group: translateNow("import.svg.group"),
    rect: translateNow("import.svg.rect"),
    ellipse: translateNow("import.svg.ellipse"),
    path: translateNow("import.svg.path"),
  });
}

/** What the import dialog says about the file before it is imported. */
export function svgOutcome(svg: string, fileName: string): string {
  const layers = layersOfSvg(svg, fileName);
  return layers.ok
    ? translateNow("import.svg.layers", { count: layers.shapes })
    : translateNow("import.svg.picture", { reason: translateNow(`import.svg.reason.${layers.reason}`) });
}
