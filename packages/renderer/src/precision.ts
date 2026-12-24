// C6-06 / M6-10 — advanced vector and text precision model.
// Pure, deterministic geometry code with no DOM, Node or WASM dependency so it
// runs identically in Node, browser and test hosts.

export const DEFAULT_PRECISION_TOLERANCE = 1e-6;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type AnchorType = "corner" | "smooth";

/**
 * Path anchor. Handle coordinates are absolute CSS px positions (not offsets),
 * matching SVG cubic control points. `inHandle` controls the segment arriving
 * at the anchor, `outHandle` the segment leaving it.
 */
export interface PathAnchor {
  id: string;
  x: number;
  y: number;
  inHandle: Vec2 | null;
  outHandle: Vec2 | null;
  type: AnchorType;
}

export interface VectorPath {
  id: string;
  anchors: PathAnchor[];
  closed: boolean;
}

export interface PrecisionDiagnostic {
  code: string;
  message: string;
  pathId: string | null;
  anchorId: string | null;
}

export interface PathResult {
  ok: boolean;
  path: VectorPath;
  diagnostics: PrecisionDiagnostic[];
}

function diag(
  code: string,
  message: string,
  pathId: string | null = null,
  anchorId: string | null = null,
): PrecisionDiagnostic {
  return { code, message, pathId, anchorId };
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export function snapToPixel(value: number, step = 1): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  if (!Number.isFinite(step) || step <= 0) {
    throw new Error("pixel step must be a positive finite number");
  }
  return normalizeZero(Math.round(value / step) * step);
}

export function snapToGrid(value: number, size: number, offset = 0): number {
  if (!Number.isFinite(value)) {
    return value;
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("grid size must be a positive finite number");
  }
  return normalizeZero(offset + Math.round((value - offset) / size) * size);
}

// ---------------------------------------------------------------------------
// Tolerance comparison
// ---------------------------------------------------------------------------

export function nearlyEqual(
  a: number,
  b: number,
  tolerance = DEFAULT_PRECISION_TOLERANCE,
): boolean {
  if (a === b) {
    return true;
  }
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return false;
  }
  return Math.abs(a - b) <= tolerance;
}

export function pointsNearlyEqual(
  a: Vec2,
  b: Vec2,
  tolerance = DEFAULT_PRECISION_TOLERANCE,
): boolean {
  return nearlyEqual(a.x, b.x, tolerance) && nearlyEqual(a.y, b.y, tolerance);
}

export function boundsNearlyEqual(
  a: Bounds,
  b: Bounds,
  tolerance = DEFAULT_PRECISION_TOLERANCE,
): boolean {
  return (
    nearlyEqual(a.x, b.x, tolerance) &&
    nearlyEqual(a.y, b.y, tolerance) &&
    nearlyEqual(a.width, b.width, tolerance) &&
    nearlyEqual(a.height, b.height, tolerance)
  );
}

export function pathNearlyEqual(
  a: VectorPath,
  b: VectorPath,
  tolerance = DEFAULT_PRECISION_TOLERANCE,
  compareIds = true,
): boolean {
  if (a.closed !== b.closed || a.anchors.length !== b.anchors.length) {
    return false;
  }
  if (compareIds && a.id !== b.id) {
    return false;
  }
  for (let i = 0; i < a.anchors.length; i += 1) {
    const left = a.anchors[i];
    const right = b.anchors[i];
    if (compareIds && left.id !== right.id) {
      return false;
    }
    if (left.type !== right.type) {
      return false;
    }
    if (!nearlyEqual(left.x, right.x, tolerance) || !nearlyEqual(left.y, right.y, tolerance)) {
      return false;
    }
    if ((left.inHandle === null) !== (right.inHandle === null)) {
      return false;
    }
    if (left.inHandle && right.inHandle && !pointsNearlyEqual(left.inHandle, right.inHandle, tolerance)) {
      return false;
    }
    if ((left.outHandle === null) !== (right.outHandle === null)) {
      return false;
    }
    if (
      left.outHandle &&
      right.outHandle &&
      !pointsNearlyEqual(left.outHandle, right.outHandle, tolerance)
    ) {
      return false;
    }
  }
  return true;
}

/** Maximum absolute coordinate difference over anchors and handles. */
export function maxPathDelta(a: VectorPath, b: VectorPath): number {
  if (a.anchors.length !== b.anchors.length) {
    return Number.POSITIVE_INFINITY;
  }
  let max = 0;
  const bump = (x: number, y: number): void => {
    max = Math.max(max, Math.abs(x), Math.abs(y));
  };
  for (let i = 0; i < a.anchors.length; i += 1) {
    const left = a.anchors[i];
    const right = b.anchors[i];
    bump(left.x - right.x, left.y - right.y);
    const handlePairs: Array<[Vec2 | null, Vec2 | null]> = [
      [left.inHandle, right.inHandle],
      [left.outHandle, right.outHandle],
    ];
    for (const [lh, rh] of handlePairs) {
      if ((lh === null) !== (rh === null)) {
        return Number.POSITIVE_INFINITY;
      }
      if (lh && rh) {
        bump(lh.x - rh.x, lh.y - rh.y);
      }
    }
  }
  return max;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return normalizeZero(rounded === 0 ? 0 : rounded);
}

/**
 * Canonical copy: finite numbers only, -0 normalized, coordinates rounded to
 * 1e-9 so serialization is stable across equivalent float results.
 */
export function canonicalPath(path: VectorPath): VectorPath {
  return {
    id: path.id,
    closed: path.closed,
    anchors: path.anchors.map((anchor) => ({
      id: anchor.id,
      x: roundTo(anchor.x, 9),
      y: roundTo(anchor.y, 9),
      inHandle: anchor.inHandle
        ? { x: roundTo(anchor.inHandle.x, 9), y: roundTo(anchor.inHandle.y, 9) }
        : null,
      outHandle: anchor.outHandle
        ? { x: roundTo(anchor.outHandle.x, 9), y: roundTo(anchor.outHandle.y, 9) }
        : null,
      type: anchor.type,
    })),
  };
}

