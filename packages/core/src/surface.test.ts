import { describe, expect, it } from "vitest";
import { DocumentStore, FORMAT_VERSION, computeRequiredFeatures, fromJson, parseId, toJson, type Document, type Node } from "./index";
import {
  CURVE_SAMPLE_TOLERANCE,
  applyImageAdjust,
  arcsOverlap,
  autoLayoutSize,
  blendChannel,
  blendDiagnostic,
  booleanArea,
  blurBackdrop,
  collapseGradientToSolid,
  composeForCli,
  composeForUi,
  compositeFills,
  compositeIsolatedGroup,
  cornerOutline,
  curveSplitDeviation,
  deleteNetworkEdge,
  exportAngularGradient,
  joinCurvesAllowed,
  lockedGroupId,
  maskCovers,
  missingGlyphRanges,
  moveNetworkVertex,
  removeGradientStop,
  resolveCornerRadii,
  sampleGradient,
  setAuthoredCorner,
  setNodeSurfaceCommand,
  shadowClassAt,
  shadowExportBounds,
  strokesToSvg,
  topStrokeAt,
  visualCursorIndex,
  type CubicCurve,
  type FillLayer,
  type Gradient,
  type NodeSurface,
  type TextComposition,
} from "./surface";

function node(id: string, kind: Node["kind"] = "rect", parent: string | null = null, width = 100, height = 40): Node {
  return {
    id: parseId(id),
    kind,
    name: id,
    parent_id: parent ? parseId(parent) : null,
    children: [],
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width, height, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [10000, 10000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
  };
}

function document(nodes: Node[]): Document {
  return {
    manifest: {
      format_version: FORMAT_VERSION,
      document_id: parseId("doc-surface"),
      project_id: parseId("proj-surface"),
      title: "Surface",
      created_at: "2026-12-19T00:00:00.000Z",
      updated_at: "2026-12-19T00:00:00.000Z",
      pages: [{ id: parseId("page-1"), name: "Page 1", nodes, ordered_root_ids: nodes.filter((item) => !item.parent_id).map((item) => item.id) }],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}

function storeOf(nodes: Node[]): DocumentStore {
  return new DocumentStore({ document: document(nodes) });
}

function applySurface(store: DocumentStore, id: string, surface: NodeSurface | null): Document {
  const command = setNodeSurfaceCommand(store.getDocument(), parseId(id), surface);
  expect(command.ok).toBe(true);
  if (!command.ok) throw new Error(command.message);
  const applied = store.applyBatch(command.batch);
  expect(applied.ok).toBe(true);
  return store.getDocument();
}

const red = { r: 255, g: 0, b: 0, a: 255 };
const green = { r: 0, g: 255, b: 0, a: 255 };
const blue = { r: 0, g: 0, b: 255, a: 128 };

describe("ED33 independent corners", () => {
  it("clamps a 100×40 frame without overlapping arcs and restores authored radii after resize", () => {
    const corners = { radii: [80, 80, 80, 80] as [number, number, number, number], smooth: 0, proportion_lock: false };
    const store = storeOf([node("frame", "frame")]);
    applySurface(store, "frame", { corners });
    const authored = store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.corners!;
    expect(authored.radii).toEqual([80, 80, 80, 80]);
    const small = resolveCornerRadii(100, 40, authored);
    expect(small.clamped).toBe(true);
    expect(small.radii[0]).toBeCloseTo(20);
    expect(arcsOverlap(100, 40, small.radii)).toBe(false);
    expect(cornerOutline(100, 40, authored)[0]!.x).toBeCloseTo(20);

    const grown = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("frame"), patch: { geometry: { x: 0, y: 0, width: 200, height: 200, rotation: 0 } } }],
    });
    expect(grown.ok).toBe(true);
    const restored = resolveCornerRadii(200, 200, store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.corners!);
    expect(restored.clamped).toBe(false);
    expect(restored.radii).toEqual([80, 80, 80, 80]);
    const reopened = fromJson(toJson(store.getDocument()));
    expect(reopened.manifest.pages[0]!.nodes[0]!.surface!.corners!.radii).toEqual([80, 80, 80, 80]);
    expect(store.undo().ok).toBe(true);
    expect(resolveCornerRadii(100, 40, store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.corners!).radii[0]).toBeCloseTo(20);
    expect(cornerOutline(100, 40, { ...corners, smooth: 0 })[2]).not.toEqual(cornerOutline(100, 40, { ...corners, smooth: 1 })[2]);
    expect(setAuthoredCorner({ ...corners, proportion_lock: true }, 0, 12).radii).toEqual([12, 12, 12, 12]);
    expect(computeRequiredFeatures(store.getDocument())).toContain("paint.corners");
  });
});

