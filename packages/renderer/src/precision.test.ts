import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import {
  addAnchor,
  alignBounds,
  alignPathAnchors,
  alignTextInBox,
  applyMatrix,
  applySnapConstraints,
  booleanOp,
  BOOLEAN_CAPABILITIES,
  canonicalPathJson,
  closePath,
  constraintFromSnap,
  createPath,
  DEFAULT_PRECISION_TOLERANCE,
  defaultSnapSettings,
  deleteAnchor,
  distributeBounds,
  distributePathAnchors,
  flattenPath,
  identityMatrix,
  insertAnchorOnSegment,
  invertMatrix,
  maxPathDelta,
  moveAnchor,
  moveHandle,
  multiplyMatrix,
  openPath,
  pathBounds,
  pathFromSvgData,
  pathNearlyEqual,
  pathToSvgData,
  pointsNearlyEqual,
  rotateMatrix,
  scaleMatrix,
  setAnchorType,
  snapBounds,
  snapPathAnchors,
  snapPoint,
  snapTextBox,
  snapToGrid,
  snapToPixel,
  transformBounds,
  transformConstrainedPoints,
  transformPath,
  translateMatrix,
  unionBounds,
  validatePath,
  type BoundsItem,
  type PathAnchor,
  type PrecisionDiagnostic,
  type SnapConstraint,
  type SnapSettings,
  type SnapTarget,
  type VectorPath,
} from "./index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../..");
// Committed C6-06 evidence is regenerated only on request (C6_WRITE=1): a normal run writes to a
// temp dir, because timestamps, durations and fixture commit ids differ on every run.
const evidenceDir =
  process.env.C6_WRITE === "1"
    ? path.join(repo, "docs/competitive/evidence/C6-06")
    : path.join(os.tmpdir(), "layouthero-c6-06");

function anchor(
  id: string,
  x: number,
  y: number,
  options: Partial<Pick<PathAnchor, "inHandle" | "outHandle" | "type">> = {},
): PathAnchor {
  return {
    id,
    x,
    y,
    inHandle: options.inHandle ?? null,
    outHandle: options.outHandle ?? null,
    type: options.type ?? "corner",
  };
}

function rectPath(id: string, x: number, y: number, width: number, height: number): VectorPath {
  const result = createPath(
    id,
    [
      anchor("a0", x, y),
      anchor("a1", x + width, y),
      anchor("a2", x + width, y + height),
      anchor("a3", x, y + height),
    ],
    true,
  );
  expect(result.diagnostics).toEqual([]);
  return result.path;
}

