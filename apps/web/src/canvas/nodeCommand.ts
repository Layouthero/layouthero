import {
  type Id,
  MAX_COORDINATE,
  setLayoutBatch,
  validateLayoutInput,
  validateSizingInput,
  validateTextBody,
  type Document,
  type Geometry,
  type Layout,
  type Node,
  type NodePatch,
  type Operation,
  type Page,
  type Paint,
  type TextBody,
  type FrameLayoutGrid,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";
import { validateGeometry } from "./frameCommand.ts";
import { validateLayoutGridForFrame } from "./layoutGrid.ts";
import { validateBaselineGridForFrame } from "./baselineGrid.ts";
import { describeSelectionBlock, selectionBlockIn } from "./selection.ts";
import { byId } from "./byId.ts";
import { translateNow } from "../i18n/index.ts";

export type NodeCommandResult =
  | { ok: true; batch: CanvasBatch }
  | { ok: false; message: string };

export const MULTI_GEOMETRY_FIELDS = ["x", "y", "width", "height"] as const;
export type MultiGeometryField = (typeof MULTI_GEOMETRY_FIELDS)[number];

/** Node kinds whose geometry the inspector exposes for single and common multi-selection edits. */
export function supportsInspectorGeometry(kind: Node["kind"]): boolean {
  return kind !== "group";
}

/** A side that is typed by hand no longer hugs or fills, as when it is dragged on the canvas. */
export function fixedSide(node: Node, field: keyof Geometry): Partial<Pick<Node, "size_mode">> {
  const axis = field === "width" ? 0 : field === "height" ? 1 : null;
  if (axis === null || node.size_mode[axis] === "fixed") return {};
  return { size_mode: axis === 0 ? ["fixed", node.size_mode[1]] : [node.size_mode[0], "fixed"] };
}

/** Why a typed position does nothing: the layout around the layer places it. A typed side always works, see `fixedSide`. */
export function geometryFieldBlockReason(
  page: Page,
  node: Node,
  field: MultiGeometryField,
): string | null {
  if (!supportsInspectorGeometry(node.kind)) {
    return translateNow("cmd.node.doesNotSupportGeometryEditing", { name: node.name, kind: node.kind });
  }
  const parent = node.parent_id ? findNodeOnPage(page, node.parent_id.value) : undefined;
  if (!parent || parent.layout.kind === "none") return null;
  if (field === "x" || field === "y") {
    return translateNow("cmd.node.isPositionedByItsParent", { name: node.name, kind: parent.layout.kind });
  }
  return null;
}

function findNodeOnPage(page: Page, id: string): Node | undefined {
  // By index: an edit of thousands of layers asks this for each of them.
  return byId(page.nodes).get(id);
}

function findPage(document: Document, pageId: string): Page | undefined {
  return document.manifest.pages.find((item) => item.id.value === pageId);
}

function batch(document: Document, operations: Operation[]): CanvasBatch {
  return { expected_revision: document.manifest.revision, operations };
}

function validatePaint(paint: Paint): string | null {
  if (paint.kind !== "solid") return null;
  for (const channel of ["r", "g", "b", "a"] as const) {
    const value = paint[channel];
    if (!Number.isInteger(value) || value < 0 || value > 255) {
      return translateNow("cmd.node.invalidPaintChannel", { channel });
    }
  }
  return null;
}

function validateGeometryPatch(patch: Geometry): string | null {
  const geometryError = validateGeometry(patch);
  if (geometryError) return geometryError;
  if (!Number.isFinite(patch.rotation) || Math.abs(patch.rotation) > MAX_COORDINATE) {
    return translateNow("cmd.node.nodeRotationIsNotFinite");
  }
  return null;
}

function validateTextPatch(text: TextBody | null): string | null {
  if (text === null) return null;
  const err = validateTextBody(text, "patch");
  if (err) return err.message;
  if (text.font_size > MAX_COORDINATE) {
    return translateNow("cmd.node.textFontSizeExceedsThe");
  }
  return null;
}

/**
 * Lock or hide layers, or undo that, as one step. A layer that is in that state already is left alone. Showing or
 * hiding changes nothing in a layer, so a lock on it or around it is opened for that one change and closed again.
 */
export function setFlagCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  field: "locked" | "visible";
  value: boolean;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  const operations: CanvasBatch["operations"] = [];
  for (const id of input.ids) {
    const node = page && findNodeOnPage(page, id);
    if (node && node[input.field] === input.value) continue;
    const built = updateNodeCommand({ ...input, id, patch: input.field === "locked" ? { locked: input.value } : { visible: input.value } });
    if (!built.ok) return built;
    const locks: Id[] = [];
    for (let at = input.field === "visible" ? node : undefined; at; at = at.parent_id ? findNodeOnPage(page!, at.parent_id.value) : undefined) if (at.locked) locks.push(at.id);
    const setLock = (locked: boolean) => (lock: Id) => ({ kind: "UpdateNode" as const, id: lock, patch: { locked } });
    operations.push(...[...locks].reverse().map(setLock(false)), ...built.batch.operations, ...locks.map(setLock(true)));
  }
  return { ok: true, batch: batch(input.document, operations) };
}

