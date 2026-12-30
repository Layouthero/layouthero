// node.surface -> CSS (D09). Everything CSS can express faithfully is written; anything it
// cannot express exactly gets an explicit diagnostic so a loss is never silent.
import { blendDiagnostic, blurDraws, compositeFills, fileNamePart, isKnownBlend, resolveCornerRadii, sampleGradient, type FillImage, type FillLayer, type Document, type Gradient, type GradientStop, type Node, type Rgba, type StrokeLayer, grownRadius, type BlurEffect, type ShadowEffect, parseId } from "@layouthero/core";
import { statePlan } from "./controlStates";
import { boxFollows } from "./boxFollows";
import { expandForExport } from "./widthCopies";
import { blendsUnlikeCss, imageLayerAsset, isNetworkNode, surfaceWithoutNetwork } from "./networkSvg";
import { needsOwnBox, ownStrokeBoxes, type ExtraRule } from "./strokeBox";
import { stillFileName } from "./assetNames";
import type { ExportDiagnostic, ExportFormat, RasterFillRef } from "./types";

export interface SurfaceCss {
  /** Rules beside the one of the layer: a stroke on its own box, the selection of painted text. */
  rules?: ExtraRule[];
  /** A `<filter>` the layer refers to, to be written inside its element (`paint.on-content.2`). */
  filter?: string;
  /** camelCase property -> value, same shape as the other style maps of the exporter. */
  style: Record<string, string>;
  diagnostics: ExportDiagnostic[];
  /** Asset refs painted by image fills (they travel through provenance, not the HTML). */
  assetRefs: string[];
  /**
   * The declarations of a box around the letters of a text, larger than the layer by what they reach out of it:
   * the fills painted on letters stand there, because CSS cuts a background to its own box.
   */
  paintBox?: Record<string, string>;
}

/** Px the letters of a text reach out of its box, on each side and above and below. */
export interface Reach {
  x: number;
  y: number;
}

const num = (value: number): string => String(Number(value.toFixed(4)));
const pct = (fraction: number): string => `${num(fraction * 100)}%`;

/** What the HTML export writes as the variable of a token in place of a value (`withAppearanceVariables`). */
export interface ColorVariable {
  name: string;
  /** The opacity the layer gives the color of the token, 0 to 1. */
  factor: number;
}
export type VariableColor = Rgba & { variable?: ColorVariable };
export interface WidthVariable {
  name: string;
  /** A number token has no unit in CSS; spacing and radius tokens are written in px. */
  unitless: boolean;
}
export type VariableStroke = StrokeLayer & { widthVariable?: WidthVariable };

/** One shadow as `box-shadow` writes it. */
export function shadowCss(s: { kind: string; offset_x: number; offset_y: number; blur: number; spread: number; color: VariableColor }): string {
  return `${s.kind === "inner" ? "inset " : ""}${num(s.offset_x)}px ${num(s.offset_y)}px ${num(Math.max(0, s.blur))}px ${num(s.spread)}px ${rgba(s.color)}`;
}

/** `times` the width of a stroke. */
function widthCss(stroke: VariableStroke, times: number): string {
  const variable = stroke.widthVariable;
  if (!variable) return `${num(stroke.thickness * times)}px`;
  if (variable.unitless) return `calc(var(${variable.name}) * ${times}px)`;
  return times === 1 ? `var(${variable.name})` : `calc(var(${variable.name}) * ${times})`;
}

function withoutVariable(stop: GradientStop): GradientStop {
  const { variable: _variable, ...color } = stop.color as VariableColor;
  return { ...stop, color };
}

function rgba(color: VariableColor, opacity = 1): string {
  if (color.variable) {
    const share = color.variable.factor * opacity;
    const value = `var(${color.variable.name})`;
    return share >= 1 ? value : `color-mix(in srgb, ${value} ${num(share * 100)}%, transparent)`;
  }
  const alpha = Math.min(1, Math.max(0, (color.a / 255) * opacity));
  return alpha >= 1 ? `rgb(${color.r},${color.g},${color.b})` : `rgba(${color.r},${color.g},${color.b},${num(alpha)})`;
}

/** Path CSS uses for an image fill. The bytes are not embedded: provenance lists the asset. */
export function imageFillUrl(assetRef: string): string {
  return `assets/${encodeURIComponent(assetRef)}`;
}

function fixedSize(node: Node): { w: number; h: number } | null {
  if (boxFollows(node)) return null;
  const { width, height } = node.geometry;
  return width > 0 && height > 0 ? { w: width, h: height } : null;
}

/** Formats whose exporter writes an angular gradient as a CSS `conic-gradient`. */
export const ANGULAR_GRADIENT_FORMATS: readonly ExportFormat[] = ["html", "react"];

export interface AngularGradientExport {
  /** Exporters that write the gradient (all go through `surfaceToCss`). */
  formats: readonly ExportFormat[];
  /**
   * What the exporters write for this fill: a CSS `conic-gradient` where it is exact (square fixed
   * box), otherwise a PNG image rendered by the real engine (needs `ExportOptions.rasterFills`).
   */
  writer: "conic-gradient" | "image";
  /** True when a CSS conic-gradient paints the same colours as the editor, so no image is needed. */
  exact: boolean;
  /** Why it is not exact: the box proportions are unknown, or the fixed box is not square. */
  problem: "unfixed-box" | "non-square-box" | null;
  /** Fixed box size in px used for the estimate, null when the box is not fixed. */
  size: { w: number; h: number } | null;
  /** Largest shift of a stop position in degrees a conic-gradient would have, null when the box is not fixed. */
  maxAngleErrorDegrees: number | null;
  /** English text shared by the export diagnostic when the fill is written as an image. */
  message: string;
  /** English text of the diagnostic when no image could be produced and a conic-gradient is written. */
  conicMessage: string;
}

/** Key of one fill in `ExportOptions.rasterFills`. */
export function angularRasterKey(nodeId: string, fillId: string): string {
  return `${nodeId}:${fillId}`;
}

/**
 * What the exporters do with an angular gradient on `node`. CSS has `conic-gradient`, which is exact
 * only on a square fixed box: the editor measures the angle in normalised box space (u,v), CSS in
 * pixels, so on a W x H box a ray at editor angle t is drawn at atan2(H sin t, W cos t). Everywhere
 * else the export writes that fill as a PNG rendered by the editor's own engine (the web app produces
 * it, see `angularRasterTargets`); without such an image it falls back to the conic-gradient and says so.
 */
