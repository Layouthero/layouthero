import { describe, expect, it } from "vitest";
import {
  DocumentStore,
  arrangeOperations,
  arrangeWidth,
  createEmptyBrief,
  documentForRange,
  fromJson,
  nodeForRange,
  parseId,
  toJson,
  effectiveArtworkTheme,
  resolveNodeLayout,
  validateStrict,
  withBoundValues,
  type BreakpointRange,
  type Component,
  type Document,
  type Node,
  type Token,
  type UprightRect,
} from "./index";

const id = parseId;

function makeNode(
  name: string,
  parent: string | null,
  children: string[] = [],
  over: Partial<Node> = {},
): Node {
  return {
    id: id(name),
    kind: children.length > 0 || parent === null ? "frame" : "rect",
    name,
    parent_id: parent ? id(parent) : null,
    children: children.map(id),
    visible: true,
    locked: false,
    geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
    layout: { kind: "none" },
    size_mode: ["fixed", "fixed"],
    min: [0, 0],
    max: [4000, 4000],
    paint: { kind: "none" },
    asset_ref: null,
    component_ref: null,
    overrides: {},
    semantic_role: null,
    ...over,
  } as Node;
}

function makeDoc(
  nodes: Node[],
  options: {
    breakpoints?: BreakpointRange[];
    tokens?: Token[];
    components?: Component[];
  } = {},
): Document {
  return fromJson(
    toJson({
      manifest: {
        format_version: 1,
        document_id: id("doc"),
        project_id: id("prj"),
        title: "Arrange test",
        created_at: "2026-12-28T00:00:00Z",
        updated_at: "2026-12-28T00:00:00Z",
        active_branch: null,
        revision: 1,
        breakpoints: options.breakpoints ?? [{ id: id("phone"), name: "Phone", min_width: 0, max_width: 640 }],
        pages: [
          {
            id: id("pg"),
            name: "Page 1",
            ordered_root_ids: [nodes[0]!.id],
            nodes,
          },
        ],
      },
      tokens: options.tokens ?? [],
      components: options.components ?? [],
    } as unknown as Document),
  );
}

/**
 * Simple deterministic solver for unit tests: resolves `rangeId` overrides, places root at `targetWidth`,
 * and computes boxes for fixed/fill/hug rows, columns, wraps, grids, and free frames.
 */