/** What decides whether a grid fits its frame. */
const numbersOf = (grid: FrameLayoutGrid) => (grid.kind === "square" ? [grid.kind, grid.size] : [grid.kind, grid.count, grid.margin, grid.gutter]);

/** Update a single existing node's name, geometry, lock, visibility, style, or text. */
export function updateNodeCommand(input: {
  document: Document;
  pageId: string;
  id: string;
  patch: NodePatch;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const node = findNodeOnPage(page, input.id);
  if (!node) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id: input.id }) };
  }

  if (input.patch.name !== undefined) {
    if (input.patch.name.trim().length === 0) return { ok: false, message: translateNow("cmd.node.nodeNameIsEmpty") };
  }
  if (input.patch.geometry !== undefined) {
    const error = validateGeometryPatch(input.patch.geometry);
    if (error) return { ok: false, message: error };
  }
  if (input.patch.paint !== undefined) {
    const error = validatePaint(input.patch.paint);
    if (error) return { ok: false, message: error };
  }
  if (input.patch.text !== undefined) {
    const error = validateTextPatch(input.patch.text);
    if (error) return { ok: false, message: error };
  }
  if (input.patch.layout !== undefined) {
    const error = validateLayoutInput(input.patch.layout);
    if (error) return { ok: false, message: error };
  }
  if (
    input.patch.size_mode !== undefined ||
    input.patch.min !== undefined ||
    input.patch.max !== undefined
  ) {
    const error = validateSizingInput(
      {
        size_mode: input.patch.size_mode,
        min: input.patch.min,
        max: input.patch.max,
      },
      node,
    );
    if (error) return { ok: false, message: error };
  }
  if (input.patch.layout_grids !== undefined && input.patch.layout_grids !== null) {
    if (input.patch.layout_grids.length > 0 && node.kind !== "frame") {
      return { ok: false, message: translateNow("cmd.node.layoutGridsCanOnlyBe") };
    }
    const targetWidth = input.patch.geometry?.width ?? node.geometry.width;
    // A frame made smaller can hold grids that no longer fit. Only a grid that is new or gets other numbers is
    // checked, so that each of them can still be removed or hidden.
    const stored = new Map((node.layout_grids ?? []).map((grid) => [grid.id.value, JSON.stringify(numbersOf(grid))]));
    const seen = new Set<string>();
    for (const grid of input.patch.layout_grids) {
      if (seen.has(grid.id.value)) {
        return { ok: false, message: translateNow("cmd.node.duplicateLayoutGridId", { id: grid.id.value }) };
      }
      seen.add(grid.id.value);
      if (stored.get(grid.id.value) === JSON.stringify(numbersOf(grid))) continue;
      // Columns must fit the width and rows the height; a square grid fits every frame.
      if (grid.kind === "rows") {
        if (!validateLayoutGridForFrame(input.patch.geometry?.height ?? node.geometry.height, grid).ok) {
          return { ok: false, message: translateNow("inspector.grid.rowsDoNotFit") };
        }
        continue;
      }
      if (grid.kind !== "columns") continue;
      const checked = validateLayoutGridForFrame(targetWidth, grid);
      if (!checked.ok) {
        return { ok: false, message: checked.message };
      }
    }
  }
  if (input.patch.baseline_grid !== undefined && input.patch.baseline_grid !== null) {
    if (node.kind !== "frame") {
      return { ok: false, message: translateNow("cmd.node.baselineGridCanOnlyBe") };
    }
    const checked = validateBaselineGridForFrame(input.patch.baseline_grid);
    if (!checked.ok) {
      return { ok: false, message: checked.message };
    }
  }

  return {
    ok: true,
    batch: batch(input.document, [{ kind: "UpdateNode", id: { value: input.id }, patch: input.patch }]),
  };
}

