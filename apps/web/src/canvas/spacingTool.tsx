// V5-F08, 0.4.7: the handles for spacing on the canvas: the gap and padding of a chosen auto layout,
// and the gaps and places of three or more evenly spaced layers. One drag is one step; Escape leaves nothing.
import * as React from "react";
import { shownPage } from "./drawnRange.ts";
import { activeRange, effectiveArtworkTheme, isAnchored, placeAsk, placeItems, resolveNodeLayout, takesPlaceInFlow, type CommandResult, type ApplyResult, type Document, type Layout, type Node, type Operation, type Page } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { useStateOf } from "../components/useStateOf.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { repeatCommand, repeatStep, REPEAT_LIMIT } from "./duplicate.ts";
import { evenOf, respaced, swapped, unmetGaps, endOf, startOf, type Even } from "./evenLayout.ts";
import { withFittedGroups } from "./groupFit.ts";
import { layoutEdit, type LayoutValue } from "./layoutEdit.ts";
import { draggedSpace, layoutAfter, layoutHandles, type LayoutHandle } from "./layoutHandles.ts";
import { selectionBlock, selectionBlockIn, topmostIds } from "./selection.ts";
import { isLaidOut } from "./shownGeometry.ts";
import type { TidyBox, Places } from "./tidy.ts";
import { centreOf, rectInParent, turnedBounds, turnPoint } from "./turnedBox.ts";
import { worldToScreen } from "./camera.ts";
import type { RendererGrid } from "@layouthero/renderer";
import type { Camera, CanvasBatch, Rect, SceneBox } from "./types.ts";

/** Below these sizes on the screen the handles would cover the layers. */
const SMALLEST_FRAME_PX = 96;
const SMALLEST_LAYER_PX = 24;
/** How far a press travels before it is a drag; the same as for layers. */
const DRAG_THRESHOLD_PX = 3;
/** Under this a gap has no room for a bar: a line stands on the boundary. */
const NARROW_GAP_PX = 10;
/** The grid handle stands this far out from the corner, clear of the handles that turn and resize. */
const REPEAT_OUT_PX = 24;
/** The gap a grid made by hand has. */
const REPEAT_GAP = 16;

type Auto = Exclude<Layout, { kind: "none" }>;

/** The cursor of a drag along an axis of a frame that is turned by `turn` degrees. */
const cursorOf = (axis: "x" | "y", turn: number): string =>
  ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.round(((((axis === "x" ? 0 : 90) + turn) % 180) + 180) % 180 / 45) % 4]!;

type Subject =
  | { kind: "layout"; node: Node; box: SceneBox; layout: Auto; handles: LayoutHandle[] }
  /** `locked` are the locked layers beside the chosen ones, which are in the way of a move. */
  | { kind: "even"; even: Even; boxes: TidyBox[]; stays: ReadonlySet<string>; locked: TidyBox[] };

/** The one free layer the grid handle repeats: what it covers on the page. */
interface Repeatable {
  id: string;
  cover: Rect;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  key: string;
  subject: Subject | null;
  /** The layer of a drag of the grid handle. */
  repeat: Repeatable | null;
  moved: boolean;
}

interface Draft {
  /** What a drag would write, and the number to show beside the pointer. */
  batch: CanvasBatch | null;
  said: string;
  chip: { x: number; y: number; text: string } | null;
  /** Where the copies of a grid would be, on the page. */
  copies?: Rect[];
}

interface Field {
  key: string;
  subject: Extract<Subject, { kind: "layout" }>;
  handle: LayoutHandle;
  text: string;
}

export interface SpacingToolOptions {
  document: Document;
  page: Page | null;
  pageId: string;
  selection: readonly string[];
  sceneNodes: readonly SceneBox[] | null;
  /** The columns and rows the grids of the page are drawn with. */
  grids?: readonly RendererGrid[] | undefined;
  camera: Camera;
  viewRef: React.RefObject<HTMLElement | null>;
  /** False: the canvas is busy with something else, so no handle is shown. */
  shown: boolean;
  whole: () => boolean;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  showLive: (operations: readonly Operation[]) => void;
  endLive: (restore: boolean) => void;
  /** Where the layers would be, so that their outlines go along; null puts them back. */
  onPreviewBoxes: (boxes: ReadonlyMap<string, Rect> | null) => void;
  report: (message: string) => void;
}