export function canonicalPathJson(path: VectorPath): string {
  const canonical = canonicalPath(path);
  const anchors = canonical.anchors.map((anchor) => ({
    id: anchor.id,
    x: anchor.x,
    y: anchor.y,
    in: anchor.inHandle ? [anchor.inHandle.x, anchor.inHandle.y] : null,
    out: anchor.outHandle ? [anchor.outHandle.x, anchor.outHandle.y] : null,
    type: anchor.type,
  }));
  return JSON.stringify({ id: canonical.id, closed: canonical.closed, anchors });
}

// ---------------------------------------------------------------------------
// Path model validation and editing
// ---------------------------------------------------------------------------

export function validatePath(path: VectorPath): PrecisionDiagnostic[] {
  const diagnostics: PrecisionDiagnostic[] = [];
  if (typeof path.id !== "string" || path.id.length === 0) {
    diagnostics.push(diag("INVALID_PATH_ID", "path id must be a non-empty string", null, null));
  }
  if (path.anchors.length === 0) {
    diagnostics.push(diag("EMPTY_PATH", "path must have at least one anchor", path.id, null));
  }
  const seen = new Set<string>();
  for (const anchor of path.anchors) {
    if (typeof anchor.id !== "string" || anchor.id.length === 0) {
      diagnostics.push(diag("INVALID_ANCHOR_ID", "anchor id must be a non-empty string", path.id, null));
    } else if (seen.has(anchor.id)) {
      diagnostics.push(diag("DUPLICATE_ANCHOR_ID", `duplicate anchor id "${anchor.id}"`, path.id, anchor.id));
    } else {
      seen.add(anchor.id);
    }
    if (!isFiniteNumber(anchor.x) || !isFiniteNumber(anchor.y)) {
      diagnostics.push(
        diag("NON_FINITE_COORDINATE", `anchor "${anchor.id}" has non-finite coordinates`, path.id, anchor.id),
      );
    }
    for (const handleName of ["inHandle", "outHandle"] as const) {
      const handle = anchor[handleName];
      if (handle && (!isFiniteNumber(handle.x) || !isFiniteNumber(handle.y))) {
        diagnostics.push(
          diag(
            "NON_FINITE_COORDINATE",
            `anchor "${anchor.id}" ${handleName} has non-finite coordinates`,
            path.id,
            anchor.id,
          ),
        );
      }
    }
    if (anchor.type !== "corner" && anchor.type !== "smooth") {
      diagnostics.push(
        diag("INVALID_ANCHOR_TYPE", `anchor "${anchor.id}" has invalid type`, path.id, anchor.id),
      );
    }
  }
  return diagnostics;
}

export function createPath(
  id: string,
  anchors: PathAnchor[],
  closed: boolean,
): PathResult {
  const path: VectorPath = {
    id,
    closed,
    anchors: anchors.map((anchor) => ({
      id: anchor.id,
      x: anchor.x,
      y: anchor.y,
      inHandle: anchor.inHandle ? { ...anchor.inHandle } : null,
      outHandle: anchor.outHandle ? { ...anchor.outHandle } : null,
      type: anchor.type,
    })),
  };
  const diagnostics = validatePath(path);
  return { ok: diagnostics.length === 0, path, diagnostics };
}

function clonePath(path: VectorPath): VectorPath {
  return {
    id: path.id,
    closed: path.closed,
    anchors: path.anchors.map((anchor) => ({
      id: anchor.id,
      x: anchor.x,
      y: anchor.y,
      inHandle: anchor.inHandle ? { ...anchor.inHandle } : null,
      outHandle: anchor.outHandle ? { ...anchor.outHandle } : null,
      type: anchor.type,
    })),
  };
}

function rejectUnchanged(path: VectorPath, diagnostic: PrecisionDiagnostic): PathResult {
  return { ok: false, path: clonePath(path), diagnostics: [diagnostic] };
}

function findAnchorIndex(path: VectorPath, anchorId: string): number {
  return path.anchors.findIndex((anchor) => anchor.id === anchorId);
}

export function addAnchor(
  path: VectorPath,
  anchor: PathAnchor,
  index = path.anchors.length,
): PathResult {
  const next = clonePath(path);
  if (!Number.isInteger(index) || index < 0 || index > next.anchors.length) {
    return rejectUnchanged(
      next,
      diag("ANCHOR_INDEX_OUT_OF_RANGE", `index ${String(index)} is outside 0..${next.anchors.length}`, path.id, anchor.id),
    );
  }
  next.anchors.splice(index, 0, {
    id: anchor.id,
    x: anchor.x,
    y: anchor.y,
    inHandle: anchor.inHandle ? { ...anchor.inHandle } : null,
    outHandle: anchor.outHandle ? { ...anchor.outHandle } : null,
    type: anchor.type,
  });
  const diagnostics = validatePath(next);
  return { ok: diagnostics.length === 0, path: next, diagnostics };
}

export function deleteAnchor(path: VectorPath, anchorId: string): PathResult {
  const index = findAnchorIndex(path, anchorId);
  if (index < 0) {
    return rejectUnchanged(path, diag("ANCHOR_NOT_FOUND", `anchor "${anchorId}" not found`, path.id, anchorId));
  }
  if (path.anchors.length <= 1) {
    return rejectUnchanged(path, diag("EMPTY_PATH", "cannot delete the last anchor", path.id, anchorId));
  }
  const next = clonePath(path);
  next.anchors.splice(index, 1);
  return { ok: true, path: next, diagnostics: [] };
}

export function moveAnchor(path: VectorPath, anchorId: string, dx: number, dy: number): PathResult {
  if (!isFiniteNumber(dx) || !isFiniteNumber(dy)) {
    return rejectUnchanged(
      path,
      diag("NON_FINITE_COORDINATE", "anchor move delta must be finite", path.id, anchorId),
    );
  }
  const index = findAnchorIndex(path, anchorId);
  if (index < 0) {
    return rejectUnchanged(path, diag("ANCHOR_NOT_FOUND", `anchor "${anchorId}" not found`, path.id, anchorId));
  }
  const next = clonePath(path);
  const anchor = next.anchors[index];
  anchor.x += dx;
  anchor.y += dy;
  if (anchor.inHandle) {
    anchor.inHandle.x += dx;
    anchor.inHandle.y += dy;
  }
  if (anchor.outHandle) {
    anchor.outHandle.x += dx;
    anchor.outHandle.y += dy;
  }
  return { ok: true, path: next, diagnostics: [] };
}