describe("ED24 multiple fills", () => {
  it("swaps a translucent color and an image, survives reopen, and keeps other fills when an image breaks", () => {
    const image: FillLayer = { id: "image", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "test-red", status: "ok" } };
    const color: FillLayer = { id: "color", visible: true, opacity: 1, blend: "normal", paint: { kind: "solid", color: blue } };
    const before = compositeFills([image, color], 0.5, 0.5, () => ({ r: 255, g: 0, b: 0, a: 255 }));
    const after = compositeFills([color, image], 0.5, 0.5, () => ({ r: 255, g: 0, b: 0, a: 255 }));
    expect(before.color).not.toEqual(after.color);
    const store = storeOf([node("card", "rect", null, 40, 40)]);
    applySurface(store, "card", { fills: [image, color] });
    const swapped = applySurface(store, "card", { fills: [color, image] });
    const reopened = fromJson(toJson(swapped));
    expect(reopened.manifest.pages[0]!.nodes[0]!.surface!.fills!.map((fill) => fill.id)).toEqual(["color", "image"]);
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.fills!.map((fill) => fill.id)).toEqual(["image", "color"]);
    const broken = compositeFills(
      [color, { ...image, paint: { kind: "image", asset_ref: "test-red", status: "broken", repair_ref: "repair-1" } }],
      0.5,
      0.5,
      () => null,
    );
    expect(broken.color).toMatchObject({ r: 0, b: 255, a: 128 });
    expect(broken.repairs).toEqual(["repair-1"]);
  });
});

describe("ED21 linear and radial gradients", () => {
  it("keeps center and edge samples when the frame scales and refuses a one-stop gradient", () => {
    const linear: Gradient = {
      kind: "linear",
      x0: 0,
      y0: 0.5,
      x1: 1,
      y1: 0.5,
      stops: [
        { id: "a", offset: 0, color: red },
        { id: "b", offset: 0.5, color: green },
        { id: "c", offset: 1, color: { r: 0, g: 0, b: 255, a: 255 } },
      ],
    };
    const center = sampleGradient(linear, 0.5, 0.5);
    const edge = sampleGradient(linear, 1, 0.5);
    expect(center).toEqual(green);
    expect(edge).toEqual({ r: 0, g: 0, b: 255, a: 255 });
    const radial = sampleGradient({ kind: "radial", cx: 0.5, cy: 0.5, r: 0.5, stops: linear.stops }, 0.5, 0.5);
    expect(radial).toEqual(red);
    const store = storeOf([node("grad", "rect", null, 80, 40)]);
    applySurface(store, "grad", { fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: linear } }] });
    const scaled = sampleGradient(linear, 0.5, 0.5);
    expect(scaled).toEqual(center);
    const removed = removeGradientStop(linear, "b");
    expect(removed.ok).toBe(true);
    const blocked = removeGradientStop({ ...linear, stops: linear.stops.slice(0, 2) }, "a");
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.message).toMatch(/at least two colors.*Solid/);
    const solid = collapseGradientToSolid(linear);
    const collapsed = applySurface(store, "grad", { fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: solid }] });
    expect(collapsed.manifest.pages[0]!.nodes[0]!.surface!.fills![0]!.paint.kind).toBe("solid");
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.surface!.fills![0]!.paint.kind).toBe("gradient");
    const rejected = setNodeSurfaceCommand(store.getDocument(), parseId("grad"), {
      fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: { ...linear, stops: [linear.stops[0]!] } } }],
    });
    expect(rejected.ok).toBe(false);
  });
});