type PointerLike = { clientX: number; clientY: number; pointerId: number; pointerType?: string; shiftKey: boolean; altKey: boolean; target: EventTarget | null };
type KeyLike = { key: string; preventDefault: () => void; stopPropagation: () => void };

/** The chosen auto layout with its handles, or the chosen layers when they stand evenly. */
function subjectOf(document: Document, page: Page, selection: readonly string[], sceneNodes: readonly SceneBox[], zoom: number, grids: readonly RendererGrid[] | undefined): Subject | null {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  // Whether a layer is hidden or pinned is what the canvas shows.
  const shown = shownPage(document, page, sceneNodes);
  const shownById = new Map(shown.nodes.map((node) => [node.id.value, node]));
  const scene = new Map(sceneNodes.map((box) => [box.id, box]));
  const inInstance = (node: Node): boolean => node.kind === "instance" || (node.parent_id ? inInstance(byId.get(node.parent_id.value)!) : false);
  if (selection.length === 1) {
    const node = byId.get(selection[0]!);
    const box = scene.get(selection[0]!);
    if (!node || !box || !shownById.get(node.id.value)!.visible || node.layout.kind === "none" || inInstance(node) || !selectionBlock(shown, node.id.value).ok) return null;
    if (Math.min(box.width, box.height) * zoom < SMALLEST_FRAME_PX) return null;
    // The canvas edits the base values: where the drawn width range has an auto layout of its own, a handle would
    // change a number that nobody sees.
    const rootOf = (of: Node): Node => (of.parent_id && byId.get(of.parent_id.value) ? rootOf(byId.get(of.parent_id.value)!) : of);
    const root = scene.get(rootOf(node).id.value);
    const range = root && activeRange(document.manifest.breakpoints, root.width);
    if (range && node.width_overrides?.some((own) => own.set.layout && own.range_ids.some((id) => id.value === range.id.value))) return null;
    const layout = resolveNodeLayout(document, node, effectiveArtworkTheme(document)) as Auto;
    const placed = node.children.flatMap(({ value }) => {
      const child = byId.get(value);
      return child && takesPlaceInFlow(child) ? [child] : [];
    });
    const children = placed.flatMap((child) => {
      const drawn = scene.get(child.id.value);
      return drawn ? [rectInParent(drawn, box)] : [];
    });
    const lines = layout.kind === "grid" ? grids?.find((grid) => grid.id === node.id.value && grid.columns.length === layout.columns) : undefined;
    const cells = lines && layout.kind === "grid" ? { columns: lines.columns, rows: lines.rows, areas: placeItems(placed.map(placeAsk), layout.columns) } : undefined;
    return { kind: "layout", node, box, layout, handles: layoutHandles(layout, box, children, zoom, node, cells) };
  }
  const nodes = topmostIds(page, selection).flatMap((id) => byId.get(id) ?? []);
  // Layers of one parent only, as the spacing of the inspector: a shared gap would push one out of its frame.
  if (nodes.length < 3 || new Set(nodes.map((node) => node.parent_id?.value ?? null)).size > 1) return null;
  const stays = new Set<string>();
  const boxes: TidyBox[] = [];
  for (const node of nodes) {
    const id = node.id.value;
    const box = scene.get(id);
    const parent = node.parent_id ? byId.get(node.parent_id.value) : undefined;
    const now = shownById.get(id)!;
    if (!box || !now.visible || (parent && shownById.get(parent.id.value)!.layout.kind !== "none") || isAnchored(now) || (inInstance(node) && node.kind !== "instance")) return null;
    boxes.push({ id, ...turnedBounds(box) });
    if (!selectionBlockIn(shownById, id).ok) stays.add(id);
  }
  if (boxes.some((box) => Math.min(box.width, box.height) * zoom < SMALLEST_LAYER_PX)) return null;
  const even = evenOf(boxes);
  if (!even) return null;
  const parentId = nodes[0]!.parent_id?.value ?? null;
  const locked = page.nodes.flatMap((node) => {
    const box = node.locked && node.visible && (node.parent_id?.value ?? null) === parentId ? scene.get(node.id.value) : undefined;
    return box ? [{ id: node.id.value, ...turnedBounds(box) }] : [];
  });
  return { kind: "even", even, boxes, stays, locked };
}