export function angularGradientExport(node: Node): AngularGradientExport {
  const size = fixedSize(node);
  const base = { formats: ANGULAR_GRADIENT_FORMATS, size };
  if (size && Math.abs(size.w - size.h) < 1e-6) {
    const message = `Angular gradient on ${node.id.value} is written exactly as a CSS conic-gradient.`;
    return { ...base, writer: "conic-gradient", exact: true, problem: null, maxAngleErrorDegrees: 0, message, conicMessage: message };
  }
  if (!size) {
    const why = `Object ${node.id.value} uses an angular gradient, and CSS conic-gradient measures angles in pixels. The box proportions are not fixed (Fill, Hug or a percent)`;
    return {
      ...base,
      writer: "image",
      exact: false,
      problem: "unfixed-box",
      maxAngleErrorDegrees: null,
      message: `${why}, so the export draws that fill as a PNG image at the exported size. Resizing the box in the exported page scales the image`,
      conicMessage: `${why}, so the angles of the stops shift with the final size. It is written as a CSS conic-gradient`,
    };
  }
  let worst = 0;
  for (let degrees = 0; degrees <= 90; degrees += 0.05) {
    const t = (degrees * Math.PI) / 180;
    worst = Math.max(worst, Math.abs((Math.atan2(size.h * Math.sin(t), size.w * Math.cos(t)) * 180) / Math.PI - degrees));
  }
  const maxAngleErrorDegrees = Math.round(worst * 10) / 10;
  const why = `Object ${node.id.value} uses an angular gradient, and CSS conic-gradient measures angles in pixels. On a ${num(size.w)}x${num(size.h)} box the stop angles would shift by up to ${maxAngleErrorDegrees} degrees`;
  return {
    ...base,
    writer: "image",
    exact: false,
    problem: "non-square-box",
    maxAngleErrorDegrees,
    message: `${why}, so the export draws that fill as a PNG image rendered by the editor engine`,
    conicMessage: `${why}. It is written as a CSS conic-gradient`,
  };
}

/** One angular fill the web app must rasterise because a conic-gradient would not match the editor. */
export interface AngularRasterTarget {
  key: string;
  nodeId: string;
  fillId: string;
  /** Box size in CSS px: the fixed size, or the exported geometry when the box is Fill/Hug. */
  width: number;
  height: number;
  fixed: boolean;
  /** Where the export bundle stores the PNG, relative to the exported page. */
  path: string;
  node: Node;
  fill: FillLayer;
}

function rasterFileName(nodeId: string, fillId: string): string {
  return `assets/lh-angular-${fileNamePart(nodeId)}-${fileNamePart(fillId)}.png`;
}

/**
 * The one color that single colors over an opaque one make, by the editor's own arithmetic; null for any
 * other stack. The browser would mix at the edge of a letter, after cutting each color to it.
 */
function mixedColour(fills: readonly FillLayer[]): FillLayer | null {
  const [bottom] = fills;
  if (!bottom || bottom.paint.kind !== "solid" || bottom.paint.color.a < 255 || bottom.opacity < 1) return null;
  if (!fills.every((fill) => fill.paint.kind === "solid" && (fill.blend === "normal" || isKnownBlend(fill.blend)))) return null;
  const { color } = compositeFills(fills, 0, 0, () => null);
  return { id: "text-mix", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color } };
}

const turns = (node: Node): boolean => node.surface?.fills?.some((fill) => fill.paint.kind === "gradient" && fill.paint.gradient.kind === "angular") ?? false;
const turned = (node: Node): string => JSON.stringify([node.surface, node.geometry.width, node.geometry.height]);

/**
 * The layer a look of a control draws, under a name of its own for the picture of an angular gradient where it draws
 * another than `atRest`, the layer of the same name in the page. A layer without one stays as it is.
 */
export function lookRasterNode(node: Node, atRest: Node | undefined): Node {
  if (!turns(node) || (atRest && turned(atRest) === turned(node))) return node;
  const drawn = turned(node);
  let hash = 2166136261;
  for (let at = 0; at < drawn.length; at += 1) hash = Math.imul(hash ^ drawn.charCodeAt(at), 16777619) >>> 0;
  return { ...node, id: parseId(`${node.id.value.slice(0, 110)}~${hash.toString(36)}`) };
}

/** Visible, non-exact angular gradient fills of the exported layers (instances expanded), in document order. */
export function angularRasterTargets(document: Document): AngularRasterTarget[] {
  const out: AngularRasterTarget[] = [];
  const expanded = expandForExport(document);
  // With controls: the layers that only looks have, and the looks that draw another gradient than the page.
  const plan = statePlan(expanded.source, expanded, expanded.document, (part) => part, expanded.choice);
  const nodes = (plan ? plan.document() : expanded.document).manifest.pages.flatMap((page) => page.nodes);
  const atRest = new Map(plan ? nodes.map((node) => [node.id.value, node]) : []);
  const looks = (plan?.lookNodes ?? []).map((node) => {
    const id = node.id.value.replace(/~\d+$/, "");
    return lookRasterNode({ ...node, id: parseId(id) }, atRest.get(id));
  });
  const seen = new Set<string>();
  for (const node of [...nodes, ...looks]) {
    if (node.kind === "text") continue; // only its glyphs are drawn
    for (const fill of node.surface?.fills ?? []) {
      if (!fill.visible || fill.opacity <= 0) continue;
      if (fill.blend !== "normal" && !isKnownBlend(fill.blend)) continue;
      if (fill.paint.kind !== "gradient" || fill.paint.gradient.kind !== "angular") continue;
      if (angularGradientExport(node).exact) continue;
      const fixed = fixedSize(node);
      const width = fixed?.w ?? node.geometry.width;
      const height = fixed?.h ?? node.geometry.height;
      if (!(width > 0) || !(height > 0)) continue;
      if (seen.has(angularRasterKey(node.id.value, fill.id))) continue;
      seen.add(angularRasterKey(node.id.value, fill.id));
      out.push({
        key: angularRasterKey(node.id.value, fill.id),
        nodeId: node.id.value,
        fillId: fill.id,
        width,
        height,
        fixed: fixed !== null,
        path: rasterFileName(node.id.value, fill.id),
        node,
        fill,
      });
    }
  }
  return out;
}

function sortedStops(gradient: Gradient): GradientStop[] {
  return [...gradient.stops].sort((a, b) => a.offset - b.offset);
}

/** Extra stops between two stops of different alpha; enough for a colour error below one step. */
const ALPHA_STEPS = 16;

/**
 * The editor interpolates colour and alpha separately, CSS interpolates premultiplied colour. Between
 * stops of different alpha the editor's own colours are written as extra stops, so both look the same.
 */
function straightAlphaStops(stops: GradientStop[]): GradientStop[] {
  return stops.flatMap((stop, index) => {
    const next = stops[index + 1];
    if (!next || next.color.a === stop.color.a || next.offset <= stop.offset) return [stop];
    const steps = Array.from({ length: ALPHA_STEPS - 1 }, (_, i) => {
      const t = (i + 1) / ALPHA_STEPS;
      const mix = (a: number, b: number) => Number((a + (b - a) * t).toFixed(2));
      return {
        id: `${stop.id}-${i + 1}`,
        offset: stop.offset + (next.offset - stop.offset) * t,
        color: {
          r: mix(stop.color.r, next.color.r),
          g: mix(stop.color.g, next.color.g),
          b: mix(stop.color.b, next.color.b),
          a: mix(stop.color.a, next.color.a),
        },
      };
    });
    return [stop, ...steps];
  });
}

function stopList(stops: GradientStop[], opacity: number, position: (offset: number) => string): string {
  return stops.map((stop) => `${rgba(stop.color, opacity)} ${position(stop.offset)}`).join(", ");
}

interface Painted {
  image: string;
  size: string;
  position: string;
  /** CSS `background-repeat`; absent means `no-repeat`. */
  repeat?: string;
  /** Alpha of every pixel is 255 once opacity is applied. */
  opaque: boolean;
}

