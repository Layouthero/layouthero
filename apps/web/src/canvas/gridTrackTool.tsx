// V5-W02, B088: the columns and rows of a chosen grid on the canvas. A header says the size of each, a drag of a
// header moves the size, a drag of a line sets it in pixels, a double click on a line gives the usual size back, and
// a plus adds one. The inspector does all of it for the keyboard and for a finger.
import * as React from "react";
import { shownPage } from "./drawnRange.ts";
import { columnTracksOf, rowTracksOf, type ApplyResult, type BreakpointRange, type CommandResult, type Document, type GridTrack, type LayoutGrid, type Node, type Operation, type Page } from "@layouthero/core";
import type { RendererGrid, RendererScene, RustRenderer } from "@layouthero/renderer";
import { Plus } from "lucide-react";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { worldToScreen } from "./camera.ts";
import { cellAtPoint, moveCellCursor, rectangleOf, type Cell, type CellSelection } from "./cellSelection.ts";
import { escapeFrameFromCellsMarking, buildFrameFromCellsJudged, clearFrameFromCellsRectangle, frameFromCellsDone, frameFromCellsName, frameFromCellsRefusal, setFrameFromCellsMarking, setFrameFromCellsRectangle, setFrameFromCellsBlocked, useFrameFromCellsMarking, type MarkingBlock } from "./frameFromCellsUi.ts";
import { judgeFrameFromCells } from "./frameFromCellsJudge.ts";
import { addTrack, gridEditOperations, moveTrack, setTrack, type TrackAxis, type TrackChange } from "./gridTrackEdits.ts";
import { ownLayoutAtThisWidth } from "./gridDrop.ts";
import { trackText } from "./GridTracksInspector.tsx";
import { withFittedGroups } from "./groupFit.ts";
import { newlyUnderLocked, underLockedMessage } from "./gridUnderLocked.ts";
import { RULER_SIZE } from "./Rulers.tsx";
import { selectionBlock } from "./selection.ts";
import { centreOf, turnPoint } from "./turnedBox.ts";
import type { Camera, CanvasBatch, SceneBox } from "./types.ts";

/** Below this size on the screen the headers would cover the grid. */
const SMALLEST_GRID_PX = 96;
/** How far a press travels before it is a drag; the same as for layers. */
const DRAG_THRESHOLD_PX = 3;
/** The least a header takes, so that an empty row can be aimed at. */
const SMALLEST_HEAD_PX = 24;
/** A header cut to less than this is left out. */
const SLIVER_PX = 12;
/** The thickness of the headers and how far they stand from the grid, clear of the name of the frame. */
const COLUMN_HEAD_PX = 20;
const COLUMN_HEAD_OUT_PX = 24;
/** Its words are written downwards, so it fits the margin that "Zoom to fit" leaves. */
const ROW_HEAD_PX = 18;
/** The plus for a finger. */
const TOUCH_ADD_PX = 44;
const ROW_HEAD_OUT_PX = 6;
/** Room a header needs from the top of the canvas while the bar of the widths is there. */
const TOP_EDGE_PX = 52;
/** Free room between a header and what it must not cover, such as the name of the frame. */
const HEAD_GAP_PX = 4;
/** The width of the strip a line can be taken by. */
const LINE_PX = 8;
/** Lines closer than this on the screen would leave the frame no room to be taken by: they are left out. */
const SMALLEST_PITCH_PX = 3 * LINE_PX;

interface Subject {
  node: Node;
  box: SceneBox;
  layout: LayoutGrid;
  children: Node[];
  lines: RendererGrid;
}

/** A rectangle in the view, with its edges on screen: what a header must stay clear of. */
interface RectPx {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  kind: "line" | "head";
  axis: TrackAxis;
  index: number;
  /** The grid as it was when the press began: the picture moves under the pointer. */
  subject: Subject;
  /** The same as the page held it, see `heldGrid`. */
  was: string | null;
  moved: boolean;
}

interface Draft {
  operations: Operation[];
  said: string;
  chip: { x: number; y: number; text: string };
  target: string | null;
}

export interface GridTrackToolOptions {
  document: Document;
  page: Page | null;
  selection: readonly string[];
  sceneNodes: readonly SceneBox[] | null;
  grids: readonly RendererGrid[] | undefined;
  camera: Camera;
  viewRef: React.RefObject<HTMLElement | null>;
  /** False: the canvas is busy with something else, so nothing is shown. */
  shown: boolean;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  showLive: (operations: readonly Operation[]) => void;
  endLive: (restore: boolean) => void;
  report: (message: string) => void;
  /** The canvas renderer, so the judge draws with the engine the canvas already opened. */
  renderer?: RustRenderer | null;
}

type PointerLike = { clientX: number; clientY: number; pointerId: number; pointerType?: string; shiftKey?: boolean; target: EventTarget | null };
type KeyLike = { key: string; shiftKey?: boolean; preventDefault: () => void; stopPropagation: () => void };

interface CellDrag {
  pointerId: number;
  anchor: Cell;
  subject: Subject;
}