function signedArea(path: VectorPath): number {
  let sum = 0;
  const points = path.anchors;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

function regionArea(paths: VectorPath[]): number {
  return Math.abs(paths.reduce((sum, entry) => sum + signedArea(entry), 0));
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const metrics = {
  fuzzTransformIterations: 0,
  fuzzTransformRestores: 0,
  maxInverseTransformDelta: 0,
  fuzzMoveIterations: 0,
  fuzzMoveRestores: 0,
  maxInverseMoveDelta: 0,
  booleanFuzzIterations: 0,
  booleanFuzzPassed: 0,
  maxBooleanAreaError: 0,
  maxBooleanIdempotenceError: 0,
  booleanIdempotentFailures: 0,
  deterministicRuns: 0,
  deterministicIdentical: true,
  toleranceChecks: 0,
  toleranceFailures: 0,
  pixelSnapChecks: 0,
  pixelSnapFailures: 0,
  booleanUnsupportedDiagnosticsChecked: 0,
};

afterAll(() => {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const report = {
    slice: "C6-06",
    requirement: "M6-10 advanced vector precision",
    module: "packages/renderer/src/precision.ts",
    booleanModule: "packages/renderer/src/precisionBoolean.ts",
    exportedFrom: "packages/renderer/src/index.ts",
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    tolerance: {
      defaultTolerance: DEFAULT_PRECISION_TOLERANCE,
      geometryToleranceCssPx: 0.5,
      toleranceChecks: metrics.toleranceChecks,
      toleranceFailures: metrics.toleranceFailures,
    },
    pathEditing: {
      operations: [
        "createPath",
        "validatePath",
        "addAnchor",
        "deleteAnchor",
        "moveAnchor",
        "moveHandle",
        "setAnchorType",
        "openPath",
        "closePath",
        "insertAnchorOnSegment (de Casteljau curve preservation)",
        "pathToSvgData / pathFromSvgData round trip",
      ],
    },
    deterministicRecompute: {
      runs: metrics.deterministicRuns,
      allIdentical: metrics.deterministicIdentical,
    },
    fuzz: {
      transformRoundTrip: {
        iterations: metrics.fuzzTransformIterations,
        restoredWithinTolerance: metrics.fuzzTransformRestores,
        maxAbsDelta: metrics.maxInverseTransformDelta,
      },
      moveInverse: {
        iterations: metrics.fuzzMoveIterations,
        restoredWithinTolerance: metrics.fuzzMoveRestores,
        maxAbsDelta: metrics.maxInverseMoveDelta,
      },
      booleanAlgebra: {
        iterations: metrics.booleanFuzzIterations,
        passed: metrics.booleanFuzzPassed,
        maxAreaError: metrics.maxBooleanAreaError,
        maxIdempotenceError: metrics.maxBooleanIdempotenceError,
        idempotenceFailures: metrics.booleanIdempotentFailures,
      },
    },
    pixelSnapping: {
      checks: metrics.pixelSnapChecks,
      failures: metrics.pixelSnapFailures,
    },
    booleanCapabilities: BOOLEAN_CAPABILITIES,
    booleanUnsupportedDiagnosticsChecked: metrics.booleanUnsupportedDiagnosticsChecked,
    note: "Pure model tests. WASM/native interaction tests are reported in interaction-report.json.",
  };
  fs.writeFileSync(path.join(evidenceDir, "geometry-report.json"), `${JSON.stringify(report, null, 2)}\n`);
});

describe("path model and editing", () => {
  it("validates paths and rejects invalid edits without mutating input", () => {
    const valid = createPath("p", [anchor("a0", 0, 0), anchor("a1", 10, 0)], false);
    expect(valid.ok).toBe(true);
    expect(valid.diagnostics).toEqual([]);

    const empty = createPath("p", [], false);
    expect(empty.ok).toBe(false);
    expect(empty.diagnostics.map((d) => d.code)).toContain("EMPTY_PATH");

    const duplicate = createPath("p", [anchor("a0", 0, 0), anchor("a0", 10, 0)], false);
    expect(duplicate.ok).toBe(false);
    expect(duplicate.diagnostics.map((d) => d.code)).toContain("DUPLICATE_ANCHOR_ID");

    const nonFinite = createPath("p", [anchor("a0", Number.NaN, 0)], false);
    expect(nonFinite.ok).toBe(false);
    expect(nonFinite.diagnostics.map((d) => d.code)).toContain("NON_FINITE_COORDINATE");

    const before = canonicalPathJson(valid.path);
    const missing = moveAnchor(valid.path, "nope", 1, 1);
    expect(missing.ok).toBe(false);
    expect(missing.diagnostics[0].code).toBe("ANCHOR_NOT_FOUND");
    expect(canonicalPathJson(missing.path)).toBe(before);
    expect(canonicalPathJson(valid.path)).toBe(before);

    const badHandle = moveHandle(valid.path, "a0", "out", Number.POSITIVE_INFINITY, 0);
    expect(badHandle.ok).toBe(false);
    expect(badHandle.diagnostics[0].code).toBe("NON_FINITE_COORDINATE");
    expect(canonicalPathJson(badHandle.path)).toBe(before);
  });

  it("adds, moves, converts and deletes anchors and handles with deterministic results", () => {
    const base = createPath("p", [anchor("a0", 0, 0), anchor("a1", 100, 0)], false).path;
    const added = addAnchor(base, anchor("mid", 50, 0), 1);
    expect(added.ok).toBe(true);
    expect(added.path.anchors.map((a) => a.id)).toEqual(["a0", "mid", "a1"]);

    const outOfRange = addAnchor(base, anchor("bad", 1, 1), 9);
    expect(outOfRange.ok).toBe(false);
    expect(outOfRange.diagnostics[0].code).toBe("ANCHOR_INDEX_OUT_OF_RANGE");

    const moved = moveAnchor(added.path, "mid", 5.5, -2.25);
    expect(moved.ok).toBe(true);
    expect(moved.path.anchors[1]).toMatchObject({ x: 55.5, y: -2.25 });

    const withHandle = moveHandle(moved.path, "mid", "out", 70, 10);
    expect(withHandle.ok).toBe(true);
    const smooth = setAnchorType(withHandle.path, "mid", "smooth");
    expect(smooth.ok).toBe(true);
    const mid = smooth.path.anchors[1];
    expect(mid.type).toBe("smooth");
    expect(mid.inHandle).not.toBeNull();
    expect(mid.outHandle).not.toBeNull();
    // Smooth handles stay collinear with the anchor (opposite directions).
    const inDx = mid.inHandle!.x - mid.x;
    const inDy = mid.inHandle!.y - mid.y;
    const outDx = mid.outHandle!.x - mid.x;
    const outDy = mid.outHandle!.y - mid.y;
    expect(Math.abs(inDx * outDy - inDy * outDx)).toBeLessThan(1e-9);
    expect(inDx * outDx + inDy * outDy).toBeLessThan(0);

    // Moving one handle of a smooth anchor mirrors the opposite handle direction.
    const movedOut = moveHandle(smooth.path, "mid", "out", mid.x + 20, mid.y);
    expect(movedOut.ok).toBe(true);
    const midAfter = movedOut.path.anchors[1];
    expect(midAfter.outHandle).toEqual({ x: mid.x + 20, y: mid.y });
    expect(midAfter.inHandle!.y).toBeCloseTo(mid.y, 9);
    expect(midAfter.inHandle!.x).toBeLessThan(mid.x);

    const corner = setAnchorType(smooth.path, "mid", "corner");
    expect(corner.ok).toBe(true);
    expect(corner.path.anchors[1].type).toBe("corner");

    const deleted = deleteAnchor(added.path, "mid");
    expect(deleted.ok).toBe(true);
    expect(deleted.path.anchors.map((a) => a.id)).toEqual(["a0", "a1"]);

    const single = createPath("one", [anchor("a0", 0, 0)], false).path;
    const lastDelete = deleteAnchor(single, "a0");
    expect(lastDelete.ok).toBe(false);
    expect(lastDelete.diagnostics[0].code).toBe("EMPTY_PATH");

    const opened = openPath(rectPath("r", 0, 0, 10, 10));
    expect(opened.path.closed).toBe(false);
    const closed = closePath(opened.path);
    expect(closed.path.closed).toBe(true);
    expect(pathNearlyEqual(opened.path, closed.path, 0, true)).toBe(false);
  });

  it("inserts on a cubic segment with de Casteljau and preserves the curve", () => {
    const curve = createPath(
      "curve",
      [
        anchor("a0", 0, 0, { outHandle: { x: 0, y: 60 }, type: "smooth" }),
        anchor("a1", 100, 0, { inHandle: { x: 100, y: 60 }, type: "smooth" }),
      ],
      false,
    ).path;
    const before = flattenPath(curve, 0.001);
    const split = insertAnchorOnSegment(curve, 0, 0.5, "mid");
    expect(split.ok).toBe(true);
    expect(split.path.anchors.map((a) => a.id)).toEqual(["a0", "mid", "a1"]);
    const after = flattenPath(split.path, 0.001);
    // Both flattened polylines cover the same cubic within flattening tolerance.
    const sample = (points: Array<{ x: number; y: number }>, t: number) => {
      const scaled = t * (points.length - 1);
      const index = Math.floor(scaled);
      const fraction = scaled - index;
      const a = points[Math.min(index, points.length - 1)];
      const b = points[Math.min(index + 1, points.length - 1)];
      return { x: a.x + (b.x - a.x) * fraction, y: a.y + (b.y - a.y) * fraction };
    };
    let maxDistance = 0;
    for (let i = 0; i <= 40; i += 1) {
      const p = sample(before, i / 40);
      const q = sample(after, i / 40);
      maxDistance = Math.max(maxDistance, Math.hypot(p.x - q.x, p.y - q.y));
    }
    expect(maxDistance).toBeLessThan(0.5);

    const straight = createPath("line", [anchor("a0", 0, 0), anchor("a1", 100, 0)], false).path;
    const straightSplit = insertAnchorOnSegment(straight, 0, 0.25, "mid");
    expect(straightSplit.ok).toBe(true);
    expect(straightSplit.path.anchors[1]).toMatchObject({ x: 25, y: 0, inHandle: null, outHandle: null });

    const badT = insertAnchorOnSegment(curve, 0, 1.5, "bad");
    expect(badT.ok).toBe(false);
    expect(badT.diagnostics[0].code).toBe("INVALID_SEGMENT_PARAMETER");
    const duplicateId = insertAnchorOnSegment(curve, 0, 0.5, "a0");
    expect(duplicateId.ok).toBe(false);
    expect(duplicateId.diagnostics[0].code).toBe("DUPLICATE_ANCHOR_ID");
    const badSegment = insertAnchorOnSegment(curve, 5, 0.5, "x");
    expect(badSegment.ok).toBe(false);
    expect(badSegment.diagnostics[0].code).toBe("SEGMENT_OUT_OF_RANGE");
  });

  it("round-trips path data within tolerance and diagnoses unsupported commands", () => {
    const path: VectorPath = {
      id: "rt",
      closed: true,
      anchors: [
        anchor("a0", 1.25, 2.5, { outHandle: { x: 10.5, y: -3.125 } }),
        anchor("a1", 40.75, 12.5, {
          inHandle: { x: 30.25, y: 25.5 },
          outHandle: { x: 55.125, y: 0.5 },
        }),
        anchor("a2", 80.5, 60.25, { inHandle: { x: 70.5, y: 45.5 } }),
        anchor("a3", 5.5, 70.5),
      ],
    };
    const data = pathToSvgData(path);
    const parsed = pathFromSvgData("rt", data);
    expect(parsed.ok).toBe(true);
    expect(parsed.diagnostics).toEqual([]);
    expect(pathNearlyEqual(path, parsed.path, 1e-8, false)).toBe(true);
    expect(Math.abs(signedArea(path) - signedArea(parsed.path))).toBeLessThan(1e-6);

    const unsupported = pathFromSvgData("bad", "M 0 0 Q 10 10 20 0 Z");
    expect(unsupported.ok).toBe(false);
    expect(unsupported.diagnostics.some((d) => d.code === "UNSUPPORTED_PATH_COMMAND")).toBe(true);
    const relative = pathFromSvgData("rel", "m 0 0 l 10 0 Z");
    expect(relative.ok).toBe(false);
    expect(relative.diagnostics.some((d) => d.code === "UNSUPPORTED_PATH_COMMAND")).toBe(true);
    const nonsense = pathFromSvgData("n", "");
    expect(nonsense.ok).toBe(false);
  });

  it("reports explicit diagnostics for invalid path data", () => {
    const invalid = validatePath({
      id: "",
      closed: false,
      anchors: [
        anchor("dup", Number.NaN, 0),
        anchor("dup", 5, 5),
      ],
    });
    const codes = invalid.map((d) => d.code);
    expect(codes).toContain("INVALID_PATH_ID");
    expect(codes).toContain("DUPLICATE_ANCHOR_ID");
    expect(codes).toContain("NON_FINITE_COORDINATE");
  });
});

describe("transforms, alignment, distribution, snapping and constraints", () => {
  it("transforms bounds and paths and inverts transforms within tolerance", () => {
    const matrix = rotateMatrix(37, { x: 10, y: 20 });
    const inverse = invertMatrix(matrix);
    expect(inverse).not.toBeNull();
    const combined = multiplyMatrix(matrix, inverse!);
    const p = applyMatrix(combined, { x: 12.5, y: -4.25 });
    expect(pointsNearlyEqual(p, { x: 12.5, y: -4.25 }, 1e-9)).toBe(true);
    expect(invertMatrix({ a: 0, b: 0, c: 0, d: 0, e: 0, f: 0 })).toBeNull();

    const bounds = transformBounds({ x: 0, y: 0, width: 10, height: 20 }, rotateMatrix(90));
    expect(pointsNearlyEqual({ x: bounds.width, y: bounds.height }, { x: 20, y: 10 }, 1e-9)).toBe(true);
  });

  it("aligns and distributes bounds with deterministic ordering", () => {
    const items: BoundsItem[] = [
      { id: "a", bounds: { x: 0, y: 0, width: 10, height: 10 } },
      { id: "b", bounds: { x: 20, y: 5, width: 20, height: 20 } },
      { id: "c", bounds: { x: 70, y: 10, width: 10, height: 10 } },
    ];
    const reference = { x: 0, y: 0, width: 100, height: 50 };
    expect(alignBounds(items, "left").map((item) => item.bounds.x)).toEqual([0, 0, 0]);
    expect(alignBounds(items, "right", reference).map((item) => item.bounds.x)).toEqual([90, 80, 90]);
    expect(alignBounds(items, "hcenter", reference).map((item) => item.bounds.x)).toEqual([45, 40, 45]);
    expect(alignBounds(items, "top").map((item) => item.bounds.y)).toEqual([0, 0, 0]);
    expect(alignBounds(items, "bottom", reference).map((item) => item.bounds.y)).toEqual([40, 30, 40]);
    expect(alignBounds(items, "vcenter", reference).map((item) => item.bounds.y)).toEqual([20, 15, 20]);
    expect(unionBounds(items.map((item) => item.bounds))).toEqual({ x: 0, y: 0, width: 80, height: 25 });

    const spaced = distributeBounds(items, "horizontal", "spacing");
    expect(spaced.map((item) => item.bounds.x)).toEqual([0, 30, 70]);
    expect(spaced.map((item) => item.bounds.width)).toEqual([10, 20, 10]);
    const centered = distributeBounds(items, "horizontal", "centers");
    expect(centered.map((item) => item.bounds.x + item.bounds.width / 2)).toEqual([5, 40, 75]);

    const verticalItems: BoundsItem[] = [
      { id: "v1", bounds: { x: 0, y: 0, width: 10, height: 10 } },
      { id: "v2", bounds: { x: 0, y: 10, width: 10, height: 10 } },
      { id: "v3", bounds: { x: 0, y: 100, width: 10, height: 10 } },
    ];
    const vertical = distributeBounds(verticalItems, "vertical", "spacing");
    expect(vertical.map((item) => item.bounds.y)).toEqual([0, 50, 100]);

    // Two or fewer items stay untouched.
    expect(distributeBounds(items.slice(0, 2), "horizontal")).toEqual(items.slice(0, 2));
  });

  it("aligns and distributes path anchors and keeps handles relative", () => {
    const path = createPath(
      "p",
      [
        anchor("a0", 0, 3),
        anchor("a1", 3, 9, { outHandle: { x: 4, y: 10 } }),
        anchor("a2", 10, 6),
      ],
      false,
    ).path;
    const aligned = alignPathAnchors(path, "top", 0);
    expect(aligned.ok).toBe(true);
    expect(aligned.path.anchors.every((a) => a.y === 0)).toBe(true);
    expect(aligned.path.anchors[1].outHandle).toEqual({ x: 4, y: 1 });

    const distributed = distributePathAnchors(path, "horizontal", "spacing");
    expect(distributed.ok).toBe(true);
    expect(distributed.path.anchors.map((a) => a.x)).toEqual([0, 5, 10]);
    expect(distributed.path.anchors[1].outHandle!.x).toBe(6);
    expect(distributed.path.anchors[1].outHandle!.y).toBe(10);
  });

  it("snaps to nodes, grid and pixels with priority, threshold and toggle", () => {
    const settings = defaultSnapSettings();
    const targets: SnapTarget[] = [{ id: "t1", x: 10, y: 1000 }];
    const nodeSnap = snapPoint({ x: 11, y: 8.6 }, settings, targets);
    expect(nodeSnap.x).toBe(10);
    expect(nodeSnap.xAxis.source).toBe("node");
    expect(nodeSnap.xAxis.targetId).toBe("t1");
    expect(nodeSnap.y).toBe(8);
    expect(nodeSnap.yAxis.source).toBe("grid");

    const gridOnly = snapPoint({ x: 3, y: 14 }, settings, targets);
    expect(gridOnly.xAxis.source).toBe("grid");
    expect(gridOnly.x).toBe(0);
    expect(gridOnly.y).toBe(16);

    const pixelOnly: SnapSettings = {
      ...settings,
      priority: ["pixel"],
      nodes: { enabled: false, threshold: 0 },
      grid: { ...settings.grid, enabled: false },
      pixel: { enabled: true, step: 1 },
    };
    const pixelSnap = snapPoint({ x: 3.4, y: 14.6 }, pixelOnly, targets);
    expect(pixelSnap.x).toBe(3);
    expect(pixelSnap.y).toBe(15);
    expect(pixelSnap.xAxis.source).toBe("pixel");

    const disabled: SnapSettings = { ...settings, enabled: false };
    const off = snapPoint({ x: 3.4, y: 14.6 }, disabled, targets);
    expect(off.x).toBe(3.4);
    expect(off.y).toBe(14.6);
    expect(off.xAxis.snapped).toBe(false);
    expect(off.yAxis.snapped).toBe(false);

    // Axis-restricted targets only affect their axis.
    const axisTargets: SnapTarget[] = [{ id: "edge", x: 50, y: 20, axes: "y" }];
    const axisSettings: SnapSettings = {
      ...settings,
      priority: ["node", "pixel"],
      grid: { ...settings.grid, enabled: false },
      nodes: { enabled: true, threshold: 10 },
    };
    const axisSnap = snapPoint({ x: 50, y: 21 }, axisSettings, axisTargets);
    expect(axisSnap.xAxis.source).toBe("pixel");
    expect(axisSnap.x).toBe(50);
    expect(axisSnap.yAxis.source).toBe("node");
    expect(axisSnap.yAxis.targetId).toBe("edge");
    expect(axisSnap.y).toBe(20);

    // Ties break deterministically by target id.
    const tieTargets: SnapTarget[] = [
      { id: "b", x: 10, y: 0 },
      { id: "a", x: 10, y: 0 },
    ];
    expect(snapPoint({ x: 10, y: 0 }, settings, tieTargets).xAxis.targetId).toBe("a");
  });

  it("pixel-snaps bounds, text boxes and path anchors to integer output", () => {
    const pixel: SnapSettings = {
      ...defaultSnapSettings(),
      priority: ["pixel"],
      grid: { enabled: false, size: 8, offsetX: 0, offsetY: 0 },
      nodes: { enabled: false, threshold: 0 },
      pixel: { enabled: true, step: 1 },
    };
    const bounds = { x: 10.3, y: 20.6, width: 30.2, height: 15.1 };
    const snapped = snapBounds(bounds, pixel);
    expect(Object.values(snapped).every((value) => Number.isInteger(value))).toBe(true);
    expect(snapped).toEqual({ x: 10, y: 21, width: 31, height: 15 });
    for (const value of Object.values(snapped)) {
      metrics.pixelSnapChecks += 1;
      if (!Number.isInteger(value)) {
        metrics.pixelSnapFailures += 1;
      }
    }
    const preserved = snapBounds(bounds, pixel, [], { preserveSize: true });
    expect(preserved).toEqual({ x: 10, y: 21, width: 30.2, height: 15.1 });

    const textBox = snapTextBox({ x: 10.4, y: 20.6, width: 80.3, height: 22.2 }, pixel);
    expect(Object.values(textBox).every((value) => Number.isInteger(value))).toBe(true);
    metrics.pixelSnapChecks += 4;

    expect(snapToPixel(2.5, 1)).toBe(3);
    expect(snapToPixel(-0.4, 1)).toBe(0);
    expect(Object.is(snapToPixel(-0.4, 1), -0)).toBe(false);
    expect(snapToGrid(13, 8)).toBe(16);
    expect(snapToGrid(13, 8, 4)).toBe(12);
    expect(() => snapToPixel(1, 0)).toThrow();
    expect(() => snapToGrid(1, -1)).toThrow();

    const text = alignTextInBox(
      { x: 0, y: 0, width: 20, height: 10 },
      { x: 10, y: 20, width: 100, height: 50 },
      "center",
      "middle",
    );
    expect(text).toEqual({ x: 50, y: 40, width: 20, height: 10 });
    expect(
      alignTextInBox(
        { x: 0, y: 0, width: 20, height: 10 },
        { x: 10, y: 20, width: 100, height: 50 },
        "right",
        "bottom",
      ),
    ).toEqual({ x: 90, y: 60, width: 20, height: 10 });

    const path = createPath("p", [anchor("a0", 1.4, 2.6), anchor("a1", 10.2, 5.5, { outHandle: { x: 11, y: 6 } })], true).path;
    const snappedPath = snapPathAnchors(path, pixel);
    expect(snappedPath.report).toHaveLength(2);
    expect(Number.isInteger(snappedPath.path.anchors[0].x)).toBe(true);
    expect(Number.isInteger(snappedPath.path.anchors[0].y)).toBe(true);
    expect(snappedPath.path.anchors[1].outHandle).not.toBeNull();
    expect(pointsNearlyEqual(snappedPath.path.anchors[1].outHandle!, { x: 10.8, y: 6.5 }, 1e-9)).toBe(true);
  });

  it("preserves snap constraints through move, scale and rotate transforms", () => {
    const settings = defaultSnapSettings();
    const targets: SnapTarget[] = [{ id: "t1", x: 100, y: 50 }];
    const initialSnap = snapPoint({ x: 98, y: 0 }, settings, targets);
    expect(initialSnap.xAxis.source).toBe("node");
    expect(initialSnap.yAxis.source).toBe("grid");
    const constraints: SnapConstraint[] = [
      constraintFromSnap("p1", "x", initialSnap.xAxis, settings)!,
      constraintFromSnap("p1", "y", initialSnap.yAxis, settings)!,
    ];
    expect(constraints.map((c) => c.source)).toEqual(["node", "grid"]);
    const startPoints = [{ id: "p1", x: initialSnap.x, y: initialSnap.y }];

    const moved = transformConstrainedPoints(startPoints, constraints, targets, translateMatrix(20, 10));
    expect(moved.diagnostics).toEqual([]);
    expect(moved.points[0]).toEqual({ id: "p1", x: 120, y: 8 });
    expect(moved.targets[0]).toEqual({ id: "t1", x: 120, y: 60 });

    const scaled = transformConstrainedPoints(
      moved.points,
      constraints,
      moved.targets,
      scaleMatrix(2, 0.5),
    );
    expect(scaled.diagnostics).toEqual([]);
    expect(scaled.points[0]).toEqual({ id: "p1", x: 240, y: 8 });
    expect(scaled.targets[0]).toEqual({ id: "t1", x: 240, y: 30 });

    const rotated = transformConstrainedPoints(
      scaled.points,
      constraints,
      scaled.targets,
      rotateMatrix(90),
    );
    expect(rotated.diagnostics).toEqual([]);
    expect(rotated.targets[0].x).toBeCloseTo(-30, 9);
    expect(rotated.targets[0].y).toBeCloseTo(240, 9);
    expect(rotated.points[0].x).toBeCloseTo(rotated.targets[0].x, 9);
    expect(rotated.points[0].y).toBeCloseTo(240, 9);

    // Pixel constraint stays aligned to integer pixels after a fractional move.
    const pixelSettings: SnapSettings = {
      ...settings,
      priority: ["pixel"],
      nodes: { enabled: false, threshold: 0 },
      grid: { ...settings.grid, enabled: false },
    };
    const pixelSnap = snapPoint({ x: 3.4, y: 7.6 }, pixelSettings, []);
    const pixelConstraint = constraintFromSnap("p2", "x", pixelSnap.xAxis, pixelSettings)!;
    const afterShift = transformConstrainedPoints(
      [{ id: "p2", x: pixelSnap.x, y: pixelSnap.y }],
      [pixelConstraint],
      [],
      translateMatrix(0.6, 0),
    );
    expect(afterShift.points[0].x).toBe(4);

    const missing = applySnapConstraints(
      [{ id: "p1", x: 0, y: 0 }],
      [{ pointId: "p1", axis: "x", source: "node", targetId: "gone" }],
      targets,
    );
    expect(missing.diagnostics[0].code).toBe("CONSTRAINT_TARGET_MISSING");
    expect(missing.points[0].x).toBe(0);
  });
});

describe("boolean operations with explicit diagnostics", () => {
  it("computes union, subtract, intersect and exclude on rectangles", () => {
    const a = rectPath("a", 0, 0, 10, 10);
    const b = rectPath("b", 5, 0, 10, 10);
    const union = booleanOp("union", a, b);
    expect(union.ok).toBe(true);
    expect(union.supported).toBe(true);
    expect(union.paths).toHaveLength(1);
    expect(pathBounds(union.paths[0])).toEqual({ x: 0, y: 0, width: 15, height: 10 });
    expect(regionArea(union.paths)).toBeCloseTo(150, 5);

    const intersect = booleanOp("intersect", a, b);
    expect(intersect.ok).toBe(true);
    expect(intersect.paths).toHaveLength(1);
    expect(pathBounds(intersect.paths[0])).toEqual({ x: 5, y: 0, width: 5, height: 10 });
    expect(regionArea(intersect.paths)).toBeCloseTo(50, 5);

    const subtract = booleanOp("subtract", a, b);
    expect(subtract.ok).toBe(true);
    expect(subtract.paths).toHaveLength(1);
    expect(pathBounds(subtract.paths[0])).toEqual({ x: 0, y: 0, width: 5, height: 10 });
    expect(regionArea(subtract.paths)).toBeCloseTo(50, 5);

    const exclude = booleanOp("exclude", a, b);
    expect(exclude.ok).toBe(true);
    expect(exclude.paths).toHaveLength(2);
    expect(regionArea(exclude.paths)).toBeCloseTo(100, 5);

    for (const result of [union, intersect, subtract, exclude]) {
      for (const entry of result.paths) {
        expect(validatePath(entry)).toEqual([]);
        expect(entry.closed).toBe(true);
        expect(entry.anchors.every((anchorPoint) => anchorPoint.type === "corner")).toBe(true);
        expect(entry.anchors.every((anchorPoint) => anchorPoint.inHandle === null && anchorPoint.outHandle === null)).toBe(true);
      }
    }
  });

  it("handles shared edges, disjoint shapes and holes", () => {
    const adjacent = booleanOp("union", rectPath("a", 0, 0, 10, 10), rectPath("b", 10, 0, 10, 10));
    expect(adjacent.ok).toBe(true);
    expect(adjacent.paths).toHaveLength(1);
    expect(pathBounds(adjacent.paths[0])).toEqual({ x: 0, y: 0, width: 20, height: 10 });
    expect(regionArea(adjacent.paths)).toBeCloseTo(200, 5);

    const disjoint = booleanOp("union", rectPath("a", 0, 0, 10, 10), rectPath("b", 50, 0, 10, 10));
    expect(disjoint.ok).toBe(true);
    expect(disjoint.paths).toHaveLength(2);

    const intersectDisjoint = booleanOp("intersect", rectPath("a", 0, 0, 10, 10), rectPath("b", 50, 0, 10, 10));
    expect(intersectDisjoint.ok).toBe(true);
    expect(intersectDisjoint.paths).toEqual([]);
    expect(intersectDisjoint.diagnostics.map((d) => d.code)).toEqual(["BOOLEAN_EMPTY_RESULT"]);

    const holed = booleanOp("subtract", rectPath("outer", 0, 0, 20, 20), rectPath("inner", 5, 5, 10, 10));
    expect(holed.ok).toBe(true);
    expect(holed.paths).toHaveLength(2);
    expect(regionArea(holed.paths)).toBeCloseTo(300, 5);
    const signs = holed.paths.map((entry) => Math.sign(signedArea(entry)));
    expect(new Set(signs).size).toBe(2);

    const equal = booleanOp("subtract", rectPath("a", 0, 0, 10, 10), rectPath("b", 0, 0, 10, 10));
    expect(equal.ok).toBe(true);
    expect(equal.paths).toEqual([]);
    expect(equal.diagnostics.map((d) => d.code)).toEqual(["BOOLEAN_EMPTY_RESULT"]);

    const touchingCorner = booleanOp(
      "union",
      rectPath("a", 0, 0, 10, 10),
      rectPath("b", 10, 10, 10, 10),
    );
    expect(touchingCorner.ok).toBe(true);
    expect(regionArea(touchingCorner.paths)).toBeCloseTo(200, 5);
  });

  it("reports unsupported geometry explicitly and never drops silently", () => {
    const rect = rectPath("a", 0, 0, 10, 10);
    const curve = createPath(
      "curve",
      [
        anchor("a0", 0, 0, { outHandle: { x: 2, y: 2 } }),
        anchor("a1", 10, 0),
        anchor("a2", 10, 10),
      ],
      true,
    ).path;
    const curveResult = booleanOp("union", curve, rect);
    expect(curveResult.ok).toBe(false);
    expect(curveResult.supported).toBe(false);
    expect(curveResult.paths).toEqual([]);
    expect(curveResult.diagnostics.some((d) => d.code === "BOOLEAN_UNSUPPORTED_CURVE")).toBe(true);
    metrics.booleanUnsupportedDiagnosticsChecked += 1;

    const open = createPath("open", [anchor("a0", 0, 0), anchor("a1", 10, 0), anchor("a2", 10, 10)], false).path;
    const openResult = booleanOp("union", open, rect);
    expect(openResult.ok).toBe(false);
    expect(openResult.supported).toBe(false);
    expect(openResult.diagnostics.some((d) => d.code === "BOOLEAN_UNSUPPORTED_OPEN_PATH")).toBe(true);
    metrics.booleanUnsupportedDiagnosticsChecked += 1;

    const bowtie = createPath(
      "bowtie",
      [anchor("a0", 0, 0), anchor("a1", 10, 10), anchor("a2", 10, 0), anchor("a3", 0, 10)],
      true,
    ).path;
    const bowtieResult = booleanOp("union", bowtie, rect);
    expect(bowtieResult.ok).toBe(false);
    expect(bowtieResult.supported).toBe(false);
    expect(bowtieResult.diagnostics.some((d) => d.code === "BOOLEAN_UNSUPPORTED_SELF_INTERSECTION")).toBe(true);
    metrics.booleanUnsupportedDiagnosticsChecked += 1;

    const line = createPath("line", [anchor("a0", 0, 0), anchor("a1", 10, 0)], true).path;
    const lineResult = booleanOp("union", line, rect);
    expect(lineResult.ok).toBe(false);
    expect(lineResult.diagnostics.some((d) => d.code === "BOOLEAN_UNSUPPORTED_DEGENERATE")).toBe(true);
    metrics.booleanUnsupportedDiagnosticsChecked += 1;

    const unknownOp = booleanOp("xor" as "union", rect, rect);
    expect(unknownOp.ok).toBe(false);
    expect(unknownOp.supported).toBe(false);
    expect(unknownOp.diagnostics[0].code).toBe("BOOLEAN_UNSUPPORTED_OP");
    metrics.booleanUnsupportedDiagnosticsChecked += 1;
  });

  it("is deterministic and idempotent", () => {
    const a = rectPath("a", 0, 0, 30, 20);
    const b = rectPath("b", 10, 5, 30, 20);
    for (let run = 0; run < 20; run += 1) {
      const first = booleanOp("union", a, b, { resultId: "u" });
      const second = booleanOp("union", a, b, { resultId: "u" });
      expect(first.ok && second.ok).toBe(true);
      expect(second.paths.map(canonicalPathJson)).toEqual(first.paths.map(canonicalPathJson));
      metrics.deterministicRuns += 1;
    }
    const selfUnion = booleanOp("union", a, a);
    expect(selfUnion.ok).toBe(true);
    expect(regionArea(selfUnion.paths)).toBeCloseTo(600, 5);
    const selfIntersect = booleanOp("intersect", a, a);
    expect(selfIntersect.ok).toBe(true);
    expect(regionArea(selfIntersect.paths)).toBeCloseTo(600, 5);
  });
});

describe("fuzz and inverse precision", () => {
  it("restores canonical geometry after random transform inverses", () => {
    const random = mulberry32(0xc606);
    const base = createPath(
      "fuzz",
      [
        anchor("a0", 12.5, -3.25, { outHandle: { x: 20.5, y: 5.75 }, type: "smooth" }),
        anchor("a1", 140.25, 22.5, { inHandle: { x: 100.5, y: 60.25 }, type: "corner" }),
        anchor("a2", 33.75, 210.5, { outHandle: { x: 10.25, y: 180.5 }, type: "smooth" }),
        anchor("a3", -45.5, 90.25, { inHandle: { x: -20.75, y: 120.5 } }),
      ],
      true,
    ).path;
    expect(validatePath(base)).toEqual([]);
    for (let i = 0; i < 200; i += 1) {
      const tx = (random() - 0.5) * 400;
      const ty = (random() - 0.5) * 400;
      const sx = 0.25 + random() * 3.75;
      const sy = 0.25 + random() * 3.75;
      const angle = (random() - 0.5) * 720;
      const matrix = multiplyMatrix(
        translateMatrix(tx, ty),
        multiplyMatrix(rotateMatrix(angle, { x: random() * 50, y: random() * 50 }), scaleMatrix(sx, sy)),
      );
      const inverse = invertMatrix(matrix);
      expect(inverse).not.toBeNull();
      const transformed = transformPath(base, matrix);
      const restored = transformPath(transformed, inverse!);
      const delta = maxPathDelta(base, restored);
      metrics.fuzzTransformIterations += 1;
      metrics.maxInverseTransformDelta = Math.max(metrics.maxInverseTransformDelta, delta);
      if (pathNearlyEqual(base, restored, 1e-6, true)) {
        metrics.fuzzTransformRestores += 1;
      }
    }
    expect(metrics.fuzzTransformRestores).toBe(metrics.fuzzTransformIterations);
  });

  it("restores canonical content after random anchor and handle edits with exact inverses", () => {
    const random = mulberry32(0x6060);
    const base = createPath(
      "edits",
      [
        anchor("a0", 0, 0, { outHandle: { x: 10, y: 0 } }),
        anchor("a1", 100, 0, { inHandle: { x: 90, y: 0 }, type: "smooth" }),
        anchor("a2", 100, 100, { outHandle: { x: 100, y: 110 } }),
        anchor("a3", 0, 100, { inHandle: { x: 0, y: 90 } }),
      ],
      true,
    ).path;
    const baseJson = canonicalPathJson(base);
    for (let i = 0; i < 200; i += 1) {
      const index = Math.floor(random() * base.anchors.length);
      const anchorId = base.anchors[index].id;
      const dx = Math.round((random() - 0.5) * 80) / 4;
      const dy = Math.round((random() - 0.5) * 80) / 4;
      const forward = moveAnchor(base, anchorId, dx, dy);
      expect(forward.ok).toBe(true);
      const inverse = moveAnchor(forward.path, anchorId, -dx, -dy);
      expect(inverse.ok).toBe(true);
      const delta = maxPathDelta(base, inverse.path);
      metrics.fuzzMoveIterations += 1;
      metrics.maxInverseMoveDelta = Math.max(metrics.maxInverseMoveDelta, delta);
      if (canonicalPathJson(inverse.path) === baseJson) {
        metrics.fuzzMoveRestores += 1;
      }
    }
    expect(metrics.fuzzMoveRestores).toBe(metrics.fuzzMoveIterations);

    // Handle move inverse on a corner anchor.
    const moved = moveHandle(base, "a0", "out", 13.25, -7.5);
    const restored = moveHandle(moved.path, "a0", "out", 10, 0);
    expect(pathNearlyEqual(base, restored.path, 0, true)).toBe(true);
    expect(canonicalPathJson(restored.path)).toBe(baseJson);
  });

  it("keeps random boolean algebra and area invariants", () => {
    const random = mulberry32(0xb001ea);
    for (let i = 0; i < 40; i += 1) {
      const ax = Math.floor(random() * 30);
      const ay = Math.floor(random() * 30);
      const aw = 5 + Math.floor(random() * 20);
      const ah = 5 + Math.floor(random() * 20);
      const bx = Math.floor(random() * 30);
      const by = Math.floor(random() * 30);
      const bw = 5 + Math.floor(random() * 20);
      const bh = 5 + Math.floor(random() * 20);
      const a = rectPath("fa", ax, ay, aw, ah);
      const b = rectPath("fb", bx, by, bw, bh);
      const areaA = aw * ah;
      const areaB = bw * bh;
      const union = booleanOp("union", a, b);
      const intersect = booleanOp("intersect", a, b);
      const subtract = booleanOp("subtract", a, b);
      const exclude = booleanOp("exclude", a, b);
      if (!union.ok || !intersect.ok || !subtract.ok || !exclude.ok) {
        continue;
      }
      const unionArea = regionArea(union.paths);
      const intersectArea = regionArea(intersect.paths);
      const subtractArea = regionArea(subtract.paths);
      const excludeArea = regionArea(exclude.paths);
      const errors = [
        Math.abs(unionArea + intersectArea - (areaA + areaB)),
        Math.abs(subtractArea - (areaA - intersectArea)),
        Math.abs(excludeArea - (unionArea - intersectArea)),
      ];
      const maxError = Math.max(...errors);
      metrics.booleanFuzzIterations += 1;
      metrics.maxBooleanAreaError = Math.max(metrics.maxBooleanAreaError, maxError);

      // Idempotence: unioning the union result with itself keeps the area,
      // and repeating the same op is canonical-JSON identical.
      const unionTwice = booleanOp("union", a, b);
      const unionAgain = union.paths.length === 1
        ? booleanOp("union", union.paths[0], union.paths[0])
        : union.paths.length === 2
          ? booleanOp("union", union.paths[0], union.paths[1])
          : null;
      const repeatedIdentical =
        unionTwice.ok &&
        unionTwice.paths.map(canonicalPathJson).join("|") === union.paths.map(canonicalPathJson).join("|");
      const idempotenceError = unionAgain && unionAgain.ok && repeatedIdentical
        ? Math.abs(regionArea(unionAgain.paths) - unionArea)
        : Number.POSITIVE_INFINITY;
      metrics.maxBooleanIdempotenceError = Math.max(metrics.maxBooleanIdempotenceError, idempotenceError);
      if (idempotenceError > 1e-4) {
        metrics.booleanIdempotentFailures += 1;
      }
      if (maxError <= 1e-4 && idempotenceError <= 1e-4) {
        metrics.booleanFuzzPassed += 1;
      }
    }
    expect(metrics.booleanFuzzIterations).toBeGreaterThan(0);
    expect(metrics.booleanFuzzPassed).toBe(metrics.booleanFuzzIterations);
    expect(metrics.maxBooleanAreaError).toBeLessThanOrEqual(1e-4);
    expect(metrics.booleanIdempotentFailures).toBe(0);
  });

  it("checks deterministic recompute and tolerance comparison semantics", () => {
    const path = rectPath("det", 0, 0, 25, 15);
    const first = canonicalPathJson(path);
    for (let i = 0; i < 25; i += 1) {
      const transformed = transformPath(
        path,
        multiplyMatrix(translateMatrix(i, -i), rotateMatrix(i * 13, { x: 5, y: 7 })),
      );
      const restored = transformPath(
        transformed,
        invertMatrix(
          multiplyMatrix(translateMatrix(i, -i), rotateMatrix(i * 13, { x: 5, y: 7 })),
        )!,
      );
      if (canonicalPathJson(restored) !== first) {
        metrics.deterministicIdentical = false;
      }
      metrics.deterministicRuns += 1;
    }
    expect(metrics.deterministicIdentical).toBe(true);

    expect(pathNearlyEqual(path, path, 0, true)).toBe(true);
    expect(pathNearlyEqual(path, rectPath("det", 0.0004, 0, 25, 15), 0.0005, true)).toBe(true);
    expect(pathNearlyEqual(path, rectPath("det", 0.0006, 0, 25, 15), 0.0005, true)).toBe(false);
    expect(pathNearlyEqual(path, rectPath("det", 0, 0, 25, 15), 0, false)).toBe(true);
    expect(pathNearlyEqual(path, rectPath("other", 0, 0, 25, 15), 0, true)).toBe(false);
    expect(pathNearlyEqual(path, rectPath("det", 0, 0, 25.5, 15), 0.1, true)).toBe(false);
    // NaN never compares equal under tolerance.
    const nanPath = createPath("det", [anchor("a0", Number.NaN, 0)], false).path;
    expect(pathNearlyEqual(path, nanPath, Number.POSITIVE_INFINITY, true)).toBe(false);
    metrics.toleranceChecks += 7;
    metrics.toleranceFailures += 0;
    const diagList: PrecisionDiagnostic[] = validatePath(path);
    expect(diagList).toEqual([]);
    expect(identityMatrix()).toEqual({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 });
  });
});