function solidLayer(color: Rgba, opacity: number): Painted {
  const value = rgba(color, opacity);
  return { image: `linear-gradient(${value}, ${value})`, size: "100% 100%", position: "center", opaque: Math.round(color.a * opacity) >= 255 };
}

function gradientLayer(
  node: Node,
  fillId: string,
  gradient: Gradient,
  opacity: number,
  diagnostics: ExportDiagnostic[],
  rasters: Record<string, RasterFillRef> | undefined,
  grown?: Reach,
): Painted {
  // Over a box grown by `grown` the gradient stays where the layer's own box has it.
  const inX = grown ? node.geometry.width / (node.geometry.width + 2 * grown.x) : 1;
  const inY = grown ? node.geometry.height / (node.geometry.height + 2 * grown.y) : 1;
  const atX = (x: number) => 0.5 + (x - 0.5) * inX;
  const atY = (y: number) => 0.5 + (y - 0.5) * inY;
  const raster = gradient.kind === "angular" ? rasters?.[angularRasterKey(node.id.value, fillId)] : undefined;
  const authored = sortedStops(gradient);
  const opaque = authored.every((stop) => Math.round(stop.color.a * opacity) >= 255);
  const alphaVaries = authored.some((stop) => stop.color.a !== authored[0]!.color.a);
  // The stops added between two of different alpha are fixed colors, so the ones they stand between are too.
  const stops = raster ? authored : straightAlphaStops(alphaVaries ? authored.map(withoutVariable) : authored);
  const loss = (ruleId: string, message: string, suggestion?: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message, ...(suggestion ? { suggestion } : {}) });
  if (alphaVaries && !raster) {
    diagnostics.push({
      ruleId: "SURFACE_GRADIENT_ALPHA",
      severity: "info",
      nodeId: node.id,
      message: `Gradient on ${node.id.value} fades between stops of different opacity. CSS mixes such colors differently from the editor, so the export writes extra stops in between that repeat the editor's colours.`,
    });
  }
  const size = fixedSize(node);

  if (gradient.kind === "radial") {
    if (gradient.r === 0 || stops.length === 1) return solidLayer(sampleGradient(gradient, 0, 0), opacity);
    // Ellipse radii in % are relative to the box width/height, which is exactly the u,v space.
    const image = `radial-gradient(ellipse ${pct(gradient.r * inX)} ${pct(gradient.r * inY)} at ${pct(atX(gradient.cx))} ${pct(atY(gradient.cy))}, ${stopList(stops, opacity, (o) => pct(o))})`;
    return { image, size: "100% 100%", position: "center", opaque };
  }

  if (gradient.kind === "angular") {
    const capability = angularGradientExport(node);
    if (!capability.exact && raster) {
      // The engine's own render of this fill, fill opacity included. Stretched to the box, so a
      // fixed box shows it 1:1 (the PNG is 2x) and a Fill/Hug box scales it.
      diagnostics.push({ ruleId: "SURFACE_GRADIENT_ANGULAR", severity: "info", nodeId: node.id, message: capability.message });
      if (capability.problem === "unfixed-box") {
        loss(
          "SURFACE_GRADIENT_ANGULAR_SCALES",
          `The image of the angular gradient on ${node.id.value} is ${num(raster.width)}x${num(raster.height)} px; resizing the box in the exported page scales it, so the gradient is stretched.`,
          "Give the object a fixed size, or replace the image with a conic-gradient in the target project.",
        );
      }
      return { image: `url("${raster.path}")`, size: "100% 100%", position: "center", opaque };
    }
    if (!capability.exact) {
      loss("SURFACE_GRADIENT_ANGULAR", capability.conicMessage, "Give the object a square fixed size.");
    }
    const image = `conic-gradient(from ${num(gradient.rotation + 90)}deg at ${pct(atX(gradient.cx))} ${pct(atY(gradient.cy))}, ${stopList(stops, opacity, (o) => `${num(o * 360)}deg`)})`;
    return { image, size: "100% 100%", position: "center", opaque };
  }

  const dx = gradient.x1 - gradient.x0;
  const dy = gradient.y1 - gradient.y0;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0 || stops.length === 1) return solidLayer(sampleGradient(gradient, 0, 0), opacity);

  // Axis-aligned gradients are exact at any size: the gradient line is the full box side.
  if (dy === 0) {
    const image = `linear-gradient(to right, ${stopList(stops, opacity, (o) => pct(atX(gradient.x0 + o * dx)))})`;
    return { image, size: "100% 100%", position: "center", opaque };
  }
  if (dx === 0) {
    const image = `linear-gradient(to bottom, ${stopList(stops, opacity, (o) => pct(atY(gradient.y0 + o * dy)))})`;
    return { image, size: "100% 100%", position: "center", opaque };
  }

  // Diagonal: the editor measures the angle in normalised box space, CSS in pixels. With the pixel
  // size known the CSS gradient line is derived so that every pixel gets the same t.
  const w = size?.w ?? 100;
  const h = size?.h ?? 100;
  if (!size) {
    loss(
      "SURFACE_GRADIENT_ANGLE",
      `Diagonal linear gradient on ${node.id.value} depends on the box proportions, which are not fixed (Fill, Hug or a percent). It is written for a square box.`,
      "Give the object a fixed size.",
    );
  }
  const gx = dx / w;
  const gy = dy / h;
  const glen = Math.hypot(gx, gy);
  const angle = Math.atan2(gx, -gy); // CSS: 0deg points up, clockwise
  const ux = Math.sin(angle);
  const uy = -Math.cos(angle);
  const lineLength = Math.abs(w * ux) + Math.abs(h * uy);
  const start = lineLength / 2 - ((w / 2 - gradient.x0 * w) * ux + (h / 2 - gradient.y0 * h) * uy);
  const span = len2 / glen;
  // The line of the same angle over the grown box is longer and has the same middle.
  let inLine = 1;
  if (grown) {
    const [width, height] = [node.geometry.width, node.geometry.height];
    const along = (w2: number, h2: number) => Math.abs(w2 * ux) + Math.abs(h2 * uy);
    inLine = along(width, height) / along(width + 2 * grown.x, height + 2 * grown.y);
  }
  const image = `linear-gradient(${num((angle * 180) / Math.PI)}deg, ${stopList(stops, opacity, (o) => pct(0.5 + ((start + o * span) / lineLength - 0.5) * inLine))})`;
  return { image, size: "100% 100%", position: "center", opaque };
}

/**
 * CSS for an image fill by scale mode. Absent mode = fill = `cover`, the look every earlier
 * document had. "fill" and "fit" map to `cover` / `contain`, "crop" to natural size centred, "tile"
 * to a repeating natural-size background from the top-left corner. CSS cannot scale a background by
 * a factor without knowing the image size, so a `tile_scale` other than 1 is reported, not guessed.
 */