export function moveHandle(
  path: VectorPath,
  anchorId: string,
  handle: "in" | "out",
  x: number,
  y: number,
): PathResult {
  if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
    return rejectUnchanged(
      path,
      diag("NON_FINITE_COORDINATE", "handle position must be finite", path.id, anchorId),
    );
  }
  const index = findAnchorIndex(path, anchorId);
  if (index < 0) {
    return rejectUnchanged(path, diag("ANCHOR_NOT_FOUND", `anchor "${anchorId}" not found`, path.id, anchorId));
  }
  const next = clonePath(path);
  const anchor = next.anchors[index];
  const moved: Vec2 = { x, y };
  if (handle === "in") {
    anchor.inHandle = moved;
  } else {
    anchor.outHandle = moved;
  }
  if (anchor.type === "smooth") {
    const oppositeName = handle === "in" ? "outHandle" : "inHandle";
    const opposite = anchor[oppositeName];
    if (opposite) {
      const vx = moved.x - anchor.x;
      const vy = moved.y - anchor.y;
      const length = Math.hypot(vx, vy);
      const oppositeLength = Math.hypot(opposite.x - anchor.x, opposite.y - anchor.y);
      if (length > 1e-12 && oppositeLength > 1e-12) {
        anchor[oppositeName] = {
          x: anchor.x - (vx / length) * oppositeLength,
          y: anchor.y - (vy / length) * oppositeLength,
        };
      }
    }
  }
  return { ok: true, path: next, diagnostics: [] };
}

export function setAnchorType(
  path: VectorPath,
  anchorId: string,
  type: AnchorType,
): PathResult {
  const index = findAnchorIndex(path, anchorId);
  if (index < 0) {
    return rejectUnchanged(path, diag("ANCHOR_NOT_FOUND", `anchor "${anchorId}" not found`, path.id, anchorId));
  }
  if (type !== "corner" && type !== "smooth") {
    return rejectUnchanged(
      path,
      diag("INVALID_ANCHOR_TYPE", `invalid anchor type "${String(type)}"`, path.id, anchorId),
    );
  }
  const next = clonePath(path);
  const anchor = next.anchors[index];
  if (type === "corner") {
    anchor.type = "corner";
    return { ok: true, path: next, diagnostics: [] };
  }

  const count = next.anchors.length;
  const prev = count > 1 ? next.anchors[(index - 1 + count) % count] : null;
  const isEndpoint = !next.closed && (index === 0 || index === count - 1);
  const nextAnchor = count > 1 && !isEndpoint ? next.anchors[(index + 1) % count] : null;

  // Tangent direction: prefer existing handles, then neighbouring anchors.
  let tx = 0;
  let ty = 0;
  if (anchor.outHandle) {
    tx = anchor.outHandle.x - anchor.x;
    ty = anchor.outHandle.y - anchor.y;
  } else if (anchor.inHandle) {
    tx = anchor.x - anchor.inHandle.x;
    ty = anchor.y - anchor.inHandle.y;
  } else if (prev && nextAnchor) {
    tx = nextAnchor.x - prev.x;
    ty = nextAnchor.y - prev.y;
  } else if (nextAnchor) {
    tx = nextAnchor.x - anchor.x;
    ty = nextAnchor.y - anchor.y;
  } else if (prev) {
    tx = anchor.x - prev.x;
    ty = anchor.y - prev.y;
  }
  const tangentLength = Math.hypot(tx, ty);
  if (tangentLength <= 1e-12) {
    anchor.type = "corner";
    anchor.inHandle = null;
    anchor.outHandle = null;
    return {
      ok: true,
      path: next,
      diagnostics: [diag("DEGENERATE_SMOOTH", "no tangent available; anchor kept as corner", path.id, anchorId)],
    };
  }
  const ux = tx / tangentLength;
  const uy = ty / tangentLength;
  const fallbackLength = Math.hypot(tx, ty) / 3;
  const inLength = anchor.inHandle
    ? Math.hypot(anchor.inHandle.x - anchor.x, anchor.inHandle.y - anchor.y)
    : prev
      ? Math.hypot(prev.x - anchor.x, prev.y - anchor.y) / 3
      : fallbackLength;
  const outLength = anchor.outHandle
    ? Math.hypot(anchor.outHandle.x - anchor.x, anchor.outHandle.y - anchor.y)
    : nextAnchor
      ? Math.hypot(nextAnchor.x - anchor.x, nextAnchor.y - anchor.y) / 3
      : fallbackLength;
  anchor.type = "smooth";
  anchor.inHandle = { x: anchor.x - ux * inLength, y: anchor.y - uy * inLength };
  anchor.outHandle = { x: anchor.x + ux * outLength, y: anchor.y + uy * outLength };
  return { ok: true, path: next, diagnostics: [] };
}

export function openPath(path: VectorPath): PathResult {
  const next = clonePath(path);
  next.closed = false;
  return { ok: true, path: next, diagnostics: [] };
}

export function closePath(path: VectorPath): PathResult {
  const next = clonePath(path);
  next.closed = true;
  return { ok: true, path: next, diagnostics: [] };
}