function repeatableOf(document: Document, base: Page, selection: readonly string[], sceneNodes: readonly SceneBox[], zoom: number): Repeatable | null {
  const page = shownPage(document, base, sceneNodes);
  const node = selection.length === 1 ? page.nodes.find((item) => item.id.value === selection[0]) : undefined;
  const box = node ? sceneNodes.find((item) => item.id === node.id.value) : undefined;
  if (!node || !box || !node.visible || isLaidOut(page, node) || !selectionBlock(page, node.id.value).ok) return null;
  const inInstance = (id: string | undefined): boolean => {
    const parent = id === undefined ? undefined : page.nodes.find((item) => item.id.value === id);
    return parent !== undefined && (parent.kind === "instance" || inInstance(parent.parent_id?.value));
  };
  if (inInstance(node.parent_id?.value) || Math.min(box.width, box.height) * zoom < SMALLEST_LAYER_PX) return null;
  return { id: node.id.value, cover: turnedBounds(box) };
}

/** The columns and rows a drag of the grid handle has reached, held to the most one step may make. */
function reached(cover: Rect, moved: { x: number; y: number }): { columns: number; rows: number; full: boolean } {
  const count = (by: number, size: number) => 1 + Math.floor(Math.max(0, by) / (size + REPEAT_GAP) + 0.5);
  let columns = count(moved.x, cover.width);
  let rows = count(moved.y, cover.height);
  const full = columns * rows - 1 > REPEAT_LIMIT;
  // The longer side gives way first, so the grid keeps about the shape of the drag.
  while (columns * rows - 1 > REPEAT_LIMIT) {
    if (columns >= rows) columns -= 1;
    else rows -= 1;
  }
  return { columns, rows, full };
}

/** The boxes moved to their new places, as operations on the layers: a move on the page, in the parent's own axes. */
function moveOperations(page: Page, sceneNodes: readonly SceneBox[], boxes: readonly TidyBox[], places: Places): Operation[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const turnOf = new Map(sceneNodes.map((box) => [box.id, box.rotation ?? 0]));
  const round = (value: number) => Math.round(value * 10000) / 10000;
  return boxes.flatMap((box) => {
    const to = places.get(box.id);
    const node = byId.get(box.id);
    if (!to || !node) return [];
    const turn = (node.parent_id && turnOf.get(node.parent_id.value)) || 0;
    const by = turnPoint({ x: to.x - box.x, y: to.y - box.y }, { x: 0, y: 0 }, -turn);
    if (Math.abs(by.x) < 1e-4 && Math.abs(by.y) < 1e-4) return [];
    return [{ kind: "UpdateNode" as const, id: node.id, patch: { geometry: { ...node.geometry, x: round(node.geometry.x + by.x), y: round(node.geometry.y + by.y) } } }];
  });
}