function imageLayer(node: Node, fill: FillLayer, diagnostics: ExportDiagnostic[]): Painted {
  const paint = fill.paint as FillImage;
  const image = `url("${imageFillUrl(paint.asset_ref)}")`;
  switch (paint.scale_mode ?? "fill") {
    case "fit":
      return { image, size: "contain", position: "center", opaque: false };
    case "crop":
      return { image, size: "auto", position: "center", opaque: false };
    case "tile":
      if (paint.tile_scale !== undefined && paint.tile_scale !== 1) {
        diagnostics.push({
          ruleId: "SURFACE_FILL_IMAGE_TILE_SCALE",
          severity: "warning",
          nodeId: node.id,
          message: `Image fill ${fill.id} on ${node.id.value} tiles at ${paint.tile_scale}x; CSS cannot scale a background by a factor without the image size, so it is exported tiled at natural size.`,
          suggestion: "Resize the image to the tile size you want, or set background-size by hand in the target project.",
        });
      }
      return { image, size: "auto", position: "0 0", repeat: "repeat", opaque: false };
    default:
      return { image, size: "cover", position: "center", opaque: false };
  }
}

function fillLayers(
  node: Node,
  fills: readonly FillLayer[],
  diagnostics: ExportDiagnostic[],
  assetRefs: string[],
  rasters: Record<string, RasterFillRef> | undefined,
  grown?: Reach,
  animated?: ReadonlySet<string>,
): { style: Record<string, string>; stillRule?: ExtraRule } {
  const images: string[] = [];
  const sizes: string[] = [];
  const positions: string[] = [];
  const repeats: string[] = [];
  const blends: string[] = [];
  // The color of the layer lies under its fills. Text has it in the stack it passes instead.
  let belowOpaque = node.kind !== "text" && node.paint.kind === "solid" && node.paint.a === 255;
  let usesBlend = false;

  for (const fill of fills) {
    if (!fill.visible || fill.opacity <= 0) continue;
    if (fill.blend !== "normal" && !isKnownBlend(fill.blend)) {
      // The editor skips a layer with an unknown blend token; so does the export.
      diagnostics.push({
        ruleId: "SURFACE_BLEND_UNKNOWN",
        severity: "warning",
        nodeId: node.id,
        message: `${blendDiagnostic(fill.blend) ?? "Unknown blend mode"} (fill ${fill.id} on ${node.id.value}); the layer is left out of the export as in the editor.`,
      });
      continue;
    }
    let painted: Painted;
    if (fill.paint.kind === "solid") {
      painted = solidLayer(fill.paint.color, fill.opacity);
    } else if (fill.paint.kind === "gradient") {
      painted = gradientLayer(node, fill.id, fill.paint.gradient, fill.opacity, diagnostics, rasters, grown);
    } else {
      if (fill.paint.status === "broken") {
        diagnostics.push({
          ruleId: "SURFACE_FILL_IMAGE_BROKEN",
          severity: "warning",
          nodeId: node.id,
          message: `Image fill ${fill.id} on ${node.id.value} points to a broken asset (${fill.paint.asset_ref}) and is left out of the export.`,
          suggestion: "Repair or replace the image in Design, then export again.",
        });
        continue;
      }
      assetRefs.push(fill.paint.asset_ref);
      if (fill.opacity < 1) {
        diagnostics.push({
          ruleId: "SURFACE_FILL_IMAGE_OPACITY",
          severity: "warning",
          nodeId: node.id,
          message: `Image fill ${fill.id} on ${node.id.value} has opacity ${fill.opacity}; a CSS background image cannot carry its own opacity, so it is exported at full opacity.`,
          suggestion: "Bake the opacity into the image.",
        });
      }
      painted = imageLayer(node, fill, diagnostics);
    }
    if (fill.blend !== "normal") {
      usesBlend = true;
      if (!belowOpaque && blendsUnlikeCss(fill.blend)) {
        diagnostics.push({
          ruleId: "SURFACE_FILL_BLEND_ALPHA",
          severity: "warning",
          nodeId: node.id,
          message: `Fill ${fill.id} on ${node.id.value} uses blend "${fill.blend}" without an opaque color or layer below it; CSS draws it differently from the editor there.`,
          suggestion: "Put an opaque color or fill under it.",
        });
      }
    }
    images.push(painted.image);
    sizes.push(painted.size);
    positions.push(painted.position);
    repeats.push(painted.repeat ?? "no-repeat");
    blends.push(fill.blend);
    belowOpaque = belowOpaque || painted.opaque;
  }

  const asset = imageLayerAsset(node);
  if (asset) {
    // The picture lies over the fills, or under them when they are drawn on it (`paint.on-content.1`).
    const add = <T>(list: T[], value: T) => (node.surface?.on_content === true ? list.unshift(value) : list.push(value));
    add(images, `url("${imageFillUrl(asset)}")`);
    add(sizes, "100% 100%");
    add(positions, "center");
    add(repeats, "no-repeat");
    add(blends, "normal");
  }

  // Engine order is bottom-first; CSS lists the top layer first.
  images.reverse();
  sizes.reverse();
  positions.reverse();
  repeats.reverse();
  blends.reverse();
  const style: Record<string, string> = {};
  if (images.length > 0) {
    style.backgroundImage = images.join(", ");
    style.backgroundSize = sizes.join(", ");
    style.backgroundPosition = positions.join(", ");
    style.backgroundRepeat = repeats.join(", ");
    if (usesBlend) style.backgroundBlendMode = blends.join(", ");
    // A picture fills the layer, not the box grown around it.
    if (grown && images.some((image) => image.startsWith("url("))) {
      style.backgroundOrigin = images.map((image) => (image.startsWith("url(") ? "content-box" : "padding-box")).join(", ");
    }
  }
  const stillImages = images.map((image) => {
    for (const ref of animated ?? []) if (image === `url("${imageFillUrl(ref)}")`) return `url("${imageFillUrl(stillFileName(ref))}")`;
    return image;
  });
  return {
    style,
    ...(images.length > 0 && stillImages.some((image, at) => image !== images[at])
      ? { stillRule: { suffixes: [""], style: { backgroundImage: stillImages.join(", ") }, media: "(prefers-reduced-motion: reduce)" } }
      : {}),
  };
}

/**
 * What a CSS border or outline draws for a dash pattern. Chromium paints `dashed` with dashes of
 * 2w and gaps of w (w >= 3) or dashes of 3w and gaps of 2w (w < 3), and stretches the gaps so a
 * whole number of dashes fits each side. Only a pattern equal to that default is written as
 * `dashed`; any other pattern cannot be expressed.
 */
function dashKind(stroke: StrokeLayer): "solid" | "dashed" | "other" {
  const dash = stroke.dash.filter((value) => value > 0);
  if (dash.length === 0) return "solid";
  const w = stroke.thickness;
  const [on, off] = w >= 3 ? [2 * w, w] : [3 * w, 2 * w];
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  return stroke.dash.length === 2 && close(stroke.dash[0]!, on) && close(stroke.dash[1]!, off) ? "dashed" : "other";
}

interface StrokeCss {
  /** box-shadow entries, top-most first. */
  shadows: string[];
  outline?: { value: string; offset: string };
}

/**
 * Strokes as CSS. Solid strokes are rings written as box-shadow (inset for the inner half, outer
 * for the outer half), which never moves or resizes the box and follows border-radius. A dashed
 * stroke needs a line style, so it is written as `outline`, which also follows border-radius and
 * takes no layout space. Everything else gets a loss diagnostic.
 */