function lerp(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

interface CubicPoints {
  p0: Vec2;
  p1: Vec2;
  p2: Vec2;
  p3: Vec2;
}

function segmentCubic(path: VectorPath, segmentIndex: number): CubicPoints | null {
  const count = path.anchors.length;
  if (segmentIndex < 0 || segmentIndex >= count) {
    return null;
  }
  const last = path.closed ? count : count - 1;
  if (segmentIndex >= last) {
    return null;
  }
  const a = path.anchors[segmentIndex];
  const b = path.anchors[(segmentIndex + 1) % count];
  const p0: Vec2 = { x: a.x, y: a.y };
  const p3: Vec2 = { x: b.x, y: b.y };
  const p1: Vec2 = a.outHandle ?? p0;
  const p2: Vec2 = b.inHandle ?? p3;
  return { p0, p1, p2, p3 };
}

/**
 * Insert an anchor on segment `segmentIndex` at parameter t in (0,1).
 * Cubic segments are split with de Casteljau so the curve is unchanged.
 */
export function insertAnchorOnSegment(
  path: VectorPath,
  segmentIndex: number,
  t: number,
  newAnchorId: string,
): PathResult {
  if (!(t > 0 && t < 1)) {
    return rejectUnchanged(
      path,
      diag("INVALID_SEGMENT_PARAMETER", `t must be in (0,1), got ${String(t)}`, path.id, newAnchorId),
    );
  }
  if (findAnchorIndex(path, newAnchorId) >= 0) {
    return rejectUnchanged(
      path,
      diag("DUPLICATE_ANCHOR_ID", `anchor "${newAnchorId}" already exists`, path.id, newAnchorId),
    );
  }
  const cubic = segmentCubic(path, segmentIndex);
  if (!cubic) {
    return rejectUnchanged(
      path,
      diag("SEGMENT_OUT_OF_RANGE", `segment ${segmentIndex} does not exist`, path.id, newAnchorId),
    );
  }
  const count = path.anchors.length;
  const next = clonePath(path);
  const a = next.anchors[segmentIndex];
  const b = next.anchors[(segmentIndex + 1) % count];
  const isCurve =
    a.outHandle !== null || b.inHandle !== null;
  if (!isCurve) {
    const point = lerp(cubic.p0, cubic.p3, t);
    const inserted: PathAnchor = {
      id: newAnchorId,
      x: point.x,
      y: point.y,
      inHandle: null,
      outHandle: null,
      type: "corner",
    };
    next.anchors.splice(segmentIndex + 1, 0, inserted);
    return { ok: true, path: next, diagnostics: [] };
  }
  const p01 = lerp(cubic.p0, cubic.p1, t);
  const p12 = lerp(cubic.p1, cubic.p2, t);
  const p23 = lerp(cubic.p2, cubic.p3, t);
  const p012 = lerp(p01, p12, t);
  const p123 = lerp(p12, p23, t);
  const point = lerp(p012, p123, t);
  a.outHandle = p01;
  b.inHandle = p23;
  const inserted: PathAnchor = {
    id: newAnchorId,
    x: point.x,
    y: point.y,
    inHandle: p012,
    outHandle: p123,
    type: "smooth",
  };
  next.anchors.splice(segmentIndex + 1, 0, inserted);
  return { ok: true, path: next, diagnostics: [] };
}

// ---------------------------------------------------------------------------
// SVG path data round trip (M/L/C/Z absolute only; others diagnosed)
// ---------------------------------------------------------------------------

function formatNumber(value: number, decimals = 9): string {
  const rounded = roundTo(value, decimals);
  return String(rounded);
}

export function pathToSvgData(path: VectorPath): string {
  if (path.anchors.length === 0) {
    return "";
  }
  const parts: string[] = [];
  const first = path.anchors[0];
  parts.push(`M ${formatNumber(first.x)} ${formatNumber(first.y)}`);
  const segmentCount = path.closed ? path.anchors.length : path.anchors.length - 1;
  for (let i = 0; i < segmentCount; i += 1) {
    const a = path.anchors[i];
    const b = path.anchors[(i + 1) % path.anchors.length];
    if (a.outHandle || b.inHandle) {
      const c1 = a.outHandle ?? { x: a.x, y: a.y };
      const c2 = b.inHandle ?? { x: b.x, y: b.y };
      parts.push(
        `C ${formatNumber(c1.x)} ${formatNumber(c1.y)} ${formatNumber(c2.x)} ${formatNumber(c2.y)} ${formatNumber(b.x)} ${formatNumber(b.y)}`,
      );
    } else {
      parts.push(`L ${formatNumber(b.x)} ${formatNumber(b.y)}`);
    }
  }
  if (path.closed) {
    parts.push("Z");
  }
  return parts.join(" ");
}

export function pathFromSvgData(id: string, data: string): PathResult {
  const tokens = data.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g);
  const diagnostics: PrecisionDiagnostic[] = [];
  const anchors: PathAnchor[] = [];
  let closed = false;
  if (!tokens || tokens.length === 0) {
    return {
      ok: false,
      path: { id, closed: false, anchors: [] },
      diagnostics: [diag("INVALID_PATH_DATA", "path data is empty", id, null)],
    };
  }
  let cursor = 0;
  let command = "";
  let nextAnchorNumber = 1;
  const readNumber = (): number | null => {
    if (cursor >= tokens.length) {
      return null;
    }
    const raw = tokens[cursor];
    if (/^[A-Za-z]$/.test(raw)) {
      return null;
    }
    cursor += 1;
    return Number(raw);
  };
  while (cursor < tokens.length) {
    const token = tokens[cursor];
    if (/^[A-Za-z]$/.test(token)) {
      if (token === "Z") {
        command = "Z";
        cursor += 1;
        closed = true;
        continue;
      }
      if (token !== "M" && token !== "L" && token !== "C") {
        diagnostics.push(
          diag("UNSUPPORTED_PATH_COMMAND", `command "${token}" is not supported`, id, null),
        );
        return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
      }
      command = token;
      cursor += 1;
      continue;
    }
    if (command === "" || command === "Z") {
      diagnostics.push(
        diag("INVALID_PATH_DATA", `coordinate without command near token "${String(token)}"`, id, null),
      );
      return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
    }
    if (command === "M" || command === "L") {
      const x = readNumber();
      const y = readNumber();
      if (x === null || y === null || !Number.isFinite(x) || !Number.isFinite(y)) {
        diagnostics.push(diag("INVALID_PATH_DATA", `command "${command}" needs two finite numbers`, id, null));
        return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
      }
      anchors.push({
        id: `a${nextAnchorNumber++}`,
        x,
        y,
        inHandle: null,
        outHandle: null,
        type: "corner",
      });
      if (command === "M") {
        command = "L";
      }
    } else if (command === "C") {
      const c1x = readNumber();
      const c1y = readNumber();
      const c2x = readNumber();
      const c2y = readNumber();
      const x = readNumber();
      const y = readNumber();
      if (
        c1x === null ||
        c1y === null ||
        c2x === null ||
        c2y === null ||
        x === null ||
        y === null
      ) {
        diagnostics.push(diag("INVALID_PATH_DATA", "command C needs six finite numbers", id, null));
        return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
      }
      const previous = anchors[anchors.length - 1];
      if (!previous) {
        diagnostics.push(diag("INVALID_PATH_DATA", "C without a preceding anchor", id, null));
        return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
      }
      previous.outHandle = { x: c1x, y: c1y };
      anchors.push({
        id: `a${nextAnchorNumber++}`,
        x,
        y,
        inHandle: { x: c2x, y: c2y },
        outHandle: null,
        type: "corner",
      });
    } else {
      diagnostics.push(diag("UNSUPPORTED_PATH_COMMAND", `unsupported command "${command}"`, id, null));
      return { ok: false, path: { id, closed: false, anchors: [] }, diagnostics };
    }
  }
  // A closing segment back to the first anchor becomes the closing edge.
  if (closed && anchors.length > 1) {
    const firstAnchor = anchors[0];
    const lastAnchor = anchors[anchors.length - 1];
    if (pointsNearlyEqual(firstAnchor, lastAnchor, 1e-9)) {
      firstAnchor.inHandle = lastAnchor.inHandle ? { ...lastAnchor.inHandle } : null;
      anchors.pop();
    }
  }
  const path: VectorPath = { id, closed, anchors };
  const validation = validatePath(path);
  const allDiagnostics = [...diagnostics, ...validation];
  return { ok: allDiagnostics.length === 0, path, diagnostics: allDiagnostics };
}

