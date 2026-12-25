// A stroke of chosen sides, with dashes on the corners or with a paint of its own (`paint.strokes.2`)
// cannot be a box shadow. It is a border on a box of its own, `::before` or `::after` of the layer,
// which lies on the layer's background and under what is in it.
import { clipsContent, grownRadius, resolveCornerRadii, STROKE_SIDES, type FillLayer, type Node, type StrokeLayer, type StrokeSide } from "@layouthero/core";
import type { ExportDiagnostic } from "./types";

export interface ExtraRule {
  /** What follows the class of the layer in each selector: `::after`, ` ::selection`. */
  suffixes: string[];
  style: Record<string, string>;
  /** A media condition around the rule. */
  media?: string;
}

export const needsOwnBox = (stroke: StrokeLayer): boolean => stroke.sides !== undefined || stroke.dash_fit !== undefined || stroke.paint !== undefined;

const num = (value: number): string => String(Number(value.toFixed(3)));
const px = (value: number): string => `${num(value === 0 ? 0 : value)}px`;

export interface OwnBoxes {
  rules: ExtraRule[];
  /** Outside parts a clipping frame would cut off the box, as shadows of the layer itself. */
  shadows: string[];
}

export interface OwnBoxInput {
  node: Node;
  size: { w: number; h: number } | null;
  /** The strokes that need a box of their own, bottom first. */
  strokes: StrokeLayer[];
  color: (stroke: StrokeLayer) => string;
  dashKind: (stroke: StrokeLayer) => "solid" | "dashed" | "other";
  /** The background declarations of a painted stroke over a box of `w` x `h`. */
  background: (fill: FillLayer, box: Node) => Record<string, string>;
  diagnostics: ExportDiagnostic[];
}