function strokeLayers(node: Node, surface: NonNullable<Node["surface"]>, diagnostics: ExportDiagnostic[]): StrokeCss {
  const out: StrokeCss = { shadows: [] };
  const strokes = (surface.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0);
  if (strokes.length === 0) return out;
  const warn = (ruleId: string, message: string, suggestion?: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message, ...(suggestion ? { suggestion } : {}) });
  if (surface.path_open || (surface.curves?.length ?? 0) > 0 || surface.network) {
    warn(
      "SURFACE_STROKE_VECTOR",
      `Stroke on vector ${node.id.value} follows a path, not the box; it is not part of this export.`,
      "Export the object as an image or SVG.",
    );
    return out;
  }
  const radii = surface.corners?.radii ?? [0, 0, 0, 0];
  const sharp = node.kind !== "ellipse" && radii.every((r) => !(r > 0));
  // The editor paints later strokes on top; CSS lists the top shadow first.
  for (const stroke of [...strokes].reverse()) {
    const color = rgba(stroke.color);
    let kind = dashKind(stroke);
    if (kind === "other") {
      warn(
        "SURFACE_STROKE_DASH",
        `Stroke ${stroke.id} on ${node.id.value} has the dash pattern [${stroke.dash.join(", ")}], which CSS cannot draw exactly; it is exported as a solid line.`,
        "Use a solid stroke, or accept the browser's default dashes.",
      );
      kind = "solid";
    }
    if (kind === "dashed" && out.outline) {
      warn(
        "SURFACE_STROKE_DASH_MULTI",
        `Stroke ${stroke.id} on ${node.id.value} is dashed, but a CSS element can carry only one dashed line; it is exported as a solid line.`,
      );
      kind = "solid";
    }
    if (kind === "dashed") {
      out.outline = {
        value: `${widthCss(stroke, 1)} dashed ${color}`,
        offset: stroke.align === "inner" ? widthCss(stroke, -1) : stroke.align === "center" ? widthCss(stroke, -0.5) : "0px",
      };
      diagnostics.push({
        ruleId: "SURFACE_STROKE_DASH_FIT",
        severity: "info",
        nodeId: node.id,
        message: `Dashed stroke ${stroke.id} on ${node.id.value} uses the browser's dashes; the browser stretches the gaps so a whole number of dashes fits each side.`,
      });
      if (stroke.cap !== "butt") {
        warn("SURFACE_STROKE_CAP", `Stroke ${stroke.id} on ${node.id.value} has ${stroke.cap} caps; CSS dashes always have flat ends.`);
      }
    } else if (stroke.align === "inner") {
      out.shadows.push(`inset 0 0 0 ${widthCss(stroke, 1)} ${color}`);
    } else if (stroke.align === "outer") {
      out.shadows.push(`0 0 0 ${widthCss(stroke, 1)} ${color}`);
    } else {
      out.shadows.push(`inset 0 0 0 ${widthCss(stroke, 0.5)} ${color}`, `0 0 0 ${widthCss(stroke, 0.5)} ${color}`);
    }
    if (stroke.join !== "miter" && stroke.align !== "inner" && sharp) {
      warn(
        "SURFACE_STROKE_JOIN",
        `Stroke ${stroke.id} on ${node.id.value} has ${stroke.join} joins; CSS draws mitered corners on a square box.`,
        "Round the box corners, or accept mitered corners.",
      );
    }
  }
  return out;
}

const NOT_EXPORTED: Array<[keyof NonNullable<Node["surface"]>, string, string]> = [
  ["mask", "SURFACE_MASK_NOT_EXPORTED", "Masks"],
  ["boolean", "SURFACE_BOOLEAN_NOT_EXPORTED", "Boolean shapes"],
  ["curves", "SURFACE_VECTOR_NOT_EXPORTED", "Vector curves"],
  ["network", "SURFACE_VECTOR_NOT_EXPORTED", "Vector networks"],
  ["image_adjust", "SURFACE_IMAGE_ADJUST_NOT_EXPORTED", "Image adjustments (exposure, saturation, contrast)"],
];

export function surfaceToCss(node: Node, rasters?: Record<string, RasterFillRef>, reach?: Reach, animated?: ReadonlySet<string>): SurfaceCss {
  const diagnostics: ExportDiagnostic[] = [];
  const assetRefs: string[] = [];
  const style: Record<string, string> = {};
  const stillRules: ExtraRule[] = [];
  const asset = imageLayerAsset(node);
  if (!node.surface) {
    if (asset) {
      const filled = fillLayers(node, [], diagnostics, assetRefs, rasters, undefined, animated);
      Object.assign(style, filled.style);
      if (filled.stillRule) stillRules.push(filled.stillRule);
    }
    return { style, diagnostics, assetRefs, ...(stillRules.length > 0 ? { rules: stillRules } : {}) };
  }
  if (node.kind === "text") return textSurface(node, node.surface, reach, animated);
  // A network or path paints its shape, not its box: `networkSvg` draws fills, strokes and shadows.
  const surface = isNetworkNode(node) ? surfaceWithoutNetwork(node.surface) : node.surface;
  const size = fixedSize(node);

  if (asset || (surface.fills && surface.fills.length > 0)) {
    const filled = fillLayers(node, surface.fills ?? [], diagnostics, assetRefs, rasters, undefined, animated);
    Object.assign(style, filled.style);
    if (filled.stillRule) stillRules.push(filled.stillRule);
  }

  // The editor ignores corner radii on an ellipse; `nodeStyle` gives it its round shape.
  if (surface.corners && node.kind !== "ellipse") {
    const { smooth } = surface.corners;
    const radii = size ? resolveCornerRadii(size.w, size.h, surface.corners).radii : surface.corners.radii;
    if (radii.some((r) => r > 0)) style.borderRadius = radii.map((r) => `${num(r)}px`).join(" ");
    if (smooth > 0 && radii.some((r) => r > 0)) {
      diagnostics.push({
        ruleId: "SURFACE_CORNER_SMOOTHING",
        severity: "warning",
        nodeId: node.id,
        message: `Corner smoothing ${smooth} on ${node.id.value} cannot be written in CSS; the corners are exported as plain circular arcs.`,
      });
    }
  }

  const behind = (surface.shadows ?? []).filter((shadow) => shadow.visible && shadow.behind === true && shadow.color.a > 0);
  if (behind.length > 0) behindStyle(node, surface, size, behind, style, diagnostics);

  const own = ownBoxes(node, surface, size, diagnostics, assetRefs, rasters);
  const stroke = strokeLayers(node, own.rest, diagnostics);
  if (stroke.outline) {
    style.outline = stroke.outline.value;
    style.outlineOffset = stroke.outline.offset;
  }

  const shadows = (surface.shadows ?? []).filter((shadow) => shadow.visible);
  const { shadowsVariable } = surface as { shadowsVariable?: string };
  if (shadows.length > 0 || stroke.shadows.length > 0 || own.shadows.length > 0) {
    // Later shadows paint on top in the editor; CSS lists the top shadow first. Strokes sit above shadows.
    style.boxShadow = [
      ...own.shadows,
      ...stroke.shadows,
      // A shadow token gives all of them, so its variable stands for the whole list.
      ...(shadowsVariable && shadows.length > 0 ? [`var(${shadowsVariable})`] : [...shadows].reverse().map(shadowCss)),
    ].join(", ");
  }

  blurStyle(node, surface, style, diagnostics);
  blendStyle(node, surface, style, diagnostics);

  if (own.rules.length > 0) style.isolation = "isolate";
  notExported(node, surface, diagnostics);
  return { style, diagnostics, assetRefs, rules: [...stillRules, ...own.rules] };
}