function simpleSolver(targetWidth: number, rangeId = "phone", counter?: { calls: number }) {
  return (doc: Document): ReadonlyMap<string, UprightRect> => {
    if (counter) counter.calls += 1;
    const ranged = withBoundValues(documentForRange(doc, rangeId), effectiveArtworkTheme(doc));
    const theme = effectiveArtworkTheme(ranged);
    const page = ranged.manifest.pages[0]!;
    const byId = new Map(page.nodes.map((n) => [n.id.value, n]));
    const boxes = new Map<string, UprightRect>();

    const childWidth = (n: Node, parentInnerW: number): number => {
      if (n.size_rel?.width) {
        const base = n.size_rel.width.of === "main_frame" ? targetWidth : parentInnerW;
        return Math.min(Math.max((base * n.size_rel.width.percent) / 100, n.min[0]), n.max[0]);
      }
      if (n.size_mode[0] === "fill") return Math.min(Math.max(parentInnerW, n.min[0]), n.max[0]);
      if (n.size_mode[0] === "fixed") return Math.min(Math.max(n.geometry.width, n.min[0]), n.max[0]);
      // hug
      if (n.kind === "text" && n.text) {
        return Math.min(Math.max(n.geometry.width, n.min[0]), n.max[0]);
      }
      return n.geometry.width;
    };

    const layoutSubtree = (nodeId: string, x: number, y: number, allocatedW: number | null): UprightRect => {
      const node = byId.get(nodeId)!;
      const w =
        allocatedW !== null
          ? allocatedW
          : node.parent_id === null
            ? targetWidth
            : Math.min(Math.max(node.geometry.width, node.min[0]), node.max[0]);
      const h = Math.min(Math.max(node.geometry.height, node.min[1]), node.max[1]);
      const layout = resolveNodeLayout(ranged, node, theme);
      if (layout.kind === "none") {
        const rect = { x, y, width: w, height: h };
        boxes.set(nodeId, rect);
        for (const cid of node.children) {
          const child = byId.get(cid.value);
          if (!child || !child.visible) continue;
          layoutSubtree(cid.value, x + child.geometry.x, y + child.geometry.y, null);
        }
        return rect;
      }

      const pad = layout.padding;
      const innerW = Math.max(0, w - pad.left - pad.right);
      const visibleChildren = node.children
        .map((cid) => byId.get(cid.value))
        .filter((c): c is Node => Boolean(c && c.visible));

      if (layout.kind === "column") {
        let cy = y + pad.top;
        for (let i = 0; i < visibleChildren.length; i += 1) {
          const c = visibleChildren[i]!;
          const cw = childWidth(c, innerW);
          const rect = layoutSubtree(c.id.value, x + pad.left, cy, cw);
          cy += rect.height + (i + 1 < visibleChildren.length ? layout.gap : 0);
        }
        const totalH = node.size_mode[1] === "hug" ? Math.max(0, cy - y + pad.bottom) : h;
        const rect = { x, y, width: w, height: totalH };
        boxes.set(nodeId, rect);
        return rect;
      }

      if (layout.kind === "row") {
        const fixedSum = visibleChildren
          .filter((c) => c.size_mode[0] !== "fill" || Boolean(c.size_rel?.width))
          .reduce((acc, c) => acc + childWidth(c, innerW), 0);
        const fills = visibleChildren.filter((c) => c.size_mode[0] === "fill" && !c.size_rel?.width);
        const gaps = layout.gap * Math.max(0, visibleChildren.length - 1);
        const fillW = fills.length > 0 ? Math.max(0, (innerW - fixedSum - gaps) / fills.length) : 0;
        let cx = x + pad.left;
        let maxH = 0;
        for (let i = 0; i < visibleChildren.length; i += 1) {
          const c = visibleChildren[i]!;
          const cw =
            c.size_mode[0] === "fill" && !c.size_rel?.width
              ? Math.min(Math.max(fillW, c.min[0]), c.max[0])
              : childWidth(c, innerW);
          const rect = layoutSubtree(c.id.value, cx, y + pad.top, cw);
          cx += rect.width + (i + 1 < visibleChildren.length ? layout.gap : 0);
          maxH = Math.max(maxH, rect.height);
        }
        const totalH = node.size_mode[1] === "hug" ? maxH + pad.top + pad.bottom : h;
        const rect = { x, y, width: w, height: totalH };
        boxes.set(nodeId, rect);
        return rect;
      }

      if (layout.kind === "wrap") {
        let cx = x + pad.left;
        let cy = y + pad.top;
        let lineH = 0;
        let used = 0;
        for (let i = 0; i < visibleChildren.length; i += 1) {
          const c = visibleChildren[i]!;
          const cw = c.size_mode[0] === "fill" ? c.min[0] : childWidth(c, innerW);
          const gapBefore = used > 0 ? layout.gap : 0;
          if (used > 0 && used + gapBefore + cw > innerW + 0.001) {
            cx = x + pad.left;
            cy += lineH + layout.row_gap;
            lineH = 0;
            used = 0;
          }
          const gapHere = used > 0 ? layout.gap : 0;
          const rect = layoutSubtree(c.id.value, cx + gapHere, cy, cw);
          cx += gapHere + rect.width;
          used += gapHere + rect.width;
          lineH = Math.max(lineH, rect.height);
        }
        const totalH = node.size_mode[1] === "hug" ? cy - y + lineH + pad.bottom : h;
        const rect = { x, y, width: w, height: totalH };
        boxes.set(nodeId, rect);
        return rect;
      }

      // grid
      const cols = Math.max(1, layout.columns);
      const cellW = Math.max(0, (innerW - layout.gap * (cols - 1)) / cols);
      let cy = y + pad.top;
      let rowH = 0;
      for (let i = 0; i < visibleChildren.length; i += 1) {
        const c = visibleChildren[i]!;
        const col = i % cols;
        if (i > 0 && col === 0) {
          cy += rowH + layout.row_gap;
          rowH = 0;
        }
        const span = Math.min(c.grid_span?.columns ?? 1, cols - col);
        const spanW = cellW * span + layout.gap * Math.max(0, span - 1);
        const cw = c.size_mode[0] === "fill" || layout.align === "justify" ? spanW : childWidth(c, spanW);
        const rect = layoutSubtree(c.id.value, x + pad.left + col * (cellW + layout.gap), cy, cw);
        rowH = Math.max(rowH, rect.height);
      }
      const totalH = node.size_mode[1] === "hug" ? cy - y + rowH + pad.bottom : h;
      const rect = { x, y, width: w, height: totalH };
      boxes.set(nodeId, rect);
      return rect;
    };

    const root = page.ordered_root_ids[0]!;
    layoutSubtree(root.value, 0, 0, targetWidth);
    return boxes;
  };
}

function applyAll(doc: Document, items: ReturnType<typeof arrangeWidth>["items"], rangeId = "phone"): Document {
  const store = new DocumentStore({ document: doc });
  const ops = arrangeOperations(doc, id(rangeId), items);
  if (ops.length === 0) return doc;
  const res = store.applyBatch({ expected_revision: store.getRevision(), operations: ops });
  if (!res.ok) throw new Error(res.error.message);
  return store.getDocument();
}