function subjectOf(page: Page, shown: Page, selection: readonly string[], sceneNodes: readonly SceneBox[], grids: readonly RendererGrid[], zoom: number, breakpoints: readonly BreakpointRange[] | undefined): Subject | null {
  if (selection.length !== 1) return null;
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const node = byId.get(selection[0]!);
  const box = sceneNodes.find((item) => item.id === selection[0]);
  const lines = grids.find((item) => item.id === selection[0]);
  if (!node || !box || !lines || node.layout.kind !== "grid" || !selectionBlock(shown, node.id.value).ok) return null;
  const inInstance = (item: Node): boolean => item.kind === "instance" || (item.parent_id ? inInstance(byId.get(item.parent_id.value)!) : false);
  // A width of the page with a layout of its own draws other columns and rows than the layer says, and what is done
  // here would change the other widths unseen: they are not edited here.
  if (inInstance(node) || lines.columns.length !== node.layout.columns || ownLayoutAtThisWidth(node, byId, sceneNodes, breakpoints)) return null;
  if (Math.min(box.width, box.height) * zoom < SMALLEST_GRID_PX) return null;
  return { node, box, layout: node.layout, lines, children: node.children.flatMap((id) => byId.get(id.value) ?? []) };
}

/** What a drag writes over: the layout of the grid and the layers it holds. Null when it cannot be edited. */
function heldGrid(page: Page | null, shown: Page | null, id: string): string | null {
  const node = page?.nodes.find((item) => item.id.value === id);
  if (!page || !shown || !node || !selectionBlock(shown, id).ok) return null;
  // A drag writes the cells and spans of the layers it holds, so a change of those by someone else under the drag
  // drops it too, not only a change of the layout or the list.
  const held = node.children.map((child) => {
    const held = page.nodes.find((item) => item.id.value === child.value);
    return held ? [held.id.value, held.grid_cell ?? null, held.grid_span ?? null, held.locked, held.visible, held.keeps_space ?? null, held.placement ?? null] : null;
  });
  return JSON.stringify([node.layout, held]);
}

/** Where headers stand along one side, in screen px from the start of the box; none is smaller than can be aimed at. */
function spread(lines: readonly [number, number][], zoom: number): { start: number; size: number }[] {
  let end = -Infinity;
  return lines.map(([start, size]) => {
    const at = Math.max(end, start * zoom);
    const length = Math.max(SMALLEST_HEAD_PX, size * zoom);
    end = at + length;
    return { start: at, size: length };
  });
}