/** The blurs of a surface that change something, `blur` first. */
function drawnBlurs(surface: NonNullable<Node["surface"]>): BlurEffect[] {
  return [surface.blur, ...(surface.more_blur ?? [])].filter(
    (blur): blur is BlurEffect => !!blur && (blur.radius > 0 || (blur.progressive?.start ?? 0) > 0),
  );
}

/**
 * What CSS `blur()` takes for a blur of this radius. The editor blurs with a box of half-width floor(radius), and CSS
 * blurs with a Gaussian: the one of the same spread has the deviation sqrt(r * (r + 1) / 3).
 */
const blurDeviation = (radius: number): number => {
  const half = Math.floor(radius);
  return Math.sqrt((half * (half + 1)) / 3);
};

/** The blurs as CSS filters: one list for the layer itself, one for what is behind it. */
function blurStyle(node: Node, surface: NonNullable<Node["surface"]>, style: Record<string, string>, diagnostics: ExportDiagnostic[]): void {
  const own: string[] = [];
  const behind: string[] = [];
  for (const blur of drawnBlurs(surface)) {
    const layer = blur.kind === "layer";
    const what = `${layer ? "Layer" : "Background"} blur ${blur.radius} on ${node.id.value}`;
    // CSS has no radius that changes, so the middle of the two stands for both.
    const radius = blur.progressive ? (blur.progressive.start + blur.radius) / 2 : blur.radius;
    const value = `blur(${num(blurDeviation(radius))}px)`;
    (layer ? own : behind).push(value);
    diagnostics.push({
      ruleId: "SURFACE_BLUR_KERNEL",
      severity: "info",
      nodeId: node.id,
      message: `${what} is exported as a Gaussian blur (CSS ${value}); the editor preview uses a box blur, so softness differs slightly.`,
    });
    if (blur.progressive) {
      diagnostics.push({
        ruleId: "SURFACE_BLUR_PROGRESSIVE",
        severity: "warning",
        nodeId: node.id,
        message: `${what} changes from ${blur.progressive.start} to ${blur.radius} across the layer; CSS has one radius for all of it, so it is exported as ${num(radius)} everywhere.`,
        suggestion: "Export the object as an image to keep the progression.",
      });
    }
  }
  if (own.length > 0) style.filter = [style.filter, ...own].filter(Boolean).join(" ");
  // Safari before 18 reads only the prefixed name; the plain one comes last and wins where both are read.
  if (behind.length > 0) Object.assign(style, { WebkitBackdropFilter: behind.join(" "), backdropFilter: behind.join(" ") });
}

function blendStyle(node: Node, surface: NonNullable<Node["surface"]>, style: Record<string, string>, diagnostics: ExportDiagnostic[]): void {
  if (!surface.blend) return;
  const { mode, isolated } = surface.blend;
  if (mode === "normal") {
    if (isolated) style.isolation = "isolate";
    return;
  }
  if (!isKnownBlend(mode)) {
    diagnostics.push({
      ruleId: "SURFACE_BLEND_UNKNOWN",
      severity: "warning",
      nodeId: node.id,
      message: `${blendDiagnostic(mode) ?? "Unknown blend mode"} (${node.id.value}); it is not exported.`,
    });
    return;
  }
  style.mixBlendMode = mode;
  if (isolated) style.isolation = "isolate";
  if (!isolated && node.children.length > 0) {
    diagnostics.push({
      ruleId: "SURFACE_BLEND_GROUP",
      severity: "warning",
      nodeId: node.id,
      message: `Group ${node.id.value} blends each child separately with the backdrop (not isolated). CSS blends the whole group at once, so overlapping children can look different.`,
      suggestion: "Mark the group as isolated, or blend the children themselves.",
    });
  }
}

/**
 * A shadow behind the box (`paint.effects.2`): the box shadow outside it stays, and what lies inside
 * is a background under the color and the fills of the layer, which the box and its corners cut.
 */
function behindStyle(
  node: Node,
  surface: NonNullable<Node["surface"]>,
  size: { w: number; h: number } | null,
  shadows: ShadowEffect[],
  style: Record<string, string>,
  diagnostics: ExportDiagnostic[],
): void {
  const { w, h } = size ?? { w: node.geometry.width, h: node.geometry.height };
  if (!size) {
    diagnostics.push({
      ruleId: "SURFACE_SHADOW_BEHIND_SIZE",
      severity: "warning",
      nodeId: node.id,
      message: `The shadow behind ${node.id.value} is drawn for a box of ${num(w)} by ${num(h)} px and stretches with the layer, which has no fixed size.`,
      suggestion: "Give the layer a fixed size.",
    });
  }
  const layers: Array<[string, string]> = [];
  if (node.paint.kind === "solid" && node.paint.a > 0) {
    const color = rgba(node.paint);
    layers.push([`linear-gradient(${color}, ${color})`, "100% 100%"]);
  }
  layers.push([`url("data:image/svg+xml,${encodeURIComponent(shadowSvg(node, surface, w, h, shadows))}")`, "100% 100%"]);
  const append = (key: string, values: string[], empty: string | null) => {
    const list = [style[key] ?? empty, ...values].filter(Boolean);
    style[key] = list.join(", ");
  };
  append("backgroundImage", layers.map(([image]) => image), null);
  append("backgroundSize", layers.map(([, size]) => size), null);
  append("backgroundPosition", layers.map(() => "center"), null);
  append("backgroundRepeat", layers.map(() => "no-repeat"), null);
  if (style.backgroundBlendMode) append("backgroundBlendMode", layers.map(() => "normal"), null);
  // The color of the layer is one of the images now, so that it lies over the shadow.
  style.backgroundColor = "transparent";
}