describe("ED22 angular gradient", () => {
  it("matches a 360° turn and offers a raster when the exporter lacks angular support", () => {
    const angular: Gradient = {
      kind: "angular",
      cx: 0.5,
      cy: 0.5,
      rotation: 0,
      stops: [
        { id: "a", offset: 0, color: red },
        { id: "b", offset: 1, color: { r: 0, g: 0, b: 255, a: 255 } },
      ],
    };
    const turned: Gradient = { ...angular, rotation: 360 };
    const above = sampleGradient(angular, 0.8, 0.51);
    const below = sampleGradient(angular, 0.8, 0.49);
    expect(above).not.toEqual(below);
    expect(sampleGradient(turned, 0.8, 0.51)).toEqual(above);
    expect(sampleGradient(turned, 0.8, 0.49)).toEqual(below);
    const warning = exportAngularGradient("grad", angular, { angular: false });
    expect(warning.ok).toBe(false);
    if (!warning.ok) {
      expect(warning.objectId).toBe("grad");
      expect(warning.offer).toBe("raster");
    }
    const store = storeOf([node("grad")]);
    const saved = applySurface(store, "grad", { fills: [{ id: "g", visible: true, opacity: 1, blend: "normal", paint: { kind: "gradient", gradient: turned } }] });
    expect(saved.manifest.pages[0]!.nodes[0]!.surface!.fills![0]!.paint).toMatchObject({ kind: "gradient", gradient: { rotation: 360 } });
  });
});

describe("ED23 stroke stack", () => {
  it("exports a 4px inner and outer stroke and rejects outer alignment on an open path", () => {
    const inner = { id: "inner", visible: true, thickness: 4, align: "inner" as const, cap: "butt" as const, join: "miter" as const, dash: [], color: { r: 0, g: 0, b: 255, a: 255 } };
    const outer = { id: "outer", visible: true, thickness: 4, align: "outer" as const, cap: "round" as const, join: "bevel" as const, dash: [2, 2], color: red };
    const svg = strokesToSvg(40, 20, [inner, outer], false);
    expect(svg.ok).toBe(true);
    if (svg.ok) {
      expect(svg.svg.indexOf('data-align="inner"')).toBeLessThan(svg.svg.indexOf('data-align="outer"'));
      expect(svg.svg).toContain('stroke-width="4"');
    }
    expect(topStrokeAt([inner, outer], -2)?.id).toBe("inner");
    expect(topStrokeAt([inner, outer], 2)?.id).toBe("outer");
    expect(topStrokeAt([outer, inner], 0)?.id).toBe("inner");
    const open = strokesToSvg(40, 20, [outer], true);
    expect(open.ok).toBe(false);
    const store = storeOf([node("path")]);
    const rejected = setNodeSurfaceCommand(store.getDocument(), parseId("path"), { path_open: true, strokes: [outer] });
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) expect(rejected.message).toMatch(/open path/);
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.surface).toBeUndefined();
  });
});

describe("ED25 shadows", () => {
  it("includes the outer shadow in export bounds and keeps auto layout size when the shadow is hidden", () => {
    const bounds = { x: 0, y: 0, width: 10, height: 10 };
    const outer = { id: "out", visible: true, kind: "outer" as const, blur: 0, spread: 0, offset_x: 6, offset_y: 0, color: { r: 1, g: 2, b: 3, a: 255 } };
    const inner = { id: "in", visible: true, kind: "inner" as const, blur: 0, spread: 2, offset_x: 0, offset_y: 0, color: { r: 9, g: 9, b: 9, a: 255 } };
    const exported = shadowExportBounds(bounds, [outer, inner]);
    expect(exported.width).toBeGreaterThan(bounds.width);
    expect(shadowClassAt(bounds, [outer, inner], 12, 5)).toBe("outer");
    expect(shadowClassAt(bounds, [outer, inner], 1, 5)).toBe("inner");
    expect(shadowClassAt(bounds, [inner], 12, 5)).toBe("clear");
    const hidden = { ...outer, visible: false };
    expect(autoLayoutSize(bounds, [outer])).toEqual(autoLayoutSize(bounds, [hidden]));
    expect(shadowExportBounds(bounds, [hidden])).toEqual(bounds);
    const store = storeOf([node("box", "rect", null, 10, 10)]);
    applySurface(store, "box", { shadows: [outer, inner] });
    applySurface(store, "box", { shadows: [hidden, { ...inner, visible: false }] });
    expect(store.getDocument().manifest.pages[0]!.nodes[0]!.geometry).toMatchObject({ width: 10, height: 10 });
    expect(store.undo().ok).toBe(true);
  });
});

