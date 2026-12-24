// Out-of-flow placement (`layout.out-of-flow.1`): a child pinned to its parent's border box.
//
// Storage is the optional `Node.placement`. It is omitted when unused, so a document that does
// not use it keeps its previous bytes; `format_version` stays 1 and a document that uses it
// declares the `layout.out-of-flow.1` feature (see migrations.ts), which a build without it
// refuses before parsing. The Rust layout engine takes a visible node with a placement out of
// the parent's flow; the helpers here are the validation, command builder and the pure anchor
// maths shared with exports and diagnostics.
import { MAX_COORDINATE, type Node, type SizeMode } from "./index";

export const OUT_OF_FLOW_FEATURE = "layout.out-of-flow.1";

/** Position on one axis relative to the PARENT's border box. Offsets are px and may be negative. */
export type AxisAnchor =
  | { kind: "start"; offset: number }
  | { kind: "end"; offset: number }
  | { kind: "center"; offset: number }
  | { kind: "stretch"; start: number; end: number };

export type AxisAnchorKind = AxisAnchor["kind"];

export const AXIS_ANCHOR_KINDS: readonly AxisAnchorKind[] = ["start", "end", "center", "stretch"];

/** Present only on a node that is taken out of its parent's auto-layout flow. */
export interface Placement {
  x: AxisAnchor;
  y: AxisAnchor;
}

type Loose = Record<string, unknown>;

function isRecord(value: unknown): value is Loose {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function scalarError(path: string, value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return `${path} must be a finite number.`;
  }
  if (Math.abs(value) > MAX_COORDINATE) {
    return `${path} exceeds the coordinate limit (${MAX_COORDINATE}).`;
  }
  return null;
}

function anchorError(path: string, raw: unknown): string | null {
  if (!isRecord(raw)) return `${path} must be an object.`;
  const kind = raw.kind;
  if (kind === "start" || kind === "end" || kind === "center") {
    for (const key of Object.keys(raw)) {
      if (key !== "kind" && key !== "offset") return `${path}.${key} is not a ${kind} anchor field.`;
    }
    return scalarError(`${path}.offset`, raw.offset);
  }
  if (kind === "stretch") {
    for (const key of Object.keys(raw)) {
      if (key !== "kind" && key !== "start" && key !== "end") {
        return `${path}.${key} is not a stretch anchor field.`;
      }
    }
    return scalarError(`${path}.start`, raw.start) ?? scalarError(`${path}.end`, raw.end);
  }
  return `${path}.kind must be one of ${AXIS_ANCHOR_KINDS.join(", ")}.`;
}

/**
 * Validate a node's `placement` against its own fields. Null when valid or absent.
 *
 * Rules: needs a parent (`PLACEMENT_WITHOUT_PARENT`); offsets finite and within the coordinate
 * limit; on a stretch axis `size_mode` must be `fill`, on every other axis it must not be `fill`
 * (one representation per behaviour). Works on raw JSON and on a typed node.
 */
export function placementError(
  node: { placement?: unknown; parent_id?: unknown; size_mode?: unknown },
  context: string,
): string | null {
  const raw = node.placement;
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) return `${context}.placement must be an object.`;
  for (const key of Object.keys(raw)) {
    if (key !== "x" && key !== "y") return `${context}.placement.${key} is not a placement field.`;
  }
  if (node.parent_id === undefined || node.parent_id === null) {
    return `PLACEMENT_WITHOUT_PARENT: ${context}.placement needs a parent; a root cannot be placed.`;
  }
  const modes = Array.isArray(node.size_mode) ? (node.size_mode as unknown[]) : [];
  for (const [axis, index] of [
    ["x", 0],
    ["y", 1],
  ] as const) {
    const anchor = raw[axis];
    const err = anchorError(`${context}.placement.${axis}`, anchor);
    if (err) return err;
    const stretch = (anchor as AxisAnchor).kind === "stretch";
    const fill = modes[index] === "fill";
    if (stretch && !fill) {
      return `${context}.placement.${axis} is stretch, so size_mode.${axis} must be fill.`;
    }
    if (!stretch && fill) {
      return `${context}.size_mode.${axis} is fill, which needs a stretch anchor on placement.${axis}.`;
    }
  }
  return null;
}

/** Visible node with a placement: out of its parent's flow, pinned to the parent box. */
export function isAnchored(node: Pick<Node, "visible" | "placement">): boolean {
  return node.visible && node.placement != null;
}

export function normalizedPlacement(placement: Placement | null | undefined): Placement | undefined {
  if (!placement) return undefined;
  const axis = (a: AxisAnchor): AxisAnchor =>
    a.kind === "stretch"
      ? { kind: "stretch", start: a.start, end: a.end }
      : { kind: a.kind, offset: a.offset };
  return { x: axis(placement.x), y: axis(placement.y) };
}

/** True when any node in the list carries a placement (drives the required feature). */
export function usesPlacement(nodes: readonly { placement?: unknown }[]): boolean {
  return nodes.some((node) => node.placement !== undefined && node.placement !== null);
}

/**
 * Resolve one axis against the parent's extent. Mirrors the Rust engine:
 * `size` is the child's own extent (ignored for stretch); a stretch clamped by `min`/`max`
 * stays start-anchored.
 */
export function resolveAxisAnchor(
  anchor: AxisAnchor,
  parent: number,
  size: number,
  min = 0,
  max = Number.POSITIVE_INFINITY,
): { offset: number; size: number } {
  switch (anchor.kind) {
    case "start":
      return { offset: anchor.offset, size };
    case "end":
      return { offset: parent - anchor.offset - size, size };
    case "center":
      return { offset: (parent - size) / 2 + anchor.offset, size };
    case "stretch": {
      const wanted = Math.max(0, parent - anchor.start - anchor.end);
      return { offset: anchor.start, size: Math.min(Math.max(wanted, min), Math.max(max, min)) };
    }
  }
}

/** Size modes that keep the node valid for the given placement (see `placementError`). */
export function sizeModesForPlacement(
  placement: Placement | null,
  current: readonly [SizeMode, SizeMode],
): [SizeMode, SizeMode] {
  const fix = (anchor: AxisAnchor | undefined, mode: SizeMode): SizeMode => {
    if (!anchor) return mode;
    if (anchor.kind === "stretch") return "fill";
    return mode === "fill" ? "fixed" : mode;
  };
  return [fix(placement?.x, current[0]), fix(placement?.y, current[1])];
}