export function ownStrokeBoxes(input: OwnBoxInput): OwnBoxes {
  const { node, size, diagnostics } = input;
  const out: OwnBoxes = { rules: [], shadows: [] };
  const id = node.id.value;
  const warn = (ruleId: string, message: string, suggestion?: string) =>
    diagnostics.push({ ruleId, severity: "warning", nodeId: node.id, message, ...(suggestion ? { suggestion } : {}) });
  let strokes = input.strokes;
  if (strokes.length > 2) {
    warn("SURFACE_STROKE_LIMIT", `Layer ${id} has ${strokes.length} strokes of chosen sides or with their own paint; CSS has room for two, so the lower ones are not part of this export.`);
    strokes = strokes.slice(-2);
  }
  const suffixes = strokes.length === 1 ? ["::after"] : ["::before", "::after"];
  const ellipse = node.kind === "ellipse";
  const corners = node.surface?.corners;
  const radii = !corners || ellipse ? [0, 0, 0, 0] : size ? resolveCornerRadii(size.w, size.h, corners).radii : corners.radii;
  const clips = clipsContent(node) && node.children.length > 0;

  strokes.forEach((stroke, index) => {
    const chosen = new Set<StrokeSide>(stroke.sides ?? STROKE_SIDES);
    let inward = stroke.align === "inner" ? stroke.thickness : stroke.align === "center" ? stroke.thickness / 2 : 0;
    let outward = stroke.thickness - inward;
    let line = input.dashKind(stroke);
    if (line !== "solid" && stroke.paint) {
      warn("SURFACE_STROKE_DASH", `Stroke ${stroke.id} on ${id} is dashed and painted with a ${stroke.paint.kind}; CSS cannot draw both, so it is exported as a solid line.`, "Use one color, or a solid line.");
      line = "solid";
    } else if (line === "other") {
      warn("SURFACE_STROKE_DASH", `Stroke ${stroke.id} on ${id} has the dash pattern [${stroke.dash.join(", ")}], which CSS cannot draw exactly; it is exported as a solid line.`, "Use a solid stroke, or accept the browser's default dashes.");
      line = "solid";
    }
    if (clips && outward > 0) {
      const square = !ellipse && radii.every((r) => !(r > 0));
      // Strips of two neighbouring sides overlap at the corner, so a see-through color cannot be two
      // shadows there; four sides are one ring.
      const meet = STROKE_SIDES.some((side, i) => chosen.has(side) && chosen.has(STROKE_SIDES[(i + 1) % 4]!));
      if (!stroke.paint && square && line === "solid" && (stroke.color.a === 255 || !meet || chosen.size === 4)) {
        out.shadows.unshift(...outsideShadows(chosen, outward, input.color(stroke)));
        outward = 0;
      } else {
        warn("SURFACE_STROKE_CLIPPED_OUTSIDE", `Stroke ${stroke.id} on ${id} lies outside a frame that clips its content, where CSS would cut it; it is exported inside the edge.`, "Turn off clip content, or set the stroke to the inside.");
        inward = stroke.thickness;
        outward = 0;
      }
    }
    const width = inward + outward;
    if (width <= 0) return;
    const on = (side: StrokeSide, value: number) => (chosen.has(side) ? value : 0);
    const by = STROKE_SIDES.map((side) => on(side, outward)) as [number, number, number, number];
    const style: Record<string, string> = {
      content: '""',
      position: "absolute",
      top: px(-by[0]),
      right: px(-by[1]),
      bottom: px(-by[2]),
      left: px(-by[3]),
      boxSizing: "border-box",
      pointerEvents: "none",
      zIndex: "-1",
      borderStyle: line === "dashed" ? "dashed" : "solid",
      borderWidth: STROKE_SIDES.map((side) => px(on(side, width))).join(" "),
      borderColor: stroke.paint ? "transparent" : input.color(stroke),
    };
    const radius = ellipse ? "50%" : borderRadius(radii, by, stroke.sides !== undefined || stroke.dash_fit !== undefined);
    if (radius) style.borderRadius = radius;
    if (line === "dashed") {
      diagnostics.push({ ruleId: "SURFACE_STROKE_DASH_FIT", severity: "info", nodeId: node.id, message: `Dashed stroke ${stroke.id} on ${id} uses the browser's dashes; where they stand on each side can differ from the editor.` });
      if (stroke.cap !== "butt") warn("SURFACE_STROKE_CAP", `Stroke ${stroke.id} on ${id} has ${stroke.cap} caps; CSS dashes always have flat ends.`);
    }
    if (stroke.paint) {
      // The paint spans the box grown by the part of the stroke outside it, as in the editor.
      const box = { ...node, geometry: { ...node.geometry, width: node.geometry.width + 2 * outward, height: node.geometry.height + 2 * outward } };
      Object.assign(style, input.background({ id: stroke.id, visible: true, opacity: 1, blend: "normal", paint: stroke.paint }, box), {
        backgroundOrigin: "border-box",
        backgroundClip: "border-box",
        // The background shows only where the border is: all of it but what lies inside the border.
        WebkitMask: "linear-gradient(#000 0 0) padding-box, linear-gradient(#000 0 0)",
        WebkitMaskComposite: "xor",
        maskComposite: "exclude",
      });
    }
    out.rules.push({ suffixes: [suffixes[index]!], style });
  });
  return out;
}

/** Outer radii as the engine draws them: each corner grows with the two sides that meet in it. */
function borderRadius(radii: readonly number[], by: readonly [number, number, number, number], sided: boolean): string | null {
  if (!radii.some((r) => r > 0)) return null;
  const [top, right, bottom, left] = by;
  const grow = (r: number, outward: number) => (r <= 0 ? 0 : sided ? r + outward : grownRadius(r, outward));
  const across = [left, right, right, left].map((outward, i) => px(grow(radii[i]!, outward))).join(" ");
  const down = [top, top, bottom, bottom].map((outward, i) => px(grow(radii[i]!, outward))).join(" ");
  return across === down ? across : `${across} / ${down}`;
}

/** The outside of chosen sides of a square box as hard shadows: a strip per side and the corners between two. */
function outsideShadows(chosen: ReadonlySet<StrokeSide>, width: number, color: string): string[] {
  if (chosen.size === 4) return [`0 0 0 ${px(width)} ${color}`];
  const away: Record<StrokeSide, [number, number]> = { top: [0, -width], right: [width, 0], bottom: [0, width], left: [-width, 0] };
  const sides = STROKE_SIDES.filter((side) => chosen.has(side));
  const shifts = sides.map((side) => away[side]);
  STROKE_SIDES.forEach((side, i) => {
    const next = STROKE_SIDES[(i + 1) % 4]!;
    if (chosen.has(side) && chosen.has(next)) shifts.push([away[side][0] + away[next][0], away[side][1] + away[next][1]]);
  });
  return shifts.map(([x, y]) => `${px(x)} ${px(y)} 0 0 ${color}`);
}