// ---------------------------------------------------------------------------
// Flattening, bounds
// ---------------------------------------------------------------------------

export function cubicPoint(cubic: CubicPoints, t: number): Vec2 {
  const mt = 1 - t;
  const a = mt * mt * mt;
  const b = 3 * mt * mt * t;
  const c = 3 * mt * t * t;
  const d = t * t * t;
  return {
    x: a * cubic.p0.x + b * cubic.p1.x + c * cubic.p2.x + d * cubic.p3.x,
    y: a * cubic.p0.y + b * cubic.p1.y + c * cubic.p2.y + d * cubic.p3.y,
  };
}

function cubicFlatEnough(cubic: CubicPoints, tolerance: number): boolean {
  const ux = 3 * cubic.p1.x - 2 * cubic.p0.x - cubic.p3.x;
  const uy = 3 * cubic.p1.y - 2 * cubic.p0.y - cubic.p3.y;
  const vx = 3 * cubic.p2.x - cubic.p0.x - 2 * cubic.p3.x;
  const vy = 3 * cubic.p2.y - cubic.p0.y - 2 * cubic.p3.y;
  const max = Math.max(ux * ux, vx * vx) + Math.max(uy * uy, vy * vy);
  return max <= 16 * tolerance * tolerance;
}

function flattenCubic(cubic: CubicPoints, tolerance: number, out: Vec2[], depth = 0): void {
  if (depth >= 16 || cubicFlatEnough(cubic, tolerance)) {
    out.push(cubic.p3);
    return;
  }
  const p01 = lerp(cubic.p0, cubic.p1, 0.5);
  const p12 = lerp(cubic.p1, cubic.p2, 0.5);
  const p23 = lerp(cubic.p2, cubic.p3, 0.5);
  const p012 = lerp(p01, p12, 0.5);
  const p123 = lerp(p12, p23, 0.5);
  const p0123 = lerp(p012, p123, 0.5);
  flattenCubic({ p0: cubic.p0, p1: p01, p2: p012, p3: p0123 }, tolerance, out, depth + 1);
  flattenCubic({ p0: p0123, p1: p123, p2: p23, p3: cubic.p3 }, tolerance, out, depth + 1);
}

/** Deterministic adaptive flattening; first point is the first anchor. */
export function flattenPath(path: VectorPath, tolerance = 0.01): Vec2[] {
  if (path.anchors.length === 0) {
    return [];
  }
  const points: Vec2[] = [{ x: path.anchors[0].x, y: path.anchors[0].y }];
  const segmentCount = path.closed ? path.anchors.length : path.anchors.length - 1;
  for (let i = 0; i < segmentCount; i += 1) {
    const cubic = segmentCubic(path, i);
    if (!cubic) {
      continue;
    }
    if (!path.anchors[i].outHandle && !path.anchors[(i + 1) % path.anchors.length].inHandle) {
      points.push({ x: cubic.p3.x, y: cubic.p3.y });
    } else {
      flattenCubic(cubic, tolerance, points);
    }
  }
  return points;
}