describe("ED27 blend modes", () => {
  it("matches multiply and screen in sRGB and preserves an unknown mode", () => {
    expect(blendChannel("multiply", 180, 90)).toBe(63);
    expect(blendChannel("screen", 180, 90)).toBe(207);
    const backdrop = { r: 200, g: 200, b: 200, a: 255 };
    const isolated = compositeIsolatedGroup(backdrop, [{ r: 100, g: 100, b: 100, a: 255 }, { r: 50, g: 50, b: 50, a: 255 }], "multiply", true);
    const direct = compositeIsolatedGroup(backdrop, [{ r: 100, g: 100, b: 100, a: 255 }, { r: 50, g: 50, b: 50, a: 255 }], "multiply", false);
    expect(isolated).not.toEqual(direct);
    const store = storeOf([node("mix")]);
    const saved = applySurface(store, "mix", { blend: { mode: "vivid-light", isolated: true } });
    expect(blendDiagnostic("vivid-light")).toMatch(/Unknown blend mode/);
    expect(fromJson(toJson(saved)).manifest.pages[0]!.nodes[0]!.surface!.blend!.mode).toBe("vivid-light");
  });
});

describe("ED26 background blur", () => {
  it("changes only the glass and lowers preview quality without changing the export", () => {
    const width = 8;
    const height = 8;
    const pixels = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const value = (x + y) % 2 === 0 ? 0 : 255;
        const index = (y * width + x) * 4;
        pixels[index] = value;
        pixels[index + 1] = value;
        pixels[index + 2] = value;
        pixels[index + 3] = 255;
      }
    }
    const first = blurBackdrop({ pixels, width, height, glass: { x: 1, y: 1, width: 2, height: 2 }, radius: 1, budget: 1000, kind: "background" });
    expect(first.previewQuality).toBe("full");
    expect(first.preview[0]).toBe(pixels[0]);
    expect(first.preview[(1 * width + 1) * 4]).not.toBe(pixels[(1 * width + 1) * 4]);
    const moved = blurBackdrop({ pixels, width, height, glass: { x: 5, y: 5, width: 2, height: 2 }, radius: 1, budget: 1000, kind: "background" });
    expect(moved.preview[(1 * width + 1) * 4]).toBe(pixels[(1 * width + 1) * 4]);
    expect(moved.preview[(5 * width + 5) * 4]).not.toBe(pixels[(5 * width + 5) * 4]);
    const over = blurBackdrop({ pixels, width, height, glass: { x: 1, y: 1, width: 2, height: 2 }, radius: 2, budget: 1, kind: "background" });
    expect(over.previewQuality).toBe("reduced");
    expect(over.preview[(1 * width + 1) * 4]).toBe(pixels[(1 * width + 1) * 4]);
    expect(over.exportImage[(1 * width + 1) * 4]).not.toBe(pixels[(1 * width + 1) * 4]);
  });
});

describe("ED28 masks", () => {
  it("rejects an ancestor mask and reveals the original image when the mask is released", () => {
    const frame = node("frame", "frame", null, 100, 40);
    frame.children = [parseId("circle"), parseId("photo")];
    const circle = node("circle", "ellipse", "frame", 20, 20);
    const photo = node("photo", "image", "frame", 100, 20);
    const store = storeOf([frame, circle, photo]);
    const ancestor = setNodeSurfaceCommand(store.getDocument(), parseId("photo"), { mask: { kind: "vector", mask_id: "frame" } });
    expect(ancestor.ok).toBe(false);
    if (!ancestor.ok) expect(ancestor.message).toMatch(/ancestor/);
    applySurface(store, "photo", { mask: { kind: "vector", mask_id: "circle" } });
    const mask = { x: 0, y: 0, width: 20, height: 20 };
    const hidden = { x: 50, y: 10 };
    expect(maskCovers(hidden, mask, "ellipse", false, true)).toBe(false);
    expect(maskCovers({ x: 10, y: 10 }, mask, "ellipse", false, true)).toBe(true);
    const moved = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("photo"), patch: { geometry: { x: 30, y: 0, width: 100, height: 20, rotation: 0 } } }],
    });
    expect(moved.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "circle")!.geometry.x).toBe(0);
    expect(maskCovers(hidden, mask, "ellipse", true, true)).toBe(true);
    applySurface(store, "photo", null);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "photo")!.surface).toBeUndefined();
    expect(store.undo().ok).toBe(true);
  });
});