export function useSpacingTool(options: SpacingToolOptions) {
  const { t } = useI18n();
  const { document, page, selection, sceneNodes, camera } = options;
  const zoom = camera.zoom;
  const subject = React.useMemo(
    () => (options.shown && page && sceneNodes ? subjectOf(document, page, selection, sceneNodes, zoom, options.grids) : null),
    [options.shown, document, page, selection, sceneNodes, zoom, options.grids],
  );
  const repeatable = React.useMemo(
    () => (options.shown && page && sceneNodes ? repeatableOf(document, page, selection, sceneNodes, zoom) : null),
    [options.shown, page, selection, sceneNodes, zoom],
  );
  const dragRef = React.useRef<Drag | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  // The number field belongs to the document, the choice and the zoom it was opened on.
  const fieldOf = React.useMemo(() => ({}), [document, selection, zoom]);
  const [field, setField] = useStateOf<Field | null>(fieldOf, null);
  /** The evenly spaced layer under the pointer: only it has its dot, so none covers a layer at rest. */
  const [pointed, setPointed] = React.useState<string | null>(null);

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = options.viewRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };
  const batchOf = (operations: Operation[]): CanvasBatch | null =>
    operations.length === 0 ? null : withFittedGroups(document, { expected_revision: document.manifest.revision, operations }, sceneNodes);

  /** Where a point of the frame, counted before its turn, is on the screen. */
  const onScreen = (box: SceneBox, x: number, y: number) => {
    const centre = centreOf(box);
    const point = turnPoint({ x: box.x + x, y: box.y + y }, centre, box.rotation ?? 0);
    return worldToScreen(camera, point.x, point.y);
  };

  const layoutDraft = (subject: Extract<Subject, { kind: "layout" }>, handle: LayoutHandle, layout: Auto): Omit<Draft, "chip"> & { text: string } => {
    // The values in use are the ones drawn; a value whose token stays keeps what the layer says of its own.
    const own = subject.node.layout as Auto;
    const sides = handle.kind === "padding" ? (["top", "right", "bottom", "left"] as const).filter((side) => layout.padding[side] !== subject.layout.padding[side]) : [];
    const changed: LayoutValue[] = handle.kind === "padding" ? ["padding", ...sides.map((side) => `padding_${side}` as const)] : [handle.field!];
    // Without the token of the whole padding every side stays as it is drawn.
    const padding = subject.node.token_bindings?.padding ? layout.padding : { ...own.padding, ...Object.fromEntries(sides.map((side) => [side, layout.padding[side]])) };
    const next = {
      ...own,
      ...(handle.kind === "padding" ? { padding } : {}),
      ...(handle.field === "gap" ? { gap: layout.gap } : {}),
      ...(handle.field === "row_gap" && "row_gap" in layout ? { row_gap: layout.row_gap } : {}),
    } as Auto;
    const value = handle.kind === "padding" ? layout.padding[handle.side!] : handle.field === "row_gap" && "row_gap" in layout ? layout.row_gap : layout.gap;
    const edit = layoutEdit(subject.node, next, changed);
    const set = t(handle.kind === "padding" ? "space.paddingSet" : "space.gapSet", { value });
    return { batch: batchOf(edit.operations), said: edit.released ? `${set} ${t("space.released")}` : set, text: String(value) };
  };

  const draftOf = (drag: Drag, event: PointerLike): Draft => {
    const { subject, key, repeat } = drag;
    const at = local(event);
    const chip = (text: string) => ({ x: at.x, y: at.y, text });
    const moved = { x: (event.clientX - drag.startX) / zoom, y: (event.clientY - drag.startY) / zoom };
    if (repeat) {
      const { columns, rows, full } = reached(repeat.cover, moved);
      const whole = options.whole();
      const built = columns * rows > 1 ? repeatCommand({ document, pageId: options.pageId, id: repeat.id, columns, rows, gap: REPEAT_GAP, sceneNodes, whole }) : null;
      const copies = Array.from({ length: columns * rows - 1 }, (_, index) => {
        const [column, row] = [(index + 1) % columns, Math.floor((index + 1) / columns)];
        return { ...repeat.cover, x: repeat.cover.x + column * repeatStep(repeat.cover.width, REPEAT_GAP, whole), y: repeat.cover.y + row * repeatStep(repeat.cover.height, REPEAT_GAP, whole) };
      });
      return {
        batch: built?.ok ? built.batch : null,
        said: built ? built.message : "",
        chip: chip(full ? t("repeat.chipLimit", { columns, rows }) : `${columns} × ${rows}`),
        copies,
      };
    }
    if (!subject) return { batch: null, said: "", chip: null };
    if (subject.kind === "layout") {
      const handle = subject.handles.find((item) => item.key === key)!;
      const delta = turnPoint(moved, { x: 0, y: 0 }, -(subject.box.rotation ?? 0));
      const layout = layoutAfter(subject.layout, handle, delta, { shift: event.shiftKey, alt: event.altKey });
      const { text, ...rest } = layoutDraft(subject, handle, layout);
      // Nothing changed: the layout the layer says of its own is left alone, and so is its token.
      const same = JSON.stringify(layout) === JSON.stringify(subject.layout);
      return { ...rest, batch: same ? null : rest.batch, chip: chip(text) };
    }
    const { even, boxes, stays, locked } = subject;
    let places: Places = new Map();
    let text = "";
    /** What is said once the layers have moved. */
    let said: (moved: number) => string = () => "";
    if (key.startsWith("between-")) {
      const [, axis, index] = key.split("-") as [string, "x" | "y", string];
      const base = even.gaps[axis]!;
      const gap = draggedSpace(base, moved[axis] / (Number(index) + 0.5));
      if (gap !== base) places = respaced(even, axis, gap, options.whole(), stays, locked);
      const name = (id: string) => layerWord(page?.nodes.find((node) => node.id.value === id)?.name ?? id);
      const pairs = unmetGaps(even, axis, gap, options.whole(), places).map(([a, b]) => `${name(a)} – ${name(b)}`);
      said = (count) => [
        t("arrange.spaced", { gap, count }),
        pairs.length > 0 ? t("arrange.gapInTheWay", { pairs: pairs.slice(0, 3).join(", ") + (pairs.length > 3 ? ", …" : "") }) : "",
      ].filter(Boolean).join(" ");
      text = String(gap);
    } else {
      const source = key.slice("swap-".length);
      const world = { x: camera.x + at.x / zoom, y: camera.y + at.y / zoom };
      const under = boxes.find((box) => box.id !== source && world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height);
      if (under && !stays.has(under.id) && !stays.has(source)) places = swapped(even, source, under.id, options.whole(), stays, locked);
      said = () => t("space.swapped");
    }
    // The outlines go along: every chosen layer, where it would be then.
    const drawn = new Map((sceneNodes ?? []).map((box) => [box.id, box]));
    options.onPreviewBoxes(
      places.size === 0
        ? null
        : new Map(
            boxes.map((box) => {
              const own = drawn.get(box.id)!;
              const to = places.get(box.id);
              return [box.id, { x: own.x + (to ? to.x - box.x : 0), y: own.y + (to ? to.y - box.y : 0), width: own.width, height: own.height }];
            }),
          ),
    );
    const operations = page ? moveOperations(page, sceneNodes ?? [], boxes, places) : [];
    return { batch: batchOf(operations), said: said(operations.length), chip: text ? chip(text) : null };
  };

  const point = (event: PointerLike) => {
    if (subject?.kind !== "even" || event.pointerType === "touch") return setPointed(null);
    const at = local(event);
    const world = { x: camera.x + at.x / zoom, y: camera.y + at.y / zoom };
    setPointed(subject.boxes.find((box) => world.x >= box.x && world.x <= box.x + box.width && world.y >= box.y && world.y <= box.y + box.height)?.id ?? null);
  };

  const stop = () => {
    dragRef.current = null;
    setDraft(null);
    options.onPreviewBoxes(null);
  };

  const commit = (batch: CanvasBatch, said: string): boolean => {
    const applied = options.onCommand(batch);
    options.report(applied.ok ? said : commandErrorText(applied.error));
    return applied.ok;
  };

  /** A press on a handle. Returns true when it was taken. */
  const onPointerDown = (event: PointerLike): boolean => {
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-space-handle]") : null;
    const key = element?.dataset.spaceHandle;
    const repeat = key === "repeat" ? repeatable : null;
    if (!key || (!repeat && !subject) || event.pointerType === "touch") return false;
    setField(null);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, key, subject, repeat, moved: false };
    return true;
  };

  const onPointerMove = (event: PointerLike): boolean => {
    const drag = dragRef.current;
    if (!drag) point(event);
    if (!drag || drag.pointerId !== event.pointerId) return false;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return true;
    drag.moved = true;
    const next = draftOf(drag, event);
    setDraft(next);
    options.showLive(next.batch?.operations ?? []);
    return true;
  };

  const onPointerUp = (event: PointerLike): boolean => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return false;
    const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= DRAG_THRESHOLD_PX;
    const next = moved ? draftOf(drag, event) : null;
    stop();
    if (next?.batch) {
      options.endLive(false);
      if (!commit(next.batch, next.said)) options.endLive(true);
    } else options.endLive(true);
    // A click on a gap or padding opens its number.
    if (!moved && !drag.repeat && drag.subject?.kind === "layout") {
      const handle = drag.subject.handles.find((item) => item.key === drag.key)!;
      const layout = drag.subject.layout;
      const value = handle.kind === "padding" ? layout.padding[handle.side!] : handle.field === "row_gap" && "row_gap" in layout ? layout.row_gap : layout.gap;
      setField({ key: drag.key, subject: drag.subject, handle, text: String(value) });
    }
    return true;
  };

  const cancel = (): boolean => {
    if (!dragRef.current) return false;
    stop();
    options.endLive(true);
    return true;
  };

  const onKeyDown = (event: KeyLike): boolean => {
    if (!dragRef.current || event.key !== "Escape") return false;
    event.preventDefault();
    event.stopPropagation();
    cancel();
    options.report(t("space.cancelled"));
    return true;
  };

  const fieldLabel = (handle: LayoutHandle): string =>
    handle.side
      ? t(({ top: "space.topPadding", right: "space.rightPadding", bottom: "space.bottomPadding", left: "space.leftPadding" } as const)[handle.side])
      : t(handle.field === "row_gap" ? "space.rowGap" : "space.gap");

  const enter = (open: Field) => {
    const value = Number(open.text.trim().replace(",", "."));
    setField(null);
    options.viewRef.current?.focus();
    if (!Number.isFinite(value) || value < 0 || open.text.trim() === "") {
      options.report(t("space.badValue"));
      return;
    }
    const layout = open.subject.layout;
    const next = (open.handle.side ? { ...layout, padding: { ...layout.padding, [open.handle.side]: value } } : { ...layout, [open.handle.field!]: value }) as Auto;
    if (JSON.stringify(next) === JSON.stringify(layout)) return;
    const { batch, said } = layoutDraft(open.subject, open.handle, next);
    if (batch) commit(batch, said);
  };

  const handles: React.ReactNode[] = [];
  /** The middles of the handles on the screen: the size of the selection is not drawn over them. */
  const middles: { x: number; y: number }[] = [];
  if (subject?.kind === "layout") {
    const turn = subject.box.rotation ?? 0;
    for (const handle of subject.handles) {
      const at = onScreen(subject.box, handle.x, handle.y);
      middles.push(at);
      const narrow = handle.kind === "gap" && handle.gap! * zoom < NARROW_GAP_PX;
      handles.push(
        <span
          key={handle.key}
          data-space-handle={handle.key}
          data-space-axis={handle.axis}
          className={`lh-canvas-space lh-canvas-space--${handle.kind}${narrow ? " lh-canvas-space--narrow" : ""}`}
          style={{
            left: at.x,
            top: at.y,
            transform: `translate(-50%, -50%)${turn ? ` rotate(${turn}deg)` : ""}`,
            ...(turn ? { cursor: cursorOf(handle.axis, turn) } : {}),
            ...(narrow ? { [handle.axis === "x" ? "height" : "width"]: Math.max(16, handle.length! * zoom) } : {}),
          }}
        />,
      );
    }
  } else if (subject) {
    const { even, boxes } = subject;
    const all = (axis: "x" | "y") => [startOf(boxes, axis), endOf(boxes, axis)] as const;
    for (const axis of ["x", "y"] as const) {
      const gap = even.gaps[axis];
      if (gap === undefined) continue;
      const groups = axis === "x" ? even.columns : even.rows;
      const [from, to] = all(axis === "x" ? "y" : "x");
      groups.slice(1).forEach((group, index) => {
        const along = (endOf(groups[index]!, axis) + startOf(group, axis)) / 2;
        const at = worldToScreen(camera, axis === "x" ? along : (from + to) / 2, axis === "x" ? (from + to) / 2 : along);
        const narrow = gap * zoom < NARROW_GAP_PX;
        const key = `between-${axis}-${index}`;
        middles.push(at);
        handles.push(
          <span
            key={key}
            data-space-handle={key}
            data-space-axis={axis}
            className={`lh-canvas-space lh-canvas-space--gap${narrow ? " lh-canvas-space--narrow" : ""}`}
            style={{ left: at.x, top: at.y, transform: "translate(-50%, -50%)", ...(narrow ? { [axis === "x" ? "height" : "width"]: Math.max(16, (to - from) * zoom) } : {}) }}
          />,
        );
      });
    }
    for (const box of boxes) {
      if (box.id !== pointed || subject.stays.has(box.id)) continue;
      const at = worldToScreen(camera, box.x + box.width / 2, box.y + box.height / 2);
      middles.push(at);
      handles.push(<span key={`swap-${box.id}`} data-space-handle={`swap-${box.id}`} className="lh-canvas-space lh-canvas-space--swap" style={{ left: at.x, top: at.y, transform: "translate(-50%, -50%)" }} />);
    }
  }

  if (repeatable) {
    const { cover } = repeatable;
    const corner = worldToScreen(camera, cover.x + cover.width, cover.y + cover.height);
    middles.push({ x: corner.x + REPEAT_OUT_PX, y: corner.y + REPEAT_OUT_PX });
    handles.push(<span key="repeat" data-space-handle="repeat" className="lh-canvas-space lh-canvas-space--repeat" style={{ left: corner.x + REPEAT_OUT_PX, top: corner.y + REPEAT_OUT_PX, transform: "translate(-50%, -50%)" }} />);
  }

  const fieldAt = field ? onScreen(field.subject.box, field.handle.x, field.handle.y) : null;
  const overlay = (
    <>
      {draft === null ? <div aria-hidden="true">{handles}</div> : null}
      {draft?.copies?.map((copy, index) => {
        const origin = worldToScreen(camera, copy.x, copy.y);
        return <div key={index} className="lh-canvas-repeat-copy" aria-hidden="true" style={{ left: origin.x, top: origin.y, width: copy.width * zoom, height: copy.height * zoom }} />;
      })}
      {draft?.chip ? (
        <span className="lh-canvas-space-chip" style={{ left: draft.chip.x, top: draft.chip.y }} data-testid="canvas-space-chip">
          {draft.chip.text}
        </span>
      ) : null}
      {field && fieldAt ? (
        <input
          className="lh-canvas-space-field"
          style={{ left: fieldAt.x, top: fieldAt.y }}
          inputMode="decimal"
          aria-label={fieldLabel(field.handle)}
          autoFocus
          value={field.text}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setField({ ...field, text: event.currentTarget.value })}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onBlur={() => setField(null)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") enter(field);
            else if (event.key === "Escape") {
              setField(null);
              options.viewRef.current?.focus();
            }
          }}
        />
      ) : null}
    </>
  );

  const onPointerLeave = () => setPointed(null);

  return { onPointerDown, onPointerMove, onPointerUp, onPointerLeave, onKeyDown, cancel, overlay, dragging: draft !== null, middles };
}