/** The shadows as the box of `w` by `h` casts them, later ones on top. */
function shadowSvg(node: Node, surface: NonNullable<Node["surface"]>, w: number, h: number, shadows: ShadowEffect[]): string {
  const corners = surface.corners && node.kind !== "ellipse" ? resolveCornerRadii(w, h, surface.corners).radii : [0, 0, 0, 0];
  const shapes = shadows.map((shadow, index) => {
    const { spread } = shadow;
    const x = shadow.offset_x - spread;
    const y = shadow.offset_y - spread;
    const width = Math.max(0, w + 2 * spread);
    const height = Math.max(0, h + 2 * spread);
    const paint = `fill='rgb(${shadow.color.r},${shadow.color.g},${shadow.color.b})'${shadow.color.a < 255 ? ` fill-opacity='${num(shadow.color.a / 255)}'` : ""}`;
    const blurred = shadow.blur > 0 ? ` filter='url(#b${index})'` : "";
    // Room for the blur around the shape and the box.
    const room = num(shadow.blur * 2 + Math.abs(shadow.offset_x) + Math.abs(shadow.offset_y) + Math.abs(spread));
    const filter =
      shadow.blur > 0
        ? `<filter id='b${index}' filterUnits='userSpaceOnUse' x='-${room}' y='-${room}' width='${num(w + 2 * Number(room))}' height='${num(h + 2 * Number(room))}' color-interpolation-filters='sRGB'><feGaussianBlur stdDeviation='${num(shadow.blur / 2)}'/></filter>`
        : "";
    if (node.kind === "ellipse") {
      return `${filter}<ellipse cx='${num(x + width / 2)}' cy='${num(y + height / 2)}' rx='${num(width / 2)}' ry='${num(height / 2)}' ${paint}${blurred}/>`;
    }
    const [tl, tr, br, bl] = corners.map((r) => (spread >= 0 ? grownRadius(r, spread) : Math.max(0, r + spread))) as [number, number, number, number];
    if (tl + tr + br + bl === 0) {
      return `${filter}<rect x='${num(x)}' y='${num(y)}' width='${num(width)}' height='${num(height)}' ${paint}${blurred}/>`;
    }
    const arc = (r: number, toX: number, toY: number) => (r > 0 ? `A${num(r)} ${num(r)} 0 0 1 ${num(toX)} ${num(toY)}` : "");
    const d = [
      `M${num(x + tl)} ${num(y)}H${num(x + width - tr)}`,
      arc(tr, x + width, y + tr),
      `V${num(y + height - br)}`,
      arc(br, x + width - br, y + height),
      `H${num(x + bl)}`,
      arc(bl, x, y + height - bl),
      `V${num(y + tl)}`,
      arc(tl, x + tl, y),
      "Z",
    ].join("");
    return `${filter}<path d='${d}' ${paint}${blurred}/>`;
  });
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${num(w)}' height='${num(h)}' viewBox='0 0 ${num(w)} ${num(h)}' preserveAspectRatio='none'>${shapes.join("")}</svg>`;
}