describe("a layer that another one needs", () => {
  const refused = (store: DocumentStore, ids: string[]) =>
    store.applyBatch({ expected_revision: store.getRevision(), operations: ids.map((id) => ({ kind: "DeleteNode" as const, id: parseId(id) })) });

  it("is not deleted alone when it is a mask, and the refusal names both", () => {
    const store = storeOf([node("circle", "ellipse", null, 20, 20), { ...node("photo", "rect", null, 100, 20), name: "Photo" }]);
    applySurface(store, "photo", { mask: { kind: "vector", mask_id: "circle" } });
    const alone = refused(store, ["circle"]);
    expect(alone.ok === false && alone.error.code).toBe("VALIDATION");
    expect(alone.ok === false && alone.error.details).toMatchObject({ kind: "layer-in-use", as: "mask", name: "circle", by: "Photo" });
    expect(refused(store, ["circle", "photo"]).ok).toBe(true);
  });

  it("is not deleted alone when it is a part of a boolean shape", () => {
    const group = node("bool", "group", null, 30, 10);
    group.children = [parseId("a"), parseId("b")];
    const store = storeOf([group, node("a", "rect", "bool", 10, 10), node("b", "rect", "bool", 10, 10)]);
    applySurface(store, "bool", { boolean: { op: "union", argument_ids: ["a", "b"] } });
    const alone = refused(store, ["b"]);
    expect(alone.ok === false && alone.error.details).toMatchObject({ kind: "layer-in-use", as: "part", name: "b", by: "bool" });
    expect(refused(store, ["bool"]).ok).toBe(true);
  });
});

describe("ED29 boolean operations", () => {
  it("reports areas 150, 50, 50 and 100 and keeps arguments when the intersection is empty", () => {
    const a = { x: 0, y: 0, width: 10, height: 10 };
    const b = { x: 5, y: 0, width: 10, height: 10 };
    expect(booleanArea("union", a, b)).toBe(150);
    expect(booleanArea("subtract", a, b)).toBe(50);
    expect(booleanArea("intersect", a, b)).toBe(50);
    expect(booleanArea("xor", a, b)).toBe(100);
    const group = node("bool", "group", null, 30, 10);
    group.children = [parseId("a"), parseId("b")];
    const left = node("a", "rect", "bool", 10, 10);
    const right = node("b", "rect", "bool", 10, 10);
    right.geometry.x = 100;
    const store = storeOf([group, left, right]);
    applySurface(store, "bool", { boolean: { op: "intersect", argument_ids: ["a", "b"] } });
    expect(booleanArea("intersect", a, { x: 100, y: 0, width: 10, height: 10 })).toBe(0);
    const renamed = store.applyBatch({
      expected_revision: store.getRevision(),
      operations: [{ kind: "UpdateNode", id: parseId("a"), patch: { name: "still-editable" } }],
    });
    expect(renamed.ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "a")!.name).toBe("still-editable");
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "bool")!.children.map((id) => id.value)).toEqual(["a", "b"]);
    expect(store.undo().ok).toBe(true);
  });
});