describe("arrangeWidth", () => {
  it("proposes nothing when width is not smaller than the screen width or when screen is empty", () => {
    const screen = makeNode("root", null, ["child"], {
      geometry: { x: 0, y: 0, width: 390, height: 800, rotation: 0 },
      layout: { kind: "column", gap: 40, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" },
    });
    const child = makeNode("child", "root", [], {
      geometry: { x: 0, y: 0, width: 500, height: 40, rotation: 0 },
    });
    const doc = makeDoc([screen, child]);

    const callsEqual = { calls: 0 };
    expect(
      arrangeWidth({
        document: doc,
        page_id: id("pg"),
        root_id: id("root"),
        range_id: id("phone"),
        width: 390,
        solve: simpleSolver(390, "phone", callsEqual),
      }),
    ).toEqual({ items: [], skipped: [] });
    expect(callsEqual.calls).toBe(0);

    const callsWider = { calls: 0 };
    expect(
      arrangeWidth({
        document: doc,
        page_id: id("pg"),
        root_id: id("root"),
        range_id: id("phone"),
        width: 768,
        solve: simpleSolver(768, "phone", callsWider),
      }),
    ).toEqual({ items: [], skipped: [] });
    expect(callsWider.calls).toBe(0);

    const emptyRoot = makeNode("root", null, [], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 16, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const emptyDoc = makeDoc([emptyRoot]);
    expect(
      arrangeWidth({
        document: emptyDoc,
        page_id: id("pg"),
        root_id: id("root"),
        range_id: id("phone"),
        width: 390,
        solve: simpleSolver(390),
      }),
    ).toEqual({ items: [], skipped: [] });
  });

  it("checks rule a (padding and gap) borders 24 vs 24.5, negative gaps, and space-between", () => {
    const root = makeNode("root", null, ["at24", "over24", "neg", "between", "wrapGap"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 16, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const at24 = makeNode("at24", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "row", gap: 24, padding: { top: 24, right: 24, bottom: 24, left: 24 }, align: "start" },
    });
    const over24 = makeNode("over24", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "row", gap: 24.5, padding: { top: 24, right: 24.5, bottom: 12, left: 32 }, align: "start" },
    });
    const neg = makeNode("neg", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "row", gap: -12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const between = makeNode("between", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "row", gap: 48, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "justify" },
    });
    const wrapGap = makeNode("wrapGap", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "wrap", gap: 16, row_gap: 36, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });

    const doc = makeDoc([root, at24, over24, neg, between, wrapGap]);
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "over24:padding", node_id: id("over24"), kind: "padding", from: 32, to: 16 },
      { key: "over24:gap", node_id: id("over24"), kind: "gap", from: 24.5, to: 16 },
      { key: "wrapGap:gap", node_id: id("wrapGap"), kind: "gap", from: 36, to: 16 },
    ]);

    const nextDoc = applyAll(doc, proposal.items);
    const overRanged = nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "over24")!, "phone");
    expect(overRanged.layout).toMatchObject({
      kind: "row",
      gap: 16,
      padding: { top: 24, right: 16, bottom: 12, left: 16 },
    });
    const wrapRanged = nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "wrapGap")!, "phone");
    expect(wrapRanged.layout).toMatchObject({ kind: "wrap", gap: 16, row_gap: 16 });
    expect(arrangeWidth({ document: nextDoc, page_id: id("pg"), root_id: id("root"), range_id: id("phone"), width: 390, solve: simpleSolver(390) }).items).toEqual([]);
  });

  it("checks rule b (text) borders 32 vs 33, floor 24, line_height px vs auto, and runs keep their own size", () => {
    const root = makeNode("root", null, ["t32", "t33", "t40", "tAuto", "tRuns"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const textNode = (name: string, fontSize: number, lineHeight?: number | null, runs?: Node["text"] extends infer T ? T extends { runs?: infer R } ? R : never : never) =>
      makeNode(name, "root", [], {
        kind: "text",
        size_mode: ["fill", "hug"],
        text: {
          characters: "Hello world",
          font_size: fontSize,
          font_id: "Inter-400",
          ...(lineHeight !== undefined ? { line_height: lineHeight } : {}),
          ...(runs ? { runs } : {}),
        },
      });

    const doc = makeDoc([
      root,
      textNode("t32", 32, 40),
      textNode("t33", 33, 44),
      textNode("t40", 40, 50),
      textNode("tAuto", 48, null),
      textNode("tRuns", 40, 48, [{ start: 0, end: 5, font_size: 16 }]),
    ]);

    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "t33:text", node_id: id("t33"), kind: "text", from: 33, to: 25 },
      { key: "t40:text", node_id: id("t40"), kind: "text", from: 40, to: 30 },
      { key: "tAuto:text", node_id: id("tAuto"), kind: "text", from: 48, to: 36 },
      { key: "tRuns:text", node_id: id("tRuns"), kind: "text", from: 40, to: 30 },
    ]);

    const nextDoc = applyAll(doc, proposal.items);
    const byName = new Map(nextDoc.manifest.pages[0]!.nodes.map((n) => [n.id.value, nodeForRange(n, "phone")]));
    expect(byName.get("t33")!.text).toMatchObject({ font_size: 25, line_height: 33 });
    expect(byName.get("t40")!.text).toMatchObject({ font_size: 30, line_height: 38 });
    expect(byName.get("tAuto")!.text!.line_height).toBeNull();
    expect(byName.get("tRuns")!.text!.runs).toEqual([{ start: 0, end: 5, font_size: 16 }]);

    // Floor at 24 when 32.5 * 0.75 = 24.375 -> 24, and when 32.1 -> 24
    const floorDoc = makeDoc([
      makeNode("root", null, ["tMin"], {
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        layout: { kind: "column", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      }),
      textNode("tMin", 32.1),
    ]);
    const floorProposal = arrangeWidth({
      document: floorDoc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });
    expect(floorProposal.items).toEqual([{ key: "tMin:text", node_id: id("tMin"), kind: "text", from: 32.1, to: 24 }]);
  });

  it("checks rule c (fixed width -> fill): auto-layout only, not screen, images and frames, keeps percent width", () => {
    const root = makeNode("root", null, ["wideImg", "wideFrame", "percentBox", "fitBox", "freeParent"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const wideImg = makeNode("wideImg", "root", [], {
      kind: "image",
      geometry: { x: 0, y: 0, width: 600, height: 200, rotation: 0 },
      size_mode: ["fixed", "fixed"],
    });
    const wideFrame = makeNode("wideFrame", "root", [], {
      kind: "frame",
      geometry: { x: 0, y: 0, width: 359, height: 100, rotation: 0 },
      size_mode: ["fixed", "hug"],
      layout: { kind: "column", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" },
    });
    const percentBox = makeNode("percentBox", "root", [], {
      geometry: { x: 0, y: 0, width: 500, height: 40, rotation: 0 },
      size_mode: ["fixed", "fixed"],
      size_rel: { width: { percent: 150, of: "parent" } },
    });
    const fitBox = makeNode("fitBox", "root", [], {
      geometry: { x: 0, y: 0, width: 358, height: 40, rotation: 0 },
      size_mode: ["fixed", "fixed"],
    });
    const freeParent = makeNode("freeParent", "root", ["freeChild"], {
      geometry: { x: 0, y: 0, width: 300, height: 100, rotation: 0 },
      layout: { kind: "none" },
    });
    const freeChild = makeNode("freeChild", "freeParent", [], {
      geometry: { x: 0, y: 0, width: 400, height: 40, rotation: 0 },
      size_mode: ["fixed", "fixed"],
    });

    const doc = makeDoc([root, wideImg, wideFrame, percentBox, fitBox, freeParent, freeChild]);
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "wideImg:fill", node_id: id("wideImg"), kind: "fill", from: 600, to: null },
      { key: "wideFrame:fill", node_id: id("wideFrame"), kind: "fill", from: 359, to: null },
    ]);
    expect(proposal.skipped).toEqual([{ node_id: id("freeParent"), reason: "no_auto_layout" }]);

    const nextDoc = applyAll(doc, proposal.items);
    expect(nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "wideFrame")!, "phone").size_mode).toEqual(["fill", "hug"]);
  });

  it("checks rule d (grid) borders 159 vs 160, clears column_tracks, and handles spans larger than new columns", () => {
    const root = makeNode("root", null, ["g159", "g160", "gTracked", "gSpan"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    // 318px wide, 2 cols, gap 0 => 159px per col (<160) -> 1 col
    const g159 = makeNode("g159", "root", [], {
      geometry: { x: 0, y: 0, width: 318, height: 200, rotation: 0 },
      size_mode: ["fixed", "hug"],
      layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    // 320px wide, 2 cols, gap 0 => 160px per col (>=160) -> stays 2 cols
    const g160 = makeNode("g160", "root", [], {
      geometry: { x: 0, y: 0, width: 320, height: 200, rotation: 0 },
      size_mode: ["fixed", "hug"],
      layout: { kind: "grid", columns: 2, gap: 0, row_gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    // 390px wide, 3 cols, gap 12, tracked => drops column_tracks, becomes 2 cols (189px each)
    const gTracked = makeNode("gTracked", "root", [], {
      size_mode: ["fill", "hug"],
      layout: {
        kind: "grid",
        columns: 3,
        gap: 12,
        row_gap: 12,
        padding: { top: 0, right: 0, bottom: 0, left: 0 },
        align: "start",
        column_tracks: [{ kind: "px", value: 100 }, { kind: "fr", value: 1 }, { kind: "fr", value: 2 }],
      },
    });
    // 390px wide, 4 cols, gap 12, child has grid_span 3 (> new 2 cols) -> engine clamps span, so still proposes 2 cols
    const gSpan = makeNode("gSpan", "root", ["gSpanChild"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "grid", columns: 4, gap: 12, row_gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const gSpanChild = makeNode("gSpanChild", "gSpan", [], {
      size_mode: ["fill", "fixed"],
      grid_span: { columns: 3 },
    });

    const doc = makeDoc([root, g159, g160, gTracked, gSpan, gSpanChild]);
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "g159:columns", node_id: id("g159"), kind: "columns", from: 2, to: 1 },
      { key: "gTracked:columns", node_id: id("gTracked"), kind: "columns", from: 3, to: 2 },
      { key: "gSpan:columns", node_id: id("gSpan"), kind: "columns", from: 4, to: 2 },
    ]);

    const nextDoc = applyAll(doc, proposal.items);
    const trackedRanged = nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "gTracked")!, "phone");
    expect(trackedRanged.layout).toMatchObject({ kind: "grid", columns: 2 });
    expect((trackedRanged.layout as { column_tracks?: unknown }).column_tracks).toBeUndefined();
    expect(validateStrict(nextDoc).ok).toBe(true);
  });

  it("checks rule e (row -> wrap vs column), keeps Fill and cross alignment in new column", () => {
    const root = makeNode("root", null, ["fits", "wraps", "wideItem", "fillItem"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    // roomInside = 358
    const fits = makeNode("fits", "root", ["f1", "f2"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const wraps = makeNode("wraps", "root", ["w1", "w2", "w3"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const wideItem = makeNode("wideItem", "root", ["wi1", "wi2"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 8, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "justify" },
    });
    const fillItem = makeNode("fillItem", "root", ["fi1", "fi2", "fi3"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });

    const doc = makeDoc([
      root,
      fits,
      makeNode("f1", "fits", [], { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } }),
      makeNode("f2", "fits", [], { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } }),
      wraps,
      makeNode("w1", "wraps", [], { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } }),
      makeNode("w2", "wraps", [], { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } }),
      makeNode("w3", "wraps", [], { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } }),
      wideItem,
      // Single item 360 > 358 (wait: 360 would become fill in step c if fixed, so use hug item 360!)
      makeNode("wi1", "wideItem", [], { size_mode: ["hug", "fixed"], geometry: { x: 0, y: 0, width: 360, height: 40, rotation: 0 } }),
      makeNode("wi2", "wideItem", [], { size_mode: ["fixed", "fixed"], geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 } }),
      fillItem,
      // Three Fill items with min=0 count as 160 each -> 480 + 24 = 504 > 358 -> column!
      makeNode("fi1", "fillItem", [], { size_mode: ["fill", "fixed"] }),
      makeNode("fi2", "fillItem", [], { size_mode: ["fill", "fixed"] }),
      makeNode("fi3", "fillItem", [], { size_mode: ["fill", "fixed"] }),
    ]);

    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "wraps:wrap", node_id: id("wraps"), kind: "wrap", from: null, to: null },
      { key: "wideItem:column", node_id: id("wideItem"), kind: "column", from: null, to: null },
      { key: "fillItem:column", node_id: id("fillItem"), kind: "column", from: null, to: null },
    ]);

    const nextDoc = applyAll(doc, proposal.items);
    const byName = new Map(nextDoc.manifest.pages[0]!.nodes.map((n) => [n.id.value, nodeForRange(n, "phone")]));
    expect(byName.get("wraps")!.layout).toMatchObject({ kind: "wrap", gap: 12, row_gap: 12 });
    expect(byName.get("wideItem")!.layout).toMatchObject({ kind: "column", gap: 8, align: "start" });
    expect(byName.get("fi1")!.size_mode[0]).toBe("fill");
  });

  it("produces valid batches for every subset of items on one layer", () => {
    const root = makeNode("root", null, ["rowBox", "gridBox", "frameBox"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });
    const rowBox = makeNode("rowBox", "root", ["r1", "r2"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 36, padding: { top: 32, right: 32, bottom: 32, left: 32 }, align: "start" },
    });
    const gridBox = makeNode("gridBox", "root", [], {
      size_mode: ["fill", "hug"],
      layout: {
        kind: "grid",
        columns: 4,
        gap: 32,
        row_gap: 32,
        padding: { top: 28, right: 28, bottom: 28, left: 28 },
        align: "start",
        column_tracks: [{ kind: "px", value: 120 }, { kind: "fr" }, { kind: "fr" }, { kind: "fr" }],
      },
    });
    const frameBox = makeNode("frameBox", "root", [], {
      geometry: { x: 0, y: 0, width: 500, height: 80, rotation: 0 },
      size_mode: ["fixed", "fixed"],
      layout: { kind: "column", gap: 32, padding: { top: 32, right: 32, bottom: 32, left: 32 }, align: "start" },
    });

    const doc = makeDoc([
      root,
      rowBox,
      makeNode("r1", "rowBox", [], { geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } }),
      makeNode("r2", "rowBox", [], { geometry: { x: 0, y: 0, width: 200, height: 40, rotation: 0 } }),
      gridBox,
      frameBox,
    ]);

    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    for (const targetId of ["rowBox", "gridBox", "frameBox"]) {
      const layerItems = proposal.items.filter((item) => item.node_id.value === targetId);
      expect(layerItems).toHaveLength(3);
      for (let mask = 1; mask < 1 << layerItems.length; mask += 1) {
        const subset = layerItems.filter((_, idx) => (mask & (1 << idx)) !== 0);
        const store = new DocumentStore({ document: doc });
        const ops = arrangeOperations(doc, id("phone"), subset);
        const res = store.applyBatch({ expected_revision: store.getRevision(), operations: ops });
        expect(res.ok, `${targetId} mask ${mask}: ${res.ok ? "" : res.error.message}`).toBe(true);
        expect(validateStrict(store.getDocument()).ok).toBe(true);
      }
    }
  });

  it("reports token_id for bound layers and preserves other bound layout values when only one item is ticked", () => {
    const tokens: Token[] = [
      { id: id("tok-pad"), name: "Space/Pad", kind: { kind: "spacing" }, value: 40, alias: null },
      { id: id("tok-gap"), name: "Space/Gap", kind: { kind: "spacing" }, value: 36, alias: null },
      { id: id("tok-w"), name: "Size/Wide", kind: { kind: "number" }, value: 600, alias: null },
      { id: id("tok-fs"), name: "Type/Size", kind: { kind: "number" }, value: 48, alias: null },
    ];
    const root = makeNode("root", null, ["box", "heading"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const box = makeNode("box", "root", [], {
      geometry: { x: 0, y: 0, width: 100, height: 40, rotation: 0 },
      layout: { kind: "row", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" },
      token_bindings: { padding: id("tok-pad"), gap: id("tok-gap"), width: id("tok-w") },
    });
    const heading = makeNode("heading", "root", [], {
      kind: "text",
      size_mode: ["fill", "hug"],
      text: { characters: "Title", font_size: 16, font_id: "Inter-400" },
      token_bindings: { font_size: id("tok-fs") },
    });

    const doc = makeDoc([root, box, heading], { tokens });
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });

    expect(proposal.items).toEqual([
      { key: "box:padding", node_id: id("box"), kind: "padding", from: 40, to: 16, token_id: id("tok-pad") },
      { key: "box:gap", node_id: id("box"), kind: "gap", from: 36, to: 16, token_id: id("tok-gap") },
      { key: "heading:text", node_id: id("heading"), kind: "text", from: 48, to: 36, token_id: id("tok-fs") },
      { key: "box:fill", node_id: id("box"), kind: "fill", from: 600, to: null, token_id: id("tok-w") },
    ]);

    // Unticking padding while keeping gap must preserve the bound 40px padding in the override layout.
    const onlyGap = proposal.items.filter((item) => item.key === "box:gap");
    const nextDoc = applyAll(doc, onlyGap);
    const rangedBox = nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "box")!, "phone");
    expect(rangedBox.layout).toMatchObject({
      kind: "row",
      gap: 16,
      padding: { top: 40, right: 40, bottom: 40, left: 40 },
    });
  });

  it("handles locked, hidden, existing range overrides (has_own_value), and instances", () => {
    const buttonComp: Component = {
      id: id("comp-btn"),
      name: "Button",
      root_node_id: id("tpl-root"),
      overrides_whitelist: [],
      nodes: [
        makeNode("tpl-root", null, ["tpl-child"], {
          geometry: { x: 0, y: 0, width: 500, height: 48, rotation: 0 },
          layout: { kind: "none" },
        }),
        makeNode("tpl-child", "tpl-root", [], {
          geometry: { x: 0, y: 0, width: 420, height: 32, rotation: 0 },
        }),
      ],
    };

    const root = makeNode("root", null, [
      "lockedWide",
      "lockedParent",
      "hiddenGroup",
      "hasOwn",
      "hasTextSpacing",
      "instWide",
      "instOverflow",
    ], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
    });

    const lockedWide = makeNode("lockedWide", "root", [], {
      locked: true,
      geometry: { x: 0, y: 0, width: 500, height: 40, rotation: 0 },
    });
    const lockedParent = makeNode("lockedParent", "root", ["childInLocked"], {
      locked: true,
      size_mode: ["fill", "hug"],
      layout: { kind: "column", gap: 8, padding: { top: 8, right: 8, bottom: 8, left: 8 }, align: "start" },
    });
    const childInLocked = makeNode("childInLocked", "lockedParent", [], {
      geometry: { x: 0, y: 0, width: 500, height: 40, rotation: 0 },
    });
    const hiddenGroup = makeNode("hiddenGroup", "root", ["hiddenChild"], {
      visible: false,
      layout: { kind: "column", gap: 40, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" },
    });
    const hiddenChild = makeNode("hiddenChild", "hiddenGroup", [], {
      geometry: { x: 0, y: 0, width: 600, height: 40, rotation: 0 },
    });
    const hasOwn = makeNode("hasOwn", "root", [], {
      size_mode: ["fill", "fixed"],
      layout: { kind: "row", gap: 40, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" },
      width_overrides: [
        {
          range_ids: [id("phone")],
          set: { layout: { kind: "row", gap: 36, padding: { top: 36, right: 36, bottom: 36, left: 36 }, align: "start" } },
        },
      ],
    });
    const hasTextSpacing = makeNode("hasTextSpacing", "root", [], {
      kind: "text",
      size_mode: ["fill", "hug"],
      text: { characters: "Heading", font_size: 40, line_height: 48, font_id: "Inter-400" },
      width_overrides: [{ range_ids: [id("phone")], set: { text: { letter_spacing: 2 } } }],
    });
    // Wide fixed instance -> rule c changes to fill, and its 420px template child reaches out of 358px -> skipped "instance"!
    const instWide = makeNode("instWide", "root", [], {
      kind: "instance",
      component_ref: id("comp-btn"),
      geometry: { x: 0, y: 0, width: 500, height: 48, rotation: 0 },
    });
    // Fill instance whose internal child (420px) still reaches out of 358px -> skipped "instance"
    const instOverflow = makeNode("instOverflow", "root", [], {
      kind: "instance",
      component_ref: id("comp-btn"),
      size_mode: ["fill", "fixed"],
      geometry: { x: 0, y: 0, width: 358, height: 48, rotation: 0 },
    });

    const doc = makeDoc(
      [
        root,
        lockedWide,
        lockedParent,
        childInLocked,
        hiddenGroup,
        hiddenChild,
        hasOwn,
        hasTextSpacing,
        instWide,
        instOverflow,
      ],
      { components: [buttonComp] },
    );

    const calls = { calls: 0 };
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390, "phone", calls),
    });

    expect(calls.calls).toBeLessThanOrEqual(6);
    expect(proposal.items).toEqual([
      { key: "hasTextSpacing:text", node_id: id("hasTextSpacing"), kind: "text", from: 40, to: 30 },
      { key: "instWide:fill", node_id: id("instWide"), kind: "fill", from: 500, to: null },
    ]);
    expect(proposal.skipped).toEqual([
      { node_id: id("lockedWide"), reason: "locked" },
      { node_id: id("childInLocked"), reason: "locked" },
      { node_id: id("hasOwn"), reason: "has_own_value" },
      { node_id: id("instWide"), reason: "instance" },
      { node_id: id("instOverflow"), reason: "instance" },
    ]);

    const nextDoc = applyAll(doc, proposal.items);
    const spaced = nodeForRange(nextDoc.manifest.pages[0]!.nodes.find((n) => n.id.value === "hasTextSpacing")!, "phone");
    expect(spaced.text).toMatchObject({ font_size: 30, line_height: 36, letter_spacing: 2 });
  });

  it("looks into an instance as the set that follows the width draws it here", () => {
    const button = (name: string, width: number): Component => ({
      id: id(name),
      name,
      root_node_id: id(`${name}-root`),
      overrides_whitelist: [],
      nodes: [
        makeNode(`${name}-root`, null, [`${name}-child`], { geometry: { x: 0, y: 0, width, height: 48, rotation: 0 } }),
        makeNode(`${name}-child`, `${name}-root`, [], { geometry: { x: 0, y: 0, width, height: 32, rotation: 0 } }),
      ],
    });
    const root = makeNode("root", null, ["inst"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 0, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const inst = makeNode("inst", "root", [], { kind: "instance", component_ref: id("wide"), size_mode: ["fill", "fixed"], geometry: { x: 0, y: 0, width: 390, height: 48, rotation: 0 } });
    const skippedWith = (width_axis?: string) => {
      const doc = makeDoc([root, inst], { components: [button("wide", 600), button("narrow", 200)] });
      const members = [["wide", "Desktop"], ["narrow", "Phone"]].map(([component, value]) => ({ component_id: id(component!), values: [value!] }));
      doc.component_sets = [{ id: id("set"), name: "Button", axes: [{ name: "Screen", values: ["Desktop", "Phone"] }], members, ...(width_axis ? { width_axis } : {}) }];
      return arrangeWidth({ document: doc, page_id: id("pg"), root_id: id("root"), range_id: id("phone"), width: 390, solve: simpleSolver(390) }).skipped;
    };
    expect(skippedWith()).toEqual([{ node_id: id("inst"), reason: "instance" }]);
    expect(skippedWith("Screen")).toEqual([]);
  });

  it("arranges a screen with existing brief untouched and enforces valid document", () => {
    const root = makeNode("root", null, ["box"], {
      geometry: { x: 0, y: 0, width: 1200, height: 800, rotation: 0 },
      layout: { kind: "column", gap: 32, padding: { top: 32, right: 32, bottom: 32, left: 32 }, align: "start" },
    });
    const box = makeNode("box", "root", [], {
      geometry: { x: 0, y: 0, width: 600, height: 80, rotation: 0 },
    });
    const doc = { ...makeDoc([root, box]), brief: createEmptyBrief("Test") };
    const proposal = arrangeWidth({
      document: doc,
      page_id: id("pg"),
      root_id: id("root"),
      range_id: id("phone"),
      width: 390,
      solve: simpleSolver(390),
    });
    const nextDoc = applyAll(doc, proposal.items);
    expect(validateStrict(nextDoc).ok).toBe(true);
  });

  it("gives empty second proposal when all items are applied twice and arranges range-visible nodes", () => {
    const root = makeNode("root", null, ["hero", "grid", "row", "freeOk", "revealed"], {
      geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
      layout: { kind: "column", gap: 40, padding: { top: 40, right: 40, bottom: 40, left: 40 }, align: "start" },
    });
    const hero = makeNode("hero", "root", [], {
      kind: "text",
      size_mode: ["fill", "hug"],
      text: { characters: "Big title", font_size: 48, line_height: 56, font_id: "Inter-400" },
    });
    const grid = makeNode("grid", "root", ["g1", "g2", "g3"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "grid", columns: 3, gap: 12, row_gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const row = makeNode("row", "root", ["r1", "r2"], {
      size_mode: ["fill", "hug"],
      layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
    });
    const freeOk = makeNode("freeOk", "root", ["fChild"], {
      geometry: { x: 0, y: 0, width: 200, height: 80, rotation: 0 },
      layout: { kind: "none" },
    });
    const revealed = makeNode("revealed", "root", [], {
      kind: "text",
      visible: false,
      size_mode: ["fill", "hug"],
      text: { characters: "Mobile heading", font_size: 40, font_id: "Inter-400" },
      width_overrides: [{ range_ids: [id("phone")], set: { visible: true } }],
    });
    const doc = makeDoc([
      root,
      hero,
      grid,
      makeNode("g1", "grid"),
      makeNode("g2", "grid"),
      makeNode("g3", "grid"),
      row,
      makeNode("r1", "row", [], { geometry: { x: 0, y: 0, width: 220, height: 40, rotation: 0 } }),
      makeNode("r2", "row", [], { geometry: { x: 0, y: 0, width: 220, height: 40, rotation: 0 } }),
      freeOk,
      makeNode("fChild", "freeOk", [], { geometry: { x: 10, y: 10, width: 100, height: 40, rotation: 0 } }),
      revealed,
    ]);

    const first = arrangeWidth({
      document: doc,
      page_id: "pg",
      root_id: "root",
      range_id: "phone",
      width: 390,
      solve: simpleSolver(390),
    });
    expect(first.items.map((item) => item.key)).toEqual([
      "root:padding",
      "root:gap",
      "hero:text",
      "revealed:text",
      "grid:columns",
      "row:wrap",
    ]);
    expect(first.skipped).toEqual([]);

    const appliedOnce = applyAll(doc, first.items);
    const second = arrangeWidth({
      document: appliedOnce,
      page_id: "pg",
      root_id: "root",
      range_id: "phone",
      width: 390,
      solve: simpleSolver(390),
    });
    expect(second.items).toEqual([]);
    // A heading of 48 px becomes one of 36 px, which is still large: that is what was arranged, nothing is left to do.
    expect(second.skipped).toEqual([]);
  });

  it("reports an own text size only when it is larger than the one the rules would set", () => {
    const heading = (name: string, own: number, locked = false) =>
      makeNode(name, "root", [], {
        kind: "text",
        locked,
        size_mode: ["fill", "hug"],
        text: { characters: "Big title", font_size: 48, font_id: "Inter-400" },
        width_overrides: [{ range_ids: [id("phone")], set: { text: { font_size: own } } }],
      });
    const doc = makeDoc([
      makeNode("root", null, ["same", "smaller", "larger", "sameLocked"], {
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        layout: { kind: "column", gap: 8, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
      }),
      heading("same", 36),
      heading("smaller", 34),
      heading("larger", 40),
      heading("sameLocked", 36, true),
    ]);
    const proposal = arrangeWidth({ document: doc, page_id: "pg", root_id: "root", range_id: "phone", width: 390, solve: simpleSolver(390) });
    expect(proposal.items).toEqual([]);
    expect(proposal.skipped).toEqual([{ node_id: id("larger"), reason: "has_own_value" }]);
  });

  it("counts a hidden layer that keeps its space in a row, and never a private or a pinned one", () => {
    const wide = { geometry: { x: 0, y: 0, width: 150, height: 40, rotation: 0 } };
    const itemsFor = (third: Partial<Node>) => {
      const root = makeNode("root", null, ["row"], {
        geometry: { x: 0, y: 0, width: 1440, height: 900, rotation: 0 },
        layout: { kind: "column", gap: 12, padding: { top: 16, right: 16, bottom: 16, left: 16 }, align: "start" },
      });
      const row = makeNode("row", "root", ["a", "b", "c"], {
        size_mode: ["fill", "hug"],
        layout: { kind: "row", gap: 12, padding: { top: 0, right: 0, bottom: 0, left: 0 }, align: "start" },
      });
      const doc = makeDoc([root, row, makeNode("a", "row", [], wide), makeNode("b", "row", [], wide), makeNode("c", "row", [], { ...wide, ...third })]);
      return arrangeWidth({ document: doc, page_id: id("pg"), root_id: id("root"), range_id: id("phone"), width: 390, solve: simpleSolver(390) }).items.map((item) => item.key);
    };
    expect(itemsFor({ visible: false })).toEqual([]);
    expect(itemsFor({ visible: false, keeps_space: true })).toEqual(["row:wrap"]);
    expect(itemsFor({ visible: false, keeps_space: true, semantic_role: "private" })).toEqual([]);
    expect(itemsFor({ visible: false, keeps_space: true, placement: { x: { kind: "start", offset: 0 }, y: { kind: "start", offset: 0 } } })).toEqual([]);
  });
});