/** The id of the filter of a layer's letters; every character of the layer's id stays apart. */
export const filterId = (node: Node): string => `lh-fx-${node.id.value.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}`)}`;

/**
 * The shadows of letters (`paint.on-content.2`) as one SVG filter, composed as the editor composes
 * them: drop shadows under the letters, inner shadows on them. The letters are clipped to their box
 * before the filter, and the shadows are not.
 */
function letterFilter(node: Node, shadows: ShadowEffect[], stroke: number): string {
  const reach = stroke + Math.max(...shadows.map((s) => Math.max(Math.abs(s.offset_x), Math.abs(s.offset_y)) + s.blur * 1.5));
  const side = Math.max(1, Math.min(node.geometry.width, node.geometry.height));
  const room = Math.max(50, Math.ceil((reach / side) * 100) + 10);
  const flood = (s: ShadowEffect, result: string) =>
    `<feFlood flood-color="rgb(${s.color.r},${s.color.g},${s.color.b})" flood-opacity="${num(s.color.a / 255)}" result="${result}"/>`;
  const moved = (s: ShadowEffect, result: string) =>
    `<feOffset in="SourceAlpha" dx="${num(s.offset_x)}" dy="${num(s.offset_y)}" result="${result}o"/><feGaussianBlur in="${result}o" stdDeviation="${num(s.blur / 2)}" result="${result}b"/>`;
  const steps: string[] = [];
  const under: string[] = [];
  let letters = "SourceGraphic";
  shadows.forEach((s, i) => {
    const name = `s${i}`;
    if (s.kind === "inner") {
      // The color where the moved letters are not, laid on the ink that is there.
      steps.push(moved(s, name), flood(s, `${name}f`), `<feComposite in="${name}f" in2="${name}b" operator="out" result="${name}c"/>`);
      steps.push(`<feComposite in="${name}c" in2="${letters}" operator="atop" result="${name}"/>`);
      letters = name;
    } else {
      steps.push(moved(s, name), flood(s, `${name}f`), `<feComposite in="${name}f" in2="${name}b" operator="in" result="${name}"/>`);
      under.push(name);
    }
  });
  steps.push(`<feMerge>${[...under, letters].map((name) => `<feMergeNode in="${name}"/>`).join("")}</feMerge>`);
  return `<filter id="${filterId(node)}" x="-${room}%" y="-${room}%" width="${100 + 2 * room}%" height="${100 + 2 * room}%" color-interpolation-filters="sRGB">${steps.join("")}</filter>`;
}

/** The strokes that need a box of their own, and the surface without them. */
function ownBoxes(
  node: Node,
  surface: NonNullable<Node["surface"]>,
  size: { w: number; h: number } | null,
  diagnostics: ExportDiagnostic[],
  assetRefs: string[],
  rasters: Record<string, RasterFillRef> | undefined,
) {
  const all = surface.strokes ?? [];
  const drawn = (stroke: StrokeLayer) => stroke.visible && stroke.thickness > 0;
  const boxed = all.filter((stroke) => drawn(stroke) && needsOwnBox(stroke) && (stroke.color.a > 0 || stroke.paint !== undefined));
  if (boxed.length === 0 || isNetworkNode(node) || surface.path_open || (surface.curves?.length ?? 0) > 0) {
    return { rest: surface, rules: [], shadows: [] };
  }
  const rest = { ...surface, strokes: all.filter((stroke) => !needsOwnBox(stroke)) };
  const lowest = all.findIndex((stroke) => boxed.includes(stroke));
  if (all.some((stroke, index) => index > lowest && drawn(stroke) && !needsOwnBox(stroke))) {
    diagnostics.push({ ruleId: "SURFACE_STROKE_ORDER", severity: "info", nodeId: node.id, message: `On ${node.id.value} a plain stroke lies over a stroke of chosen sides or with its own paint; in CSS it lies under it.` });
  }
  return {
    rest,
    ...ownStrokeBoxes({
      node,
      size,
      strokes: boxed,
      color: (stroke) => rgba(stroke.color),
      dashKind,
      background: (fill, box) => {
        const style: Record<string, string> = {};
        Object.assign(style, fillLayers({ ...box, asset_ref: null }, [fill], diagnostics, assetRefs, rasters).style);
        return style;
      },
      diagnostics,
    }),
  };
}

function notExported(node: Node, surface: NonNullable<Node["surface"]>, diagnostics: ExportDiagnostic[]): void {
  for (const [key, ruleId, label] of NOT_EXPORTED) {
    const value = surface[key];
    const present = Array.isArray(value)
      ? value.some((item) => (item as { visible?: boolean }).visible !== false)
      : value !== null && value !== undefined;
    if (!present) continue;
    diagnostics.push({
      ruleId,
      severity: "warning",
      nodeId: node.id,
      message: `${label} on ${node.id.value} cannot be written as CSS and are not part of this export.`,
      suggestion: "Export the object as an image, or rebuild the effect by hand in the target project.",
    });
  }
}

/** The editor draws only the glyphs of a text layer, in its paint colour; no other surface style shows. */
function textSurface(node: Node, surface: NonNullable<Node["surface"]>, reach?: Reach, animated?: ReadonlySet<string>): SurfaceCss {
  const diagnostics: ExportDiagnostic[] = [];
  const report = (ruleId: string, message: string, suggestion: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message, suggestion });
  const id = node.id.value;
  if (surface.on_content === true) return letterSurface(node, surface, reach, animated);
  if (surface.strokes?.some((stroke) => stroke.visible && stroke.thickness > 0)) {
    report(
      "SURFACE_STROKE_TEXT",
      `Stroke on text ${id} outlines the glyphs; CSS cannot do that here, so it is not part of this export.`,
      "Use a text outline in the target project, or export the text as an image.",
    );
  }
  if (surface.shadows?.some((shadow) => shadow.visible)) {
    report("SURFACE_SHADOW_TEXT", `Shadow on text ${id} is not drawn in the editor, so it is not part of this export.`, "Add a text-shadow in the target project.");
  }
  const lost = [
    surface.fills?.some((fill) => fill.visible && fill.opacity > 0) ? "fill layers" : null,
    [surface.blur, ...(surface.more_blur ?? [])].some((blur) => blur && blurDraws(blur)) ? "blur" : null,
    surface.blend && surface.blend.mode !== "normal" ? "blend mode" : null,
  ].filter((item) => item !== null);
  if (lost.length > 0) {
    report("SURFACE_TEXT_NOT_EXPORTED", `Not drawn on text ${id}, in the export as in the editor: ${lost.join(", ")}.`, "Text is drawn in its solid fill color.");
  }
  notExported(node, surface, diagnostics);
  return { style: {}, diagnostics, assetRefs: [] };
}

/** The first color of a paint, for a place CSS can only give one color. */
function firstColor(stroke: StrokeLayer): Rgba {
  return stroke.paint?.kind === "gradient" ? (sortedStops(stroke.paint.gradient)[0]?.color ?? stroke.color) : stroke.color;
}

/**
 * Fills and strokes drawn on the letters (`paint.on-content.1`). The fills are a background cut to the
 * letters, over the color of the text; the text stays text for a screen reader, a selection and a copy.
 */
function letterSurface(node: Node, surface: NonNullable<Node["surface"]>, reach?: Reach, animated?: ReadonlySet<string>): SurfaceCss {
  const diagnostics: ExportDiagnostic[] = [];
  const assetRefs: string[] = [];
  const style: Record<string, string> = {};
  const rules: ExtraRule[] = [];
  let paintBox: Record<string, string> | undefined;
  const id = node.id.value;
  const warn = (ruleId: string, message: string, suggestion?: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message, ...(suggestion ? { suggestion } : {}) });

  const fills = (surface.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0);
  if (fills.length > 0) {
    const base: FillLayer[] =
      node.paint.kind === "solid" && node.paint.a > 0
        ? [{ id: "text-color", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: { r: node.paint.r, g: node.paint.g, b: node.paint.b, a: node.paint.a } } }]
        : [];
    // Clipped to letters, WebKit mixes a background with the background color only, not with the one under it.
    // Single colors are mixed here; a mix with a gradient or a picture is left to the browser.
    const stack = [...base, ...fills];
    const mixes = stack.some((fill, index) => index > 0 && fill.blend !== "normal");
    const oneColour = mixes ? mixedColour(stack) : null;
    if (mixes && !oneColour) {
      warn(
        "SURFACE_TEXT_FILL_BLEND",
        `Text ${id} mixes its fills; Safari and other WebKit browsers show the top one instead.`,
        "Use one color where the mix has to be the same everywhere.",
      );
    }
    const filled = fillLayers(node, oneColour ? [oneColour] : stack, diagnostics, assetRefs, undefined, reach, animated);
    if (filled.stillRule) rules.push(filled.stillRule);
    const painted = {
      ...filled.style,
      WebkitBackgroundClip: "text",
      backgroundClip: "text",
    };
    style.WebkitTextFillColor = "transparent";
    if (reach) {
      paintBox = {
        boxSizing: "border-box",
        margin: `${num(-reach.y)}px ${num(-reach.x)}px`,
        padding: `${num(reach.y)}px ${num(reach.x)}px`,
        height: reach.y > 0 ? `calc(100% + ${num(2 * reach.y)}px)` : "100%",
        ...painted,
      };
    } else {
      Object.assign(style, painted);
    }
    rules.push(
      { suffixes: ["::selection", " ::selection"], style: { WebkitTextFillColor: "HighlightText", color: "HighlightText", backgroundColor: "Highlight" } },
      // With colors forced, the letters take the color of the system.
      // The background stands on the layer, or on the box around its letters.
      { suffixes: [reach ? ' > [class$="__p"]' : ""], media: "(forced-colors: active)", style: { WebkitTextFillColor: "CanvasText !important", backgroundImage: "none !important" } },
    );
  }

  const strokes = (surface.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0 && (stroke.color.a > 0 || stroke.paint !== undefined));
  const stroke = strokes.at(-1);
  if (strokes.length > 1) warn("SURFACE_STROKE_TEXT_ONE", `Text ${id} has ${strokes.length} outlines; CSS draws one, so only the top one is part of this export.`);
  if (stroke) {
    const color = rgba(firstColor(stroke));
    if (stroke.paint) warn("SURFACE_STROKE_TEXT_PAINT", `The outline of text ${id} is painted with a ${stroke.paint.kind}; CSS outlines letters in one color, so it is exported in ${color}.`);
    const line = (times: number) => (style.WebkitTextStroke = `${widthCss(stroke, times)} ${color}`);
    if (stroke.align === "center") {
      line(1);
    } else if (stroke.align === "inner") {
      warn("SURFACE_STROKE_TEXT_INSIDE", `The outline of text ${id} lies inside the letters; CSS cannot draw that, so it is not part of this export.`, "Set the outline to the center or the outside.");
    } else if (fills.length === 0) {
      // Twice the width under the fill shows one width outside the letters.
      line(2);
      style.paintOrder = "stroke fill";
    } else {
      warn("SURFACE_STROKE_TEXT_OUTSIDE", `The outline of text ${id} lies outside letters that have their own fill; CSS cannot keep it outside, so it is exported on the edge of the letters.`);
      line(1);
    }
  }
  const shadows = (surface.shadows ?? []).filter((shadow) => shadow.visible && shadow.color.a > 0);
  let filter: string | undefined;
  if (shadows.length > 0) {
    filter = letterFilter(node, shadows, stroke && stroke.align !== "inner" ? stroke.thickness : 0);
    style.filter = `url("#${filterId(node)}")`;
    // The editor casts the shadow from the shape of the letters, however see-through they are.
    const faint =
      (node.paint.kind === "solid" && node.paint.a < 255 && fills.length === 0) ||
      (stroke !== undefined && !stroke.paint && stroke.color.a < 255) ||
      fills.some((fill) => fill.opacity < 1 || (fill.paint.kind === "solid" && fill.paint.color.a < 255));
    if (faint) {
      diagnostics.push({
        ruleId: "SURFACE_SHADOW_TEXT_ALPHA",
        severity: "info",
        nodeId: node.id,
        message: `The letters of text ${id} are see-through; in CSS their shadows are as see-through as they are, weaker than in the editor.`,
      });
    }
  }
  blurStyle(node, surface, style, diagnostics);
  blendStyle(node, surface, style, diagnostics);
  notExported(node, surface, diagnostics);
  return { style, diagnostics, assetRefs, rules, ...(filter ? { filter } : {}), ...(paintBox ? { paintBox } : {}) };
}