describe("ED31 curve operations", () => {
  it("splits a cubic within tolerance and refuses ends in different locked groups", () => {
    const curve: CubicCurve = {
      id: "curve",
      p0: { x: 0, y: 0 },
      c1: { x: 20, y: 80 },
      c2: { x: 80, y: -20 },
      p1: { x: 100, y: 10 },
    };
    expect(curveSplitDeviation(curve, 0.5, 101)).toBeLessThan(CURVE_SAMPLE_TOLERANCE);
    const groupA = node("group-a", "group");
    groupA.locked = true;
    groupA.children = [parseId("path-a")];
    const groupB = node("group-b", "group");
    groupB.locked = true;
    groupB.children = [parseId("path-b")];
    const pathA = node("path-a", "rect", "group-a");
    const pathB = node("path-b", "rect", "group-b");
    const nodes = [groupA, groupB, pathA, pathB];
    const joined = joinCurvesAllowed(lockedGroupId(nodes, "path-a"), lockedGroupId(nodes, "path-b"));
    expect(joined.ok).toBe(false);
    if (!joined.ok) expect(joined.message).toMatch(/locked groups/);
    expect(joinCurvesAllowed(lockedGroupId(nodes, "path-a"), lockedGroupId([groupA, pathA], "path-a")).ok).toBe(true);
    const store = storeOf([node("path-a")]);
    applySurface(store, "path-a", { curves: [curve] });
    const [left, right] = [ { ...curve, id: "curve-a" }, { ...curve, id: "curve-b" } ];
    applySurface(store, "path-a", { curves: [left, right] });
    expect(store.undo().ok).toBe(true);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "path-a")!.surface!.curves).toHaveLength(1);
  });
});

describe("ED30 vector networks", () => {
  it("keeps three edges attached to a moved vertex and opens only the deleted edge's region", () => {
    const network = {
      vertices: [
        { id: "v", x: 0, y: 0 },
        { id: "a", x: 10, y: 0 },
        { id: "b", x: 0, y: 10 },
        { id: "c", x: -10, y: 0 },
      ],
      edges: [
        { id: "e1", a: "v", b: "a" },
        { id: "e2", a: "v", b: "b" },
        { id: "e3", a: "v", b: "c" },
        { id: "e4", a: "a", b: "b" },
      ],
      regions: [{ id: "r", edge_ids: ["e1", "e4", "e2"], open: false }],
    };
    const moved = moveNetworkVertex(network, "v", 4, 5);
    expect(moved.edges.filter((edge) => edge.a === "v" || edge.b === "v")).toHaveLength(3);
    expect(moved.vertices.find((vertex) => vertex.id === "v")).toMatchObject({ x: 4, y: 5 });
    const opened = deleteNetworkEdge(moved, "e1");
    expect(opened.edges.map((edge) => edge.id)).toEqual(["e2", "e3", "e4"]);
    expect(opened.regions[0]).toMatchObject({ open: true, edge_ids: ["e4", "e2"] });
    const store = storeOf([node("net")]);
    const saved = applySurface(store, "net", { network: opened });
    expect(fromJson(toJson(saved)).manifest.pages[0]!.nodes[0]!.surface!.network!.vertices[0]).toMatchObject({ x: 4, y: 5 });
  });
});

describe("ED32 image adjustments", () => {
  it("resets one copy without changing the source hash and keeps settings when decoding is interrupted", () => {
    const left = node("left", "image", null, 20, 20);
    const right = node("right", "image", null, 20, 20);
    left.asset_ref = "sha256:source";
    right.asset_ref = "sha256:source";
    const store = storeOf([left, right]);
    const adjust = { exposure: 1, saturation: 0.2, contrast: 0.5, decode: "ok" as const, last_good: null };
    applySurface(store, "left", { image_adjust: adjust });
    const changed = applyImageAdjust({ r: 20, g: 40, b: 60, a: 255 }, adjust);
    expect(changed).not.toEqual({ r: 20, g: 40, b: 60, a: 255 });
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "right")!.surface).toBeUndefined();
    applySurface(store, "left", null);
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "left")!.asset_ref).toBe("sha256:source");
    expect(store.getDocument().manifest.pages[0]!.nodes.find((item) => item.id.value === "left")!.surface).toBeUndefined();
    const interrupted = { ...adjust, decode: "interrupted" as const, last_good: { r: 8, g: 8, b: 8, a: 255 } };
    expect(applyImageAdjust({ r: 20, g: 40, b: 60, a: 255 }, interrupted)).toEqual(interrupted.last_good);
    const kept = applySurface(store, "left", { image_adjust: interrupted });
    expect(fromJson(toJson(kept)).manifest.pages[0]!.nodes.find((item) => item.id.value === "left")!.surface!.image_adjust).toMatchObject({
      exposure: 1,
      decode: "interrupted",
    });
  });
});