export function boundsOfPoints(points: Vec2[]): Bounds {
  if (points.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = points[0].x;
  let minY = points[0].y;
  let maxX = points[0].x;
  let maxY = points[0].y;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function pathBounds(path: VectorPath, tolerance = 1e-3): Bounds {
  return boundsOfPoints(flattenPath(path, tolerance));
}

// ---------------------------------------------------------------------------
// Affine transforms (invertible round trips)
// ---------------------------------------------------------------------------

/** Row-major affine matrix: x' = a*x + c*y + e, y' = b*x + d*y + f. */
export interface Matrix2D {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

export function identityMatrix(): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
}

export function translateMatrix(dx: number, dy: number): Matrix2D {
  return { a: 1, b: 0, c: 0, d: 1, e: dx, f: dy };
}

export function scaleMatrix(sx: number, sy = sx, origin: Vec2 = { x: 0, y: 0 }): Matrix2D {
  return {
    a: sx,
    b: 0,
    c: 0,
    d: sy,
    e: origin.x - sx * origin.x,
    f: origin.y - sy * origin.y,
  };
}

export function rotateMatrix(degrees: number, origin: Vec2 = { x: 0, y: 0 }): Matrix2D {
  const radians = (degrees * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return {
    a: cos,
    b: sin,
    c: -sin,
    d: cos,
    e: origin.x - cos * origin.x + sin * origin.y,
    f: origin.y - sin * origin.x - cos * origin.y,
  };
}

/** Compose matrices so that `multiplyMatrix(left, right)` applies right then left. */
export function multiplyMatrix(left: Matrix2D, right: Matrix2D): Matrix2D {
  return {
    a: left.a * right.a + left.c * right.b,
    b: left.b * right.a + left.d * right.b,
    c: left.a * right.c + left.c * right.d,
    d: left.b * right.c + left.d * right.d,
    e: left.a * right.e + left.c * right.f + left.e,
    f: left.b * right.e + left.d * right.f + left.f,
  };
}

export function invertMatrix(matrix: Matrix2D): Matrix2D | null {
  const det = matrix.a * matrix.d - matrix.b * matrix.c;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) {
    return null;
  }
  const a = matrix.d / det;
  const b = -matrix.b / det;
  const c = -matrix.c / det;
  const d = matrix.a / det;
  return {
    a,
    b,
    c,
    d,
    e: -(a * matrix.e + c * matrix.f),
    f: -(b * matrix.e + d * matrix.f),
  };
}

export function applyMatrix(matrix: Matrix2D, point: Vec2): Vec2 {
  return {
    x: matrix.a * point.x + matrix.c * point.y + matrix.e,
    y: matrix.b * point.x + matrix.d * point.y + matrix.f,
  };
}

export function transformPath(path: VectorPath, matrix: Matrix2D): VectorPath {
  const map = (point: Vec2 | null): Vec2 | null =>
    point ? applyMatrix(matrix, { x: point.x, y: point.y }) : null;
  return {
    id: path.id,
    closed: path.closed,
    anchors: path.anchors.map((anchor) => {
      const mapped = applyMatrix(matrix, { x: anchor.x, y: anchor.y });
      return {
        id: anchor.id,
        x: mapped.x,
        y: mapped.y,
        inHandle: map(anchor.inHandle),
        outHandle: map(anchor.outHandle),
        type: anchor.type,
      };
    }),
  };
}

export function transformBounds(bounds: Bounds, matrix: Matrix2D): Bounds {
  const corners = [
    applyMatrix(matrix, { x: bounds.x, y: bounds.y }),
    applyMatrix(matrix, { x: bounds.x + bounds.width, y: bounds.y }),
    applyMatrix(matrix, { x: bounds.x + bounds.width, y: bounds.y + bounds.height }),
    applyMatrix(matrix, { x: bounds.x, y: bounds.y + bounds.height }),
  ];
  return boundsOfPoints(corners);
}

// ---------------------------------------------------------------------------
// Alignment and distribution
// ---------------------------------------------------------------------------

export type AlignMode = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";
export type DistributeAxis = "horizontal" | "vertical";
export type DistributeMode = "spacing" | "centers";

export interface BoundsItem {
  id: string;
  bounds: Bounds;
}

export function unionBounds(boundsList: Bounds[]): Bounds {
  if (boundsList.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of boundsList) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function alignBounds(
  items: BoundsItem[],
  mode: AlignMode,
  reference?: Bounds,
): BoundsItem[] {
  if (items.length === 0) {
    return [];
  }
  const ref = reference ?? unionBounds(items.map((item) => item.bounds));
  return items.map((item) => {
    const b = item.bounds;
    const next = { ...b };
    switch (mode) {
      case "left":
        next.x = ref.x;
        break;
      case "hcenter":
        next.x = ref.x + (ref.width - b.width) / 2;
        break;
      case "right":
        next.x = ref.x + ref.width - b.width;
        break;
      case "top":
        next.y = ref.y;
        break;
      case "vcenter":
        next.y = ref.y + (ref.height - b.height) / 2;
        break;
      case "bottom":
        next.y = ref.y + ref.height - b.height;
        break;
    }
    return { id: item.id, bounds: next };
  });
}

export function distributeBounds(
  items: BoundsItem[],
  axis: DistributeAxis,
  mode: DistributeMode = "spacing",
): BoundsItem[] {
  if (items.length < 3) {
    return items.map((item) => ({ id: item.id, bounds: { ...item.bounds } }));
  }
  const horizontal = axis === "horizontal";
  const sorted = [...items].sort((left, right) => {
    const l = horizontal ? left.bounds.x : left.bounds.y;
    const r = horizontal ? right.bounds.x : right.bounds.y;
    if (l !== r) {
      return l - r;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });
  const result = new Map<string, Bounds>();
  for (const item of items) {
    result.set(item.id, { ...item.bounds });
  }
  const first = sorted[0].bounds;
  const last = sorted[sorted.length - 1].bounds;
  if (mode === "spacing") {
    const totalSize = sorted.reduce((sum, item) => sum + (horizontal ? item.bounds.width : item.bounds.height), 0);
    const span = horizontal
      ? last.x + last.width - first.x
      : last.y + last.height - first.y;
    const gap = (span - totalSize) / (sorted.length - 1);
    let cursor = horizontal ? first.x : first.y;
    for (const item of sorted) {
      const b = { ...item.bounds };
      if (horizontal) {
        b.x = cursor;
        cursor += b.width + gap;
      } else {
        b.y = cursor;
        cursor += b.height + gap;
      }
      result.set(item.id, b);
    }
  } else {
    const firstCenter = horizontal
      ? first.x + first.width / 2
      : first.y + first.height / 2;
    const lastCenter = horizontal
      ? last.x + last.width / 2
      : last.y + last.height / 2;
    const step = (lastCenter - firstCenter) / (sorted.length - 1);
    sorted.forEach((item, index) => {
      const b = { ...item.bounds };
      const center = firstCenter + step * index;
      if (horizontal) {
        b.x = center - b.width / 2;
      } else {
        b.y = center - b.height / 2;
      }
      result.set(item.id, b);
    });
  }
  return items.map((item) => ({ id: item.id, bounds: result.get(item.id) ?? { ...item.bounds } }));
}

export function alignPathAnchors(
  path: VectorPath,
  mode: AlignMode,
  referenceValue?: number,
): PathResult {
  if (path.anchors.length === 0) {
    return { ok: true, path: clonePath(path), diagnostics: [] };
  }
  const bounds = pathBounds(path);
  const next = clonePath(path);
  const horizontal = mode === "left" || mode === "hcenter" || mode === "right";
  const target = referenceValue;
  for (const anchor of next.anchors) {
    const dx = (() => {
      switch (mode) {
        case "left":
          return (target ?? bounds.x) - anchor.x;
        case "hcenter":
          return (target ?? bounds.x + bounds.width / 2) - anchor.x;
        case "right":
          return (target ?? bounds.x + bounds.width) - anchor.x;
        default:
          return 0;
      }
    })();
    const dy = (() => {
      switch (mode) {
        case "top":
          return (target ?? bounds.y) - anchor.y;
        case "vcenter":
          return (target ?? bounds.y + bounds.height / 2) - anchor.y;
        case "bottom":
          return (target ?? bounds.y + bounds.height) - anchor.y;
        default:
          return 0;
      }
    })();
    if (horizontal) {
      anchor.x += dx;
      if (anchor.inHandle) anchor.inHandle.x += dx;
      if (anchor.outHandle) anchor.outHandle.x += dx;
    } else {
      anchor.y += dy;
      if (anchor.inHandle) anchor.inHandle.y += dy;
      if (anchor.outHandle) anchor.outHandle.y += dy;
    }
  }
  return { ok: true, path: next, diagnostics: [] };
}

export function distributePathAnchors(
  path: VectorPath,
  axis: DistributeAxis,
  mode: DistributeMode = "spacing",
): PathResult {
  const horizontal = axis === "horizontal";
  const sorted = path.anchors
    .map((anchor, index) => ({ anchor, index }))
    .sort((left, right) => {
      const l = horizontal ? left.anchor.x : left.anchor.y;
      const r = horizontal ? right.anchor.x : right.anchor.y;
      if (l !== r) return l - r;
      return left.index - right.index;
    });
  const next = clonePath(path);
  if (sorted.length < 3) {
    return { ok: true, path: next, diagnostics: [] };
  }
  const coordinate = (index: number): number => {
    const anchor = next.anchors[index];
    return horizontal ? anchor.x : anchor.y;
  };
  const shift = (index: number, delta: number): void => {
    const anchor = next.anchors[index];
    if (horizontal) {
      anchor.x += delta;
      if (anchor.inHandle) anchor.inHandle.x += delta;
      if (anchor.outHandle) anchor.outHandle.x += delta;
    } else {
      anchor.y += delta;
      if (anchor.inHandle) anchor.inHandle.y += delta;
      if (anchor.outHandle) anchor.outHandle.y += delta;
    }
  };
  const firstIndex = sorted[0].index;
  const lastIndex = sorted[sorted.length - 1].index;
  const first = coordinate(firstIndex);
  const last = coordinate(lastIndex);
  // Anchors have zero width, so "spacing" and "centers" both place inner
  // anchors at equal intervals between the fixed endpoints.
  void mode;
  const step = (last - first) / (sorted.length - 1);
  sorted.forEach((entry, position) => {
    if (position === 0 || position === sorted.length - 1) {
      return;
    }
    const target = first + step * position;
    shift(entry.index, target - coordinate(entry.index));
  });
  return { ok: true, path: next, diagnostics: [] };
}

// ---------------------------------------------------------------------------
// Snapping (grid / pixel / nodes) and constraints through transforms
// ---------------------------------------------------------------------------

export type SnapSource = "grid" | "pixel" | "node";
export type Axis = "x" | "y";

export interface SnapSettings {
  enabled: boolean;
  grid: { enabled: boolean; size: number; offsetX: number; offsetY: number };
  pixel: { enabled: boolean; step: number };
  nodes: { enabled: boolean; threshold: number };
  priority: SnapSource[];
}

export function defaultSnapSettings(): SnapSettings {
  return {
    enabled: true,
    grid: { enabled: true, size: 8, offsetX: 0, offsetY: 0 },
    pixel: { enabled: true, step: 1 },
    nodes: { enabled: true, threshold: 6 },
    priority: ["node", "grid", "pixel"],
  };
}

export interface SnapTarget {
  id: string;
  x: number;
  y: number;
  /** Which axes this target contributes to. Default "both". */
  axes?: Axis | "both";
}

export interface SnapAxisResult {
  value: number;
  snapped: boolean;
  source: SnapSource | null;
  targetId: string | null;
}

export interface SnapPointResult {
  x: number;
  y: number;
  xAxis: SnapAxisResult;
  yAxis: SnapAxisResult;
}

function targetApplies(target: SnapTarget, axis: Axis): boolean {
  const axes = target.axes ?? "both";
  return axes === "both" || axes === axis;
}

function snapAxisValue(
  axis: Axis,
  value: number,
  settings: SnapSettings,
  targets: SnapTarget[],
): SnapAxisResult {
  const unchanged: SnapAxisResult = { value, snapped: false, source: null, targetId: null };
  if (!settings.enabled || !Number.isFinite(value)) {
    return unchanged;
  }
  for (const source of settings.priority) {
    if (source === "node") {
      if (!settings.nodes.enabled) continue;
      let best: { distance: number; id: string; value: number } | null = null;
      for (const target of targets) {
        if (!targetApplies(target, axis)) continue;
        const coordinate = axis === "x" ? target.x : target.y;
        if (!Number.isFinite(coordinate)) continue;
        const distance = Math.abs(coordinate - value);
        if (distance > settings.nodes.threshold) continue;
        if (
          best === null ||
          distance < best.distance ||
          (distance === best.distance && target.id < best.id)
        ) {
          best = { distance, id: target.id, value: coordinate };
        }
      }
      if (best) {
        return { value: normalizeZero(best.value), snapped: true, source: "node", targetId: best.id };
      }
      continue;
    }
    if (source === "grid") {
      if (!settings.grid.enabled || !(settings.grid.size > 0)) continue;
      const offset = axis === "x" ? settings.grid.offsetX : settings.grid.offsetY;
      return {
        value: snapToGrid(value, settings.grid.size, offset),
        snapped: true,
        source: "grid",
        targetId: null,
      };
    }
    if (source === "pixel") {
      if (!settings.pixel.enabled || !(settings.pixel.step > 0)) continue;
      return {
        value: snapToPixel(value, settings.pixel.step),
        snapped: true,
        source: "pixel",
        targetId: null,
      };
    }
  }
  return unchanged;
}

export function snapPoint(
  point: Vec2,
  settings: SnapSettings,
  targets: SnapTarget[] = [],
): SnapPointResult {
  const xAxis = snapAxisValue("x", point.x, settings, targets);
  const yAxis = snapAxisValue("y", point.y, settings, targets);
  return { x: xAxis.value, y: yAxis.value, xAxis, yAxis };
}

export interface SnapBoundsOptions {
  preserveSize?: boolean;
}

export function snapBounds(
  bounds: Bounds,
  settings: SnapSettings,
  targets: SnapTarget[] = [],
  options: SnapBoundsOptions = {},
): Bounds {
  if (options.preserveSize) {
    const snapped = snapPoint({ x: bounds.x, y: bounds.y }, settings, targets);
    return { x: snapped.x, y: snapped.y, width: bounds.width, height: bounds.height };
  }
  const topLeft = snapPoint({ x: bounds.x, y: bounds.y }, settings, targets);
  const bottomRight = snapPoint(
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    settings,
    targets,
  );
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: bottomRight.x - topLeft.x,
    height: bottomRight.y - topLeft.y,
  };
}

export function snapPathAnchors(
  path: VectorPath,
  settings: SnapSettings,
  targets: SnapTarget[] = [],
): { path: VectorPath; report: Array<{ anchorId: string; point: SnapPointResult }> } {
  const next = clonePath(path);
  const report: Array<{ anchorId: string; point: SnapPointResult }> = [];
  for (const anchor of next.anchors) {
    const snapped = snapPoint({ x: anchor.x, y: anchor.y }, settings, targets);
    const dx = snapped.x - anchor.x;
    const dy = snapped.y - anchor.y;
    anchor.x = snapped.x;
    anchor.y = snapped.y;
    if (anchor.inHandle) {
      anchor.inHandle.x += dx;
      anchor.inHandle.y += dy;
    }
    if (anchor.outHandle) {
      anchor.outHandle.x += dx;
      anchor.outHandle.y += dy;
    }
    report.push({ anchorId: anchor.id, point: snapped });
  }
  return { path: next, report };
}

export type SnapConstraint =
  | { pointId: string; axis: Axis; source: "grid"; size: number; offset: number }
  | { pointId: string; axis: Axis; source: "pixel"; step: number }
  | { pointId: string; axis: Axis; source: "node"; targetId: string };

export interface ConstrainedPoint {
  id: string;
  x: number;
  y: number;
}

export function constraintFromSnap(
  pointId: string,
  axis: Axis,
  axisResult: SnapAxisResult,
  settings: SnapSettings,
): SnapConstraint | null {
  if (!axisResult.snapped || axisResult.source === null) {
    return null;
  }
  if (axisResult.source === "node") {
    if (axisResult.targetId === null) return null;
    return { pointId, axis, source: "node", targetId: axisResult.targetId };
  }
  if (axisResult.source === "grid") {
    return {
      pointId,
      axis,
      source: "grid",
      size: settings.grid.size,
      offset: axis === "x" ? settings.grid.offsetX : settings.grid.offsetY,
    };
  }
  return { pointId, axis, source: "pixel", step: settings.pixel.step };
}

export function resolveConstraintCoordinate(
  constraint: SnapConstraint,
  desired: number,
  targets: SnapTarget[],
): { value: number; resolved: boolean; diagnostics: PrecisionDiagnostic[] } {
  if (constraint.source === "node") {
    const target = targets.find((candidate) => candidate.id === constraint.targetId);
    if (!target) {
      return {
        value: desired,
        resolved: false,
        diagnostics: [
          diag(
            "CONSTRAINT_TARGET_MISSING",
            `snap target "${constraint.targetId}" is not present`,
            constraint.pointId,
            null,
          ),
        ],
      };
    }
    const coordinate = constraint.axis === "x" ? target.x : target.y;
    return { value: coordinate, resolved: true, diagnostics: [] };
  }
  if (constraint.source === "grid") {
    return { value: snapToGrid(desired, constraint.size, constraint.offset), resolved: true, diagnostics: [] };
  }
  return { value: snapToPixel(desired, constraint.step), resolved: true, diagnostics: [] };
}

export interface ConstraintResolution {
  points: ConstrainedPoint[];
  diagnostics: PrecisionDiagnostic[];
}

export function applySnapConstraints(
  points: ConstrainedPoint[],
  constraints: SnapConstraint[],
  targets: SnapTarget[],
): ConstraintResolution {
  const diagnostics: PrecisionDiagnostic[] = [];
  const byId = new Map(points.map((point) => [point.id, { ...point }]));
  for (const constraint of constraints) {
    const point = byId.get(constraint.pointId);
    if (!point) {
      diagnostics.push(
        diag("CONSTRAINT_POINT_MISSING", `constrained point "${constraint.pointId}" is missing`, constraint.pointId, null),
      );
      continue;
    }
    const desired = constraint.axis === "x" ? point.x : point.y;
    const resolved = resolveConstraintCoordinate(constraint, desired, targets);
    diagnostics.push(...resolved.diagnostics);
    if (resolved.resolved) {
      if (constraint.axis === "x") {
        point.x = resolved.value;
      } else {
        point.y = resolved.value;
      }
    }
  }
  return { points: points.map((point) => byId.get(point.id) ?? { ...point }), diagnostics };
}

export interface TransformedConstraints {
  points: ConstrainedPoint[];
  targets: SnapTarget[];
  diagnostics: PrecisionDiagnostic[];
}

/**
 * Transform points, targets and constraints together. Node constraints keep
 * their target reference, so the transformed point stays locked to the
 * transformed target. Grid and pixel constraints stay in world coordinates
 * and re-snap after the transform.
 */
export function transformConstrainedPoints(
  points: ConstrainedPoint[],
  constraints: SnapConstraint[],
  targets: SnapTarget[],
  matrix: Matrix2D,
): TransformedConstraints {
  const transformedTargets = targets.map((target) => {
    const mapped = applyMatrix(matrix, { x: target.x, y: target.y });
    return { ...target, x: mapped.x, y: mapped.y };
  });
  const transformedPoints = points.map((point) => {
    const mapped = applyMatrix(matrix, { x: point.x, y: point.y });
    return { id: point.id, x: mapped.x, y: mapped.y };
  });
  const resolved = applySnapConstraints(transformedPoints, constraints, transformedTargets);
  return { points: resolved.points, targets: transformedTargets, diagnostics: resolved.diagnostics };
}

// ---------------------------------------------------------------------------
// Text precision helpers
// ---------------------------------------------------------------------------

export type TextHorizontalAlign = "left" | "center" | "right";
export type TextVerticalAlign = "top" | "middle" | "bottom";

export function alignTextInBox(
  textBounds: Bounds,
  box: Bounds,
  horizontal: TextHorizontalAlign,
  vertical: TextVerticalAlign,
): Bounds {
  const x =
    horizontal === "left"
      ? box.x
      : horizontal === "center"
        ? box.x + (box.width - textBounds.width) / 2
        : box.x + box.width - textBounds.width;
  const y =
    vertical === "top"
      ? box.y
      : vertical === "middle"
        ? box.y + (box.height - textBounds.height) / 2
        : box.y + box.height - textBounds.height;
  return { x, y, width: textBounds.width, height: textBounds.height };
}

/** Snap a text box to pixel/grid lines on all four edges (integer-aligned output). */
export function snapTextBox(
  textBox: Bounds,
  settings: SnapSettings,
  targets: SnapTarget[] = [],
): Bounds {
  return snapBounds(textBox, settings, targets);
}