/** Update one geometry field on a canonical, page-ordered multi-selection as a single atomic batch. */
export function updateNodesGeometryCommand(input: {
  document: Document;
  pageId: string;
  ids: readonly string[];
  field: MultiGeometryField;
  /** Absolute value for every node. Give exactly one of `value` and `delta`. */
  value?: number;
  /** Relative step: each node moves by `delta` from its own current value (mixed selections). */
  delta?: number;
  /** What the canvas shows for a layer now, when that is not the stored number (a side that hugs its content). */
  shown?: (node: Node) => number;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const uniqueIds = [...new Set(input.ids)];
  if (uniqueIds.length === 0) {
    return { ok: false, message: translateNow("cmd.node.noLayersSelected") };
  }
  if (!MULTI_GEOMETRY_FIELDS.includes(input.field)) {
    return { ok: false, message: translateNow("cmd.node.geometryFieldIsNotSupported", { field: String(input.field) }) };
  }

  const nextValue = (node: Node): number =>
    input.delta !== undefined
      ? Math.round(((input.shown?.(node) ?? node.geometry[input.field]) + input.delta) * 1e6) / 1e6
      : (input.value as number);
  if ((input.value === undefined) === (input.delta === undefined)) {
    return { ok: false, message: translateNow("cmd.node.geometryFieldIsNotSupported", { field: String(input.field) }) };
  }

  for (const id of uniqueIds) {
    const node = findNodeOnPage(page, id);
    if (!node) {
      return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id }) };
    }
    const block = selectionBlockIn(byId(page.nodes), id);
    if (!block.ok) {
      return {
        ok: false,
        message: describeSelectionBlock(page, id, block.reason),
      };
    }
    const constraint = geometryFieldBlockReason(page, node, input.field);
    if (constraint) return { ok: false, message: constraint };
    const nextGeometry: Geometry = { ...node.geometry, [input.field]: nextValue(node) };
    const error = validateGeometryPatch(nextGeometry);
    if (error) return { ok: false, message: error };
  }

  const selected = new Set(uniqueIds);
  const targets = page.nodes.filter((node) => selected.has(node.id.value));
  if (targets.every((node) => node.geometry[input.field] === nextValue(node) && !fixedSide(node, input.field).size_mode)) {
    return { ok: true, batch: batch(input.document, []) };
  }

  const operations: Operation[] = targets.map((node) => ({
    kind: "UpdateNode",
    id: { value: node.id.value },
    patch: { geometry: { ...node.geometry, [input.field]: nextValue(node) }, ...fixedSide(node, input.field) },
  }));
  return { ok: true, batch: batch(input.document, operations) };
}

/** Update auto-layout settings (none/row/column/wrap/grid, gap, row_gap, columns, padding, align) via atomic SetLayout. */
export function setLayoutCommand(input: {
  document: Document;
  pageId: string;
  id: string;
  layout: Layout;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  }
  if (!findNodeOnPage(page, input.id)) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id: input.id }) };
  }
  const error = validateLayoutInput(input.layout);
  if (error) return { ok: false, message: error };

  return {
    ok: true,
    batch: setLayoutBatch(input.document, { value: input.id }, input.layout),
  };
}

/** Repaint a single existing node. */
export function setStyleCommand(input: {
  document: Document;
  id: string;
  paint: Paint;
}): NodeCommandResult {
  const page = input.document.manifest.pages.find((item) =>
    item.nodes.some((node) => node.id.value === input.id),
  );
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotInThis", { id: input.id }) };
  }
  const error = validatePaint(input.paint);
  if (error) return { ok: false, message: error };

  return {
    ok: true,
    batch: batch(input.document, [{ kind: "SetStyle", id: { value: input.id }, paint: input.paint }]),
  };
}

/** Change the paint order of a node within its siblings (page roots or parent children). */
export function moveNodeOrderCommand(input: {
  document: Document;
  pageId: string;
  id: string;
  newIndex: number;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  }
  const node = findNodeOnPage(page, input.id);
  if (!node) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id: input.id }) };
  }
  if (!Number.isInteger(input.newIndex) || input.newIndex < 0) {
    return { ok: false, message: translateNow("cmd.node.invalidOrderIndex", { newIndex: input.newIndex }) };
  }

  let container: { value: string }[];
  let parentId: { value: string } | null;
  if (node.parent_id === null) {
    container = page.ordered_root_ids;
    parentId = null;
  } else {
    const parent = findNodeOnPage(page, node.parent_id.value);
    if (!parent) {
      return { ok: false, message: translateNow("cmd.node.parentOfNodeIsNot", { parentId: node.parent_id.value, id: input.id }) };
    }
    container = parent.children;
    parentId = node.parent_id;
  }

  const currentIndex = container.findIndex((item) => item.value === input.id);
  if (currentIndex < 0) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotListedIn", { id: input.id }) };
  }
  const nextIndex = Math.min(input.newIndex, container.length - 1);
  if (nextIndex === currentIndex) {
    return { ok: true, batch: batch(input.document, []) };
  }

  return {
    ok: true,
    batch: batch(input.document, [{ kind: "MoveNode", id: { value: input.id }, parent_id: parentId, index: nextIndex }]),
  };
}

/** Delete a single existing node (its subtree is removed by the command service). */
export function deleteNodeCommand(input: {
  document: Document;
  pageId: string;
  id: string;
}): NodeCommandResult {
  const page = findPage(input.document, input.pageId);
  if (!page) {
    return { ok: false, message: translateNow("cmd.node.pageIsNotInThis", { pageId: input.pageId }) };
  }
  if (!findNodeOnPage(page, input.id)) {
    return { ok: false, message: translateNow("cmd.node.nodeIsNotOnThis", { id: input.id }) };
  }
  return {
    ok: true,
    batch: batch(input.document, [{ kind: "DeleteNode", id: { value: input.id } }]),
  };
}