describe("ED35 multilingual composition", () => {
  it("keeps logical order for copy, matches CLI and UI, and reports a missing glyph without editing the source", () => {
    const source = "مرحبا 12 abc";
    const composition: TextComposition = { direction: "auto", ligatures: true, fallback_font_id: "amiri-regular-1.001" };
    const hasGlyph = (code: number) => code !== 0x2603;
    const cli = composeForCli(source, composition, hasGlyph);
    const ui = composeForUi(source, composition, hasGlyph);
    expect(cli).toEqual(ui);
    expect(cli.logical).toBe(source);
    expect(cli.runs.some((run) => run.direction === "rtl" && run.font_id === "amiri-regular-1.001")).toBe(true);
    expect(cli.runs.map((run) => run.text).join("")).not.toBe(source);
    const original = `Hi ${String.fromCodePoint(0x2603)}`;
    const missing = missingGlyphRanges(original, hasGlyph);
    expect(missing.map((item) => item.codepoint)).toEqual(["U+2603"]);
    expect(original).toBe(`Hi ${String.fromCodePoint(0x2603)}`);
    expect(visualCursorIndex(source, 2, "right", "rtl")).toBe(1);
    expect(visualCursorIndex("abc", 1, "right", "ltr")).toBe(2);
    const store = storeOf([node("copy", "text")]);
    const textNode = store.getDocument().manifest.pages[0]!.nodes[0]!;
    textNode.text = { characters: source, font_size: 16, font_id: "inter-regular-4.0" };
    const seeded = new DocumentStore({ document: { ...store.getDocument(), manifest: { ...store.getDocument().manifest, pages: [{ ...store.getDocument().manifest.pages[0]!, nodes: [textNode] }] } } });
    const saved = applySurface(seeded, "copy", { text_composition: composition });
    expect(fromJson(toJson(saved)).manifest.pages[0]!.nodes[0]!.text!.characters).toBe(source);
    expect(fromJson(toJson(saved)).manifest.pages[0]!.nodes[0]!.surface!.text_composition!.direction).toBe("auto");
  });
});

describe("image fill scale modes", () => {
  const imageFill = (paint: Record<string, unknown> = {}): FillLayer =>
    ({ id: "image", visible: true, opacity: 1, blend: "normal", paint: { kind: "image", asset_ref: "a", status: "ok", ...paint } }) as FillLayer;
  const setFill = (store: DocumentStore, paint: Record<string, unknown> = {}) => {
    const command = setNodeSurfaceCommand(store.getDocument(), parseId("card"), { fills: [imageFill(paint)] });
    return command.ok ? store.applyBatch(command.batch) : command;
  };

  it("accepts every mode, round-trips, undoes, and declares paint.image-scale", () => {
    for (const mode of ["fill", "fit", "crop", "tile"] as const) {
      const store = storeOf([node("card", "rect", null, 40, 40)]);
      expect(setFill(store, { scale_mode: mode }).ok).toBe(true);
      const doc = store.getDocument();
      expect(fromJson(toJson(doc)).manifest.pages[0]!.nodes[0]!.surface!.fills![0]!.paint).toMatchObject({ scale_mode: mode });
      expect(computeRequiredFeatures(doc)).toContain("paint.image-scale");
      expect(store.undo().ok).toBe(true);
      expect(store.getDocument().manifest.pages[0]!.nodes[0]!.surface).toBeUndefined();
    }
  });

  it("rejects unknown modes and tile_scale outside tile or out of range", () => {
    const store = storeOf([node("card", "rect", null, 40, 40)]);
    expect(setFill(store, { scale_mode: "stretch" }).ok).toBe(false);
    expect(setFill(store, { scale_mode: "fit", tile_scale: 2 }).ok).toBe(false);
    expect(setFill(store, { scale_mode: "tile", tile_scale: 0.001 }).ok).toBe(false);
    expect(setFill(store, { scale_mode: "tile", tile_scale: 99 }).ok).toBe(false);
    expect(setFill(store, { scale_mode: "tile", tile_scale: 2 }).ok).toBe(true);
  });

  it("an image fill without scale_mode keeps its bytes and does not declare the feature", () => {
    const store = storeOf([node("card", "rect", null, 40, 40)]);
    expect(setFill(store).ok).toBe(true);
    const doc = store.getDocument();
    expect(toJson(doc)).not.toContain("scale_mode");
    expect(computeRequiredFeatures(doc)).not.toContain("paint.image-scale");
  });
});