export function useGridTrackTool(options: GridTrackToolOptions) {
  const { t, locale } = useI18n();
  const addSize = useMediaQuery("(pointer: coarse)", false) ? TOUCH_ADD_PX : COLUMN_HEAD_PX;
  const { document, page, selection, sceneNodes, grids, camera } = options;
  const zoom = camera.zoom;
  const breakpoints = document.manifest.breakpoints ?? undefined;
  // During a drag the picture is drawn without being stored: the lines of that picture, so the headers go along.
  const [live, setLive] = React.useState<readonly RendererGrid[] | null>(null);
  const subject = React.useMemo(
    () => (options.shown && page && sceneNodes && grids ? subjectOf(page, shownPage(document, page, sceneNodes), selection, sceneNodes, grids, zoom, breakpoints) : null),
    [options.shown, page, selection, sceneNodes, grids, zoom, breakpoints],
  );
  const dragRef = React.useRef<Drag | null>(null);
  /** A drag keeps the headers even while the document it draws has no picture of its own. */
  const held = dragRef.current?.subject ?? subject;
  /** Where the name, handles and size chip of the chosen grid lie in the view, so no header covers them. */
  const [headerObstacles, setHeaderObstacles] = React.useState<{ id: string; boxes: RectPx[] } | null>(null);
  React.useLayoutEffect(() => {
    const view = options.viewRef.current;
    const id = held?.node.id.value;
    if (!view || !id) {
      setHeaderObstacles((now) => (now === null ? now : null));
      return;
    }
    const origin = view.getBoundingClientRect();
    const left = origin.left + view.clientLeft;
    const top = origin.top + view.clientTop;
    const boxOf = (element: Element): RectPx | null => {
      const rect = element.getBoundingClientRect();
      if (rect.width <= 0 && rect.height <= 0) return null;
      return { left: rect.left - left, top: rect.top - top, right: rect.right - left, bottom: rect.bottom - top };
    };
    const name = [...view.querySelectorAll(".lh-frame-name")].find((element) => element.getAttribute("data-frame-name") === id);
    const chip = view.querySelector('[data-testid="selection-chip"]');
    const boxes = [
      ...(name ? [boxOf(name)] : []),
      ...(chip ? [boxOf(chip)] : []),
      ...[...view.querySelectorAll("[data-handle], [data-turn], .lh-canvas-space, .lh-canvas-round")].map(boxOf),
    ].filter((box): box is RectPx => box !== null);
    const next = { id, boxes };
    setHeaderObstacles((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  });
  /** A rectangle of cells marked on the canvas, and whether its action is offered. */
  const [cellSelection, setCellSelection] = React.useState<CellSelection | null>(null);
  const [cellOffered, setCellOffered] = React.useState(false);
  const cellDragRef = React.useRef<CellDrag | null>(null);
  /** A finger just ended a marking gesture: the compatibility click after it must not press the new button. */
  const markingTouchRef = React.useRef(false);
  // Marking is a mode of its own: only while it is on for this grid do pointer and keys mean cells.
  const marking = useFrameFromCellsMarking();
  const markingActive = marking.on && subject !== null && marking.gridId === subject.node.id.value;
  /** Marks a range, on the canvas and in the number fields. */
  const markCells = (selection: CellSelection) => {
    setCellSelection(selection);
    if (subject) setFrameFromCellsRectangle(rectangleOf(selection), subject.node.id.value);
  };
  const [draft, setDraft] = React.useState<Draft | null>(null);
  /** The line of the last press, which a double click means. */
  const pressedRef = React.useRef<{ axis: TrackAxis; index: number } | null>(null);

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = options.viewRef.current?.getBoundingClientRect();
    return { x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) };
  };

  /** The cell under a pointer, in the grid's own coordinates, or null in a gap or past the grid. */
  const cellAtEvent = (held: Subject, event: { clientX: number; clientY: number }): Cell | null => {
    const at = local(event);
    const centre = centreOf(held.box);
    const world = { x: camera.x + at.x / zoom, y: camera.y + at.y / zoom };
    const point = turnPoint(world, centre, -(held.box.rotation ?? 0));
    return cellAtPoint(held.lines.columns, held.lines.rows, point.x - held.box.x, point.y - held.box.y);
  };

  /** Takes the mark away and keeps the marking mode on. */
  const clearMark = () => {
    cellDragRef.current = null;
    setCellSelection(null);
    setCellOffered(false);
    clearFrameFromCellsRectangle();
  };

  const clearCellSelection = () => {
    clearMark();
  };

  /** Escape in the marking mode, from the canvas or from the button of the action. */
  const escapeMarking = () => {
    // The mark of a drag under way is dropped here too, or its next move would mark it again.
    if (cellSelection) clearMark();
    else escapeFrameFromCellsMarking();
  };

  // The mode is on, and no cell can be marked: the inspector says why. The same grid at any size tells whether only
  // the size on the screen is in the way.
  const blocked = ((): MarkingBlock | null => {
    if (!marking.on || subject || !options.shown || selection[0] !== marking.gridId || !page || !sceneNodes || !grids) return null;
    if (subjectOf(page, shownPage(document, page, sceneNodes), selection, sceneNodes, grids, Infinity, breakpoints)) return "small";
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const node = byId.get(marking.gridId);
    return node && ownLayoutAtThisWidth(node, byId, sceneNodes, breakpoints) ? "width" : null;
  })();
  React.useEffect(() => {
    setFrameFromCellsBlocked(blocked);
  }, [blocked, marking.on, marking.gridId]);

  // A new grid, or the grid going away, takes the marked cells with it.
  React.useEffect(() => {
    clearCellSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject?.node.id.value]);

  // Selecting another layer ends the marking mode.
  React.useEffect(() => {
    if (marking.gridId && selection[0] !== marking.gridId) setFrameFromCellsMarking(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  // The rectangle the number fields hold draws the same range on the canvas while the mode is on.
  React.useEffect(() => {
    if (!markingActive) return;
    // Cleared from outside the canvas, by Escape at the inspector button.
    if (!marking.rectangle) {
      setCellSelection(null);
      setCellOffered(false);
      return;
    }
    setCellSelection({
      anchor: { column: marking.rectangle.column - 1, row: marking.rectangle.row - 1 },
      focus: { column: marking.rectangle.column + marking.rectangle.columns - 2, row: marking.rectangle.row + marking.rectangle.rows - 2 },
    });
  }, [markingActive, marking.rectangle]);

  // The mode going off takes any mark with it.
  React.useEffect(() => {
    if (!marking.on) {
      setCellSelection(null);
      setCellOffered(false);
    }
  }, [marking.on]);

  // While the mode is on, one finger stays with the marking: the browser must not take the drag for a
  // scroll, which would cancel it and leave a half-made range. Two fingers are left to the browser,
  // which moves and zooms the canvas as it does without the mode; the cancel that comes with it ends
  // the marking. The compatibility click after a marking tap is cancelled too, so it does not press
  // the button that just appeared under the finger.
  React.useEffect(() => {
    const view = options.viewRef.current;
    if (!view || !markingActive) return;
    const onMove = (event: TouchEvent) => {
      if (event.touches.length === 1) event.preventDefault();
    };
    const onEnd = (event: TouchEvent) => {
      if (markingTouchRef.current) {
        markingTouchRef.current = false;
        event.preventDefault();
      }
    };
    const onStart = () => {
      markingTouchRef.current = false;
    };
    view.addEventListener("touchmove", onMove, { passive: false });
    view.addEventListener("touchend", onEnd, { passive: false });
    view.addEventListener("touchstart", onStart);
    return () => {
      view.removeEventListener("touchmove", onMove);
      view.removeEventListener("touchend", onEnd);
      view.removeEventListener("touchstart", onStart);
    };
  }, [markingActive, options.viewRef]);

  React.useLayoutEffect(() => {
    if (cellOffered) window.document.querySelector<HTMLElement>('[data-testid="canvas-frame-from-cells"]')?.focus();
  }, [cellOffered]);

  const frameFromCellsAction = async () => {
    if (!subject || !cellSelection || !page) return;
    const name = frameFromCellsName(t, page);
    const input = { document, pageId: page.id.value, gridId: subject.node.id.value, rectangle: rectangleOf(cellSelection), name };
    const built = options.renderer
      ? judgeFrameFromCells({ ...input, renderer: options.renderer })
      : await buildFrameFromCellsJudged(document, page.id.value, subject.node.id.value, rectangleOf(cellSelection), name);
    if (!built.ok) {
      options.report(frameFromCellsRefusal(t, built.refusal));
      return;
    }
    const applied = options.onCommand(built.batch);
    if (!applied.ok) {
      options.report(commandErrorText(applied.error));
      return;
    }
    options.report(frameFromCellsDone(t, locale, name, built.stayed, built.fixedTracks, built.fixedParentTracks));
    clearCellSelection();
  };

  const sizeName = (axis: TrackAxis, index: number) => t(axis === "column" ? "gridTracks.column" : "gridTracks.row", { index: index + 1 });
  /** A header is narrow: it says whole pixels, and its title and the inspector say the rest. */
  const headText = (track: GridTrack) => trackText(t, locale, track.kind === "px" ? { kind: "px", value: Math.round(track.value ?? 0) } : track);

  const commit = (grid: Node, next: LayoutGrid | null, children: readonly Node[], said: string, change?: TrackChange): boolean => {
    if (!next) return false;
    const batch = { expected_revision: document.manifest.revision, operations: gridEditOperations(grid, next, children, undefined, change) }; 
    const applied = options.onCommand(withFittedGroups(document, batch, sceneNodes));
    options.report(applied.ok ? withWarning(said, grid, children, batch.operations) : commandErrorText(applied.error));
    return applied.ok;
  };

  /** What was done, and after it the layers it put under a locked one. */
  const withWarning = (said: string, grid: Node, children: readonly Node[], operations: readonly Operation[]) =>
    grid.layout.kind === "grid" ? [said, underLockedMessage(locale, newlyUnderLocked({ id: grid.id, layout: grid.layout }, children, operations))].filter(Boolean).join(" ") : said;

  const draftOf = (drag: Drag, event: PointerLike): Draft => {
    const { axis, index, kind } = drag;
    const { node, box, layout, children, lines } = drag.subject;
    const chip = (text: string) => ({ ...local(event), text });
    const side = axis === "column" ? "x" : "y";
    const list = axis === "column" ? lines.columns : lines.rows;
    let next: LayoutGrid | null = null;
    let said = "";
    let text = "";
    let target: string | null = null;
    let change: TrackChange | undefined;
    if (kind === "line") {
      const moved = { x: (event.clientX - drag.startX) / zoom, y: (event.clientY - drag.startY) / zoom };
      const raw = Math.max(0, list[index]![1] + turnPoint(moved, { x: 0, y: 0 }, -(box.rotation ?? 0))[side]);
      // Whole px, as every other size a drag makes; a fraction is typed.
      const size = Math.round(raw);
      next = setTrack(layout, axis, children, index, { kind: "px", value: size });
      text = `${size} px`;
      said = `${sizeName(axis, index)}: ${text}`;
    } else {
      // Where the pointer is inside the box, before its turn.
      const at = local(event);
      const centre = centreOf(box);
      const world = { x: camera.x + at.x / zoom, y: camera.y + at.y / zoom };
      const point = turnPoint(world, centre, -(box.rotation ?? 0));
      const along = point[side] - box[side];
      const found = list.findIndex(([start, size]) => along < start + size);
      const to = found === -1 ? list.length - 1 : found;
      next = moveTrack(layout, axis, children, index, to);
      target = `${axis}-${to}`;
      text = sizeName(axis, to);
      said = t("gridTracks.moved");
      change = { kind: "move", axis, from: index, to };
    }
    return { operations: next ? gridEditOperations(node, next, children, undefined, change) : [], said, chip: chip(text), target };
  };

  const stop = () => {
    dragRef.current = null;
    setDraft(null);
    setLive(null);
  };

  /** A press on a line or a header. Returns true when it was taken. */
  const onPointerDown = (event: PointerLike): boolean => {
    // A press on the frame-from-cells button is a press on the button, not on the cell below it:
    // taking it here would take the marked range away before the click lands.
    if (event.target instanceof Element && event.target.closest('[data-testid="canvas-frame-from-cells"]')) return false;
    pressedRef.current = null;
    const element = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-track-line], [data-track-head]") : null;
    if (element && subject) {
      const kind = element.dataset.trackLine ? "line" : "head";
    const [axis, index] = (element.dataset.trackLine ?? element.dataset.trackHead)!.split("-") as [TrackAxis, string];
    // A finger moves the canvas. A header stands outside the grid, so a tap on it must not let the grid go.
    // In the marking mode a finger on a line is taken too, so the grid is not let go there either.
    if (event.pointerType === "touch") return markingActive || kind === "head";
      if (kind === "line") pressedRef.current = { axis, index: Number(index) };
      dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, kind, axis, index: Number(index), subject, was: heldGrid(page, page && shownPage(document, page, sceneNodes), subject.node.id.value), moved: false };
      return true;
    }
    // A press on a cell marks it, occupied or not: a drag widens the range, Shift + click takes a second cell.
    if (!markingActive) return false;
    // A second finger ends the marking of the drag under way: two fingers are for the canvas, not a new range.
    if (event.pointerType === "touch" && cellDragRef.current && cellDragRef.current.pointerId !== event.pointerId) {
      clearMark();
      return true;
    }
    const cell = cellAtEvent(subject, event);
    if (!cell) return false;
    if (event.shiftKey && cellSelection) {
      cellDragRef.current = { pointerId: event.pointerId, anchor: cellSelection.anchor, subject };
      markCells({ anchor: cellSelection.anchor, focus: cell });
    } else {
      cellDragRef.current = { pointerId: event.pointerId, anchor: cell, subject };
      markCells({ anchor: cell, focus: cell });
    }
    setCellOffered(false);
    return true;
  };

  const onPointerMove = (event: PointerLike): boolean => {
    const cellDrag = cellDragRef.current;
    if (cellDrag && cellDrag.pointerId === event.pointerId) {
      const cell = cellAtEvent(cellDrag.subject, event);
      if (cell) {
        const next = { anchor: cellDrag.anchor, focus: cell };
        setCellSelection(next);
        setFrameFromCellsRectangle(rectangleOf(next), cellDrag.subject.node.id.value);
      }
      return true;
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return false;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return true;
    drag.moved = true;
    pressedRef.current = null;
    const next = draftOf(drag, event);
    setDraft(next);
    options.showLive(next.operations);
    return true;
  };

  const onPointerUp = (event: PointerLike): boolean => {
    if (cellDragRef.current && cellDragRef.current.pointerId === event.pointerId) {
      cellDragRef.current = null;
      if (markingActive) setCellOffered(true);
      if (event.pointerType === "touch") markingTouchRef.current = true;
      return true;
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return false;
    const moved = drag.moved || Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) >= DRAG_THRESHOLD_PX;
    const next = moved ? draftOf(drag, event) : null;
    stop();
    if (!next || next.operations.length === 0) {
      options.endLive(true);
      return true;
    }
    options.endLive(false);
    const batch = { expected_revision: document.manifest.revision, operations: next.operations };
    const applied = options.onCommand(withFittedGroups(document, batch, sceneNodes));
    options.report(applied.ok ? withWarning(next.said, drag.subject.node, drag.subject.children, next.operations) : commandErrorText(applied.error));
    if (!applied.ok) options.endLive(true);
    return true;
  };

  /** A double click on a line gives a column its share of 1 back, and a row its content. */
  const onDoubleClick = (): boolean => {
    const pressed = pressedRef.current;
    if (!pressed || !subject) return false;
    const { axis, index } = pressed;
    const usual: GridTrack = { kind: axis === "column" ? "fr" : "hug" };
    const name = sizeName(axis, index);
    commit(subject.node, setTrack(subject.layout, axis, subject.children, index, usual), subject.children, `${name}: ${trackText(t, locale, usual)}`);
    return true;
  };

  const cancel = (): boolean => {
    pressedRef.current = null;
    const marking = cellDragRef.current !== null;
    if (marking) clearMark();
    if (!dragRef.current) return marking;
    stop();
    options.endLive(true);
    return true;
  };

  // Another person, the assistant or a history step changed the grid under a drag. What the drag holds is of the grid
  // as it was, so storing it would take their change back.
  React.useEffect(() => {
    const drag = dragRef.current;
    if (!drag || heldGrid(page, page && shownPage(document, page, sceneNodes), drag.subject.node.id.value) === drag.was) return;
    cancel();
    if (drag.moved) options.report(t("gridTracks.dragDropped"));
  }, [page]);

  const onKeyDown = (event: KeyLike): boolean => {
    if (markingActive && subject) {
      const next = moveCellCursor(cellSelection, event.key, event.shiftKey ?? false, {
        columns: subject.layout.columns, rows: subject.lines.rows.length,
      });
      if (next) {
        markCells(next);
        setCellOffered(false);
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
      if (event.key === "Enter" && cellSelection) {
        setCellOffered(true);
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
      if (event.key === "Escape") {
        // With something marked the mark goes first; with nothing marked the mode ends.
        escapeMarking();
        event.preventDefault();
        event.stopPropagation();
        return true;
      }
    }
    // The mode is on for the chosen grid, but no cells can be drawn (its picture is not ready, or it is too small on
    // the screen): the keys mean cells all the same, so an arrow must not move the grid itself and Escape ends the mode.
    if (marking.on && !markingActive && selection.length === 1 && selection[0] === marking.gridId
      && (event.key.startsWith("Arrow") || event.key === "Enter" || event.key === "Escape")) {
      if (event.key === "Escape") escapeFrameFromCellsMarking();
      event.preventDefault();
      event.stopPropagation();
      return true;
    }
    if (event.key !== "Escape" || !cancel()) return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  };

  /** A picture drawn during a drag, before anything is stored. */
  const onLiveScene = (scene: RendererScene) => {
    if (dragRef.current) setLive(scene.grids ?? []);
  };

  const overlayOf = (held: Subject) => {
    const { node, box, layout, children } = held;
    const lines = (draft && live?.find((item) => item.id === held.lines.id)) || held.lines;
    const turn = box.rotation ?? 0;
    const centre = centreOf(box);
    /** A rectangle given in screen px from the corner of the box, placed with the turn of the box. */
    const place = (x: number, y: number, width: number, height: number): React.CSSProperties => {
      const middle = turnPoint({ x: box.x + (x + width / 2) / zoom, y: box.y + (y + height / 2) / zoom }, centre, turn);
      const at = worldToScreen(camera, middle.x, middle.y);
      return { left: at.x - width / 2, top: at.y - height / 2, width, height, ...(turn ? { transform: `rotate(${turn}deg)` } : {}) };
    };
    // The headers stand outside the grid: columns above it, rows to its left, or to its right when only that side has
    // room for their words. Columns stand above the name when there is room; else the name keeps its place and they
    // start after it. At the top edge of the view they stay as rulers do.
    const corner = worldToScreen(camera, box.x, box.y);
    const aboveName = -(COLUMN_HEAD_PX + COLUMN_HEAD_OUT_PX);
    const justAbove = -(COLUMN_HEAD_PX + ROW_HEAD_OUT_PX);
    // On a phone an open sheet hides the bar of the widths, and its room is free.
    const root = options.viewRef.current?.closest(".lh-canvas-root");
    const bar = root?.querySelector(".lh-canvas-topbar");
    const topEdge = bar && getComputedStyle(bar).display === "none" ? HEAD_GAP_PX + (root!.querySelector(".lh-canvas-rulers") ? RULER_SIZE : 0) : TOP_EDGE_PX;
    const top = turn
      ? aboveName
      : Math.max(topEdge - corner.y, corner.y + aboveName >= topEdge ? aboveName : justAbove);
    const roomLeft = corner.x - ROW_HEAD_OUT_PX;
    const farSide = box.width * zoom + ROW_HEAD_OUT_PX;
    const roomRight = (options.viewRef.current?.clientWidth ?? 0) - corner.x - farSide;
    const onRight = !turn && roomLeft < ROW_HEAD_PX && roomRight > roomLeft;
    const rowWidth = turn ? ROW_HEAD_PX : Math.max(0, Math.min(ROW_HEAD_PX, onRight ? roomRight : roomLeft));
    const left = onRight ? farSide : turn ? -(ROW_HEAD_PX + ROW_HEAD_OUT_PX) : Math.max(0, roomLeft - rowWidth) - corner.x;
    const obstacles = (headerObstacles?.id === held.node.id.value ? headerObstacles.boxes : []).map((box) => ({
      left: box.left - corner.x,
      top: box.top - corner.y,
      right: box.right - corner.x,
      bottom: box.bottom - corner.y,
    }));
    /** A header's box clear of what it must not cover, in screen px from the corner of the frame. */
    const headBox = (axis: TrackAxis, start: number, length: number) => {
      // A track longer than the frame has a header that stops at the frame's edge: as long as the track it would
      // lie over the frames beside and below.
      const frame = (axis === "column" ? box.width : box.height) * zoom;
      const size = length > frame ? Math.max(0, frame - start) : length;
      if (turn) {
        return axis === "column"
          ? { x: start, y: top, width: size, height: COLUMN_HEAD_PX }
          : { x: left, y: start, width: ROW_HEAD_PX, height: size };
      }
      if (axis === "column") {
        let x = start;
        let right = start + size;
        const low = top;
        const high = top + COLUMN_HEAD_PX;
        for (const obstacle of obstacles) {
          if (obstacle.bottom <= low || obstacle.top >= high) continue;
          const clearLeft = obstacle.left - HEAD_GAP_PX;
          const clearRight = obstacle.right + HEAD_GAP_PX;
          if (right <= clearLeft || x >= clearRight) continue;
          if (clearLeft <= x) x = Math.min(right, clearRight);
          else if (clearRight >= right) right = Math.max(x, clearLeft);
          else if (clearLeft - x <= right - clearRight) x = clearRight;
          else right = clearLeft;
        }
        return { x, y: top, width: Math.max(0, right - x), height: COLUMN_HEAD_PX };
      }
      let y = start;
      let bottom = start + size;
      for (const obstacle of obstacles) {
        if (obstacle.right <= left || obstacle.left >= left + rowWidth) continue;
        const clearTop = obstacle.top - HEAD_GAP_PX;
        const clearBottom = obstacle.bottom + HEAD_GAP_PX;
        if (bottom <= clearTop || y >= clearBottom) continue;
        if (clearTop <= y) y = Math.min(bottom, clearBottom);
        else if (clearBottom >= bottom) bottom = Math.max(y, clearTop);
        else if (clearTop - y <= bottom - clearBottom) y = clearBottom;
        else bottom = clearTop;
      }
      return { x: left, y, width: rowWidth, height: Math.max(0, bottom - y) };
    };
    /** Where the plus starts, along its axis. Very large tracks run far past the frame, or make it larger than the
     * view: it stays at the edge of the frame, and at the edge of the view while the frame starts inside it. It keeps
     * its size, so it steps past a handle of the frame instead of being cut by it. Where the view ends before it fits
     * beside the grid, the plus of the columns goes above their headers. Without room there it stands in their row,
     * as far above the grid as the view lets it, and the header it meets ends before it. */
    const addStart = (axis: TrackAxis, end: number, count: number): { at: number; above?: number } => {
      if (turn) return { at: end + 4 };
      const column = axis === "column";
      const frameEnd = Math.max((column ? box.width : box.height) * zoom, count * SMALLEST_HEAD_PX);
      const view = column ? options.viewRef.current?.clientWidth : options.viewRef.current?.clientHeight;
      const viewEnd = (view ?? 0) - (column ? corner.x : corner.y) - addSize - 4;
      /** What stands in a strip along the axis, `low` to `high` across it, under a plus that starts at `at`. */
      const underIn = (low: number, high: number) => {
        const taken = obstacles
          .filter((item) => (column ? item.bottom > low && item.top < high : item.right > low && item.left < high))
          .map((item): [number, number] => (column ? [item.left, item.right] : [item.top, item.bottom]));
        return (at: number) => taken.find(([from, to]) => at < to + HEAD_GAP_PX && at + addSize > from - HEAD_GAP_PX);
      };
      const beside = column ? underIn(top, top + addSize) : underIn(left, left + Math.max(rowWidth, addSize === TOUCH_ADD_PX ? addSize : 0));
      let at = Math.min(end, frameEnd) + 4;
      for (let item = beside(at); item; item = beside(at)) at = item[1] + HEAD_GAP_PX;
      if (viewEnd <= 0 || at <= viewEnd) return { at };
      const above = top - HEAD_GAP_PX - addSize;
      const across = !column ? undefined : corner.y + above >= topEdge ? above : Math.min(top, Math.max(topEdge - corner.y, -HEAD_GAP_PX - addSize));
      const under = across === undefined ? beside : underIn(across, across + addSize);
      at = viewEnd;
      for (let item = under(at); item; item = under(at)) at = item[0] - HEAD_GAP_PX - addSize;
      return across === undefined ? { at } : { at, above: across };
    };
    /** The plus of the rows keeps a width to press where the headers have none, at the left edge of the view. */
    const addWidth = addSize === TOUCH_ADD_PX ? addSize : !turn && corner.x + box.width * zoom > 0 ? ROW_HEAD_PX : rowWidth;
    // The layout of the draft says what the headers read during a drag.
    const written = draft?.operations.find((op) => op.kind === "SetLayout");
    const drawn = written?.kind === "SetLayout" && written.layout.kind === "grid" ? written.layout : layout;
    const strips: React.ReactNode[] = [];
    const rest = (["column", "row"] as const).map((axis) => {
      const list = axis === "column" ? lines.columns : lines.rows;
      const tracks = axis === "column" ? columnTracksOf(drawn) : rowTracksOf(drawn, list.length);
      const heads = spread(list, zoom);
      const end = heads.length === 0 ? 0 : heads[heads.length - 1]!.start + heads[heads.length - 1]!.size;
      const more = addTrack(drawn, axis, children);
      const add = t(axis === "column" ? "gridTracks.addColumn" : "gridTracks.addRow");
      const added = t(axis === "column" ? "gridTracks.columnAdded" : "gridTracks.rowAdded");
      const first = list[0];
      const last = list[list.length - 1];
      const roomy = first !== undefined && last !== undefined && (last[0] + last[1] - first[0]) * zoom >= list.length * SMALLEST_PITCH_PX;
      strips.push(
        ...(roomy ? list : []).map(([start, size], index) => (
          <div
            key={`${axis}-${index}`}
            className="lh-canvas-track-line"
            data-track-line={`${axis}-${index}`}
            data-axis={axis}
            aria-hidden="true"
            style={
              axis === "column"
                ? place((start + size) * zoom - LINE_PX / 2, 0, LINE_PX, box.height * zoom)
                : place(0, (start + size) * zoom - LINE_PX / 2, box.width * zoom, LINE_PX)
            }
          />
        )),
      );
      const { at: addAt, above: addAbove } = addStart(axis, end, list.length);
      const addTop = addAbove ?? top;
      const addPlace = () => (axis === "column" ? place(addAt, addTop, addSize, addSize) : place(left, addAt, addWidth, addSize));
      /** The header of a column ends before the plus that stands in its row. */
      const clearOfAdd = (item: ReturnType<typeof headBox>) =>
        axis === "row" || turn || !more || addTop >= item.y + item.height || addTop + addSize <= item.y || item.x >= addAt + addSize || item.x + item.width <= addAt
          ? item
          : { ...item, width: Math.max(0, addAt - HEAD_GAP_PX - item.x) };
      return (
        <React.Fragment key={axis}>
          {list.map((_, index) => {
            const boxAt = clearOfAdd(headBox(axis, heads[index]!.start, heads[index]!.size));
            // What the name of the frame leaves of a narrow column says nothing and is no target either.
            if (axis === "column" && boxAt.width < Math.min(SLIVER_PX, heads[index]!.size)) return null;
            if (axis === "row" && boxAt.height <= 0 && heads[index]!.size > 0) return null;
            const words = axis === "column" ? boxAt.width >= SMALLEST_HEAD_PX : boxAt.height >= SMALLEST_HEAD_PX && boxAt.width >= ROW_HEAD_PX;
            return (
              <div
                key={index}
                className="lh-canvas-track-head"
                data-track-head={`${axis}-${index}`}
                data-axis={axis}
                data-target={draft?.target === `${axis}-${index}` || undefined}
                title={`${sizeName(axis, index)}: ${trackText(t, locale, tracks[index]!)}`}
                style={place(boxAt.x, boxAt.y, boxAt.width, boxAt.height)}
              >
                {words ? headText(tracks[index]!) : null}
              </div>
            );
          })}
          {draft === null && more ? (
            <button
              type="button"
              className="lh-canvas-track-add"
              data-own-press=""
              data-testid={`canvas-track-add-${axis}`}
              aria-label={add}
              title={add}
              style={addPlace()}
              onKeyDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
              onClick={() => commit(node, more, children, added, { kind: "add", axis, index: list.length })}
            >
              <Plus size={14} aria-hidden="true" />
            </button>
          ) : null}
        </React.Fragment>
      );
    });
    const rect = cellSelection ? rectangleOf(cellSelection) : null;
    // The number fields may hold a range past the grid, which is refused when asked for: none is drawn for it.
    const range = rect && rect.column + rect.columns - 1 <= lines.columns.length && rect.row + rect.rows - 1 <= lines.rows.length
      ? (() => {
          const firstCol = lines.columns[rect.column - 1]!;
          const lastCol = lines.columns[rect.column + rect.columns - 2]!;
          const firstRow = lines.rows[rect.row - 1]!;
          const lastRow = lines.rows[rect.row + rect.rows - 2]!;
          return {
            x: firstCol[0] * zoom,
            y: firstRow[0] * zoom,
            width: (lastCol[0] + lastCol[1] - firstCol[0]) * zoom,
            height: (lastRow[0] + lastRow[1] - firstRow[0]) * zoom,
          };
        })()
      : null;
    return {
      lines: <>{strips}</>,
      overlay: (
        <>
          {rest}
          {draft ? (
            <span className="lh-canvas-space-chip" style={{ left: draft.chip.x, top: draft.chip.y }} data-testid="canvas-track-chip">
              {draft.chip.text}
            </span>
          ) : null}
          {range && rect ? (
            <>
              <div
                className="lh-canvas-cell-range"
                data-testid="canvas-cell-range"
                data-column={rect.column}
                data-row={rect.row}
                data-columns={rect.columns}
                data-rows={rect.rows}
                aria-hidden="true"
                style={place(range.x, range.y, range.width, range.height)}
              />
              {cellOffered ? (
                <button
                  type="button"
                  className="lh-canvas-frame-from-cells"
                  data-own-press=""
                  data-testid="canvas-frame-from-cells"
                  aria-label={t("gridFrame.action")}
                  title={t("gridFrame.action")}
                  style={{ left: worldToScreen(camera, box.x + range.x / zoom, box.y + range.y / zoom).x, top: worldToScreen(camera, box.x + range.x / zoom, box.y + range.y / zoom).y, transform: "translate(8px, 8px)" }}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key !== "Escape") return;
                    event.preventDefault();
                    escapeMarking();
                    // The button goes with the mark, so the focus goes back to the canvas.
                    options.viewRef.current?.focus();
                  }}
                  onClick={() => void frameFromCellsAction()}
                >
                  {t("gridFrame.action")}
                </button>
              ) : null}
            </>
          ) : null}
        </>
      ),
    };
  };

  const drawnParts = held ? overlayOf(held) : null;
  // The lines go under the outline of the chosen layer, so that its handles stay the frame's; the rest over it.
  return { onPointerDown, onPointerMove, onPointerUp, onDoubleClick, onKeyDown, onLiveScene, cancel, markingActive, lines: drawnParts?.lines ?? null, overlay: drawnParts?.overlay ?? null, dragging: draft !== null };
}
