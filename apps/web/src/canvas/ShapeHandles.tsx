// V5-F07, A008: the handles of a chosen shape on the canvas. Each is a button, so the keys work on it too.
// While one is dragged the picture follows; letting it go is one edit and one undo step.
import * as React from "react";
import type { ApplyResult, CommandResult, Document, LayerShape, PreviewResult } from "@layouthero/core";
import { LiveEditContext } from "../components/liveEdit.ts";
import { useI18n } from "../i18n/index.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { worldToScreen } from "./camera.ts";
import { draggedShape, drawnHandles, nudgedShape, shapeHandleSpots, type ShapeHandleId } from "./shapeHandles.ts";
import { shapeBatch } from "./shapeTools.ts";
import type { Camera, CanvasBatch, Rect } from "./types.ts";

export interface ShapeHandlesProps {
  /** False while another tool is in the hand, something is dragged or nothing may be changed. */
  enabled: boolean;
  document: Document;
  pageId: string;
  selection: readonly string[];
  camera: Camera;
  /** Where a layer is drawn, before it is turned about its center. */
  boxOf: (id: string) => Rect | null;
  rotationOf: (id: string) => number;
  /** A finger is the pointer: the handles are larger and stand further in. */
  touch: boolean;
  viewRef: React.RefObject<HTMLElement | null>;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  report: (message: string) => void;
}

/** A layer smaller than this on the screen keeps only its resize handles; the inspector has the numbers. */
const LEAST_MOUSE = 56;
const LEAST_TOUCH = 96;
const INSET_MOUSE = 14;
const INSET_TOUCH = 30;
/** Handles stay this far from the middle: the reach of a 44 px handle, or of a mouse one, and a gap. */
const CLEAR_MOUSE = 14;
const CLEAR_TOUCH = 26;
/** The reach of a handle, half of what takes a press. */
const REACH_MOUSE = 12;
const REACH_TOUCH = 22;
const DRAG_PX = 2;

interface Drag {
  id: ShapeHandleId;
  pointerId: number;
  base: LayerShape | null;
  /** The place of the handle when it was taken, and from the pointer to it. */
  from: { x: number; y: number };
  grab: { x: number; y: number };
  x: number;
  y: number;
  moved: boolean;
}

export const ShapeHandles: React.FC<ShapeHandlesProps> = (props) => {
  const { enabled, document, pageId, selection, camera, boxOf, rotationOf, touch, viewRef, onCommand, onPreview, report } = props;
  const { t, locale } = useI18n();
  const live = React.useContext(LiveEditContext);
  const hintId = React.useId();

  const node = selection.length === 1 ? document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((item) => item.id.value === selection[0]) : undefined;
  // An ellipse without an arc has one handle too: the arc begins there.
  const eligible = node && !node.locked && node.visible && (node.shape !== undefined || (node.kind === "ellipse" && !node.surface?.curves?.length && !node.surface?.network));
  const box = eligible ? boxOf(node.id.value) : null;
  const size = box ? { width: box.width * camera.zoom, height: box.height * camera.zoom } : null;
  const open = Boolean(enabled && eligible && size && Math.min(size.width, size.height) >= (touch ? LEAST_TOUCH : LEAST_MOUSE));
  const stored = (eligible ? node.shape : undefined) ?? null;

  /** The shape under a pointer or a key that is still held; nothing of it is stored yet. */
  const [draft, setDraftState] = React.useState<LayerShape | null>(null);
  const draftRef = React.useRef<LayerShape | null>(null);
  const setDraft = (next: LayerShape | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const dragRef = React.useRef<Drag | null>(null);
  const key = node?.id.value ?? "";
  React.useLayoutEffect(() => {
    dragRef.current = null;
    setDraft(null);
  }, [key]);

  if (!open || !node || !box || !size) return null;
  const shape = draft ?? stored;
  const turned = (rotationOf(node.id.value) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turned), Math.sin(turned)];
  const origin = worldToScreen(camera, box.x, box.y);
  const middle = { x: origin.x + size.width / 2, y: origin.y + size.height / 2 };
  const toScreen = ({ x, y }: { x: number; y: number }) => {
    const [dx, dy] = [x - size.width / 2, y - size.height / 2];
    return { x: middle.x + dx * cos - dy * sin, y: middle.y + dx * sin + dy * cos };
  };
  const toBox = (clientX: number, clientY: number) => {
    const view = viewRef.current?.getBoundingClientRect();
    const [dx, dy] = [clientX - (view?.left ?? 0) - middle.x, clientY - (view?.top ?? 0) - middle.y];
    return { x: dx * cos + dy * sin + size.width / 2, y: dy * cos - dx * sin + size.height / 2 };
  };
  const inset = touch ? INSET_TOUCH : INSET_MOUSE;

  const batchOf = (next: LayerShape) => shapeBatch(document, node, next);
  const show = (next: LayerShape) => {
    setDraft(next);
    live?.show(() => {
      const batch = batchOf(next);
      if (batch.operations.length > 0) onCommand(batch);
    });
  };
  /** Takes the picture back and, when `keep`, stores what was shown. */
  const finish = (keep: boolean) => {
    const next = draftRef.current;
    dragRef.current = null;
    if (!next) return;
    setDraft(null);
    live?.end();
    if (!keep) return;
    const batch = batchOf(next);
    if (batch.operations.length === 0) return;
    const preview = onPreview?.(batch);
    if (preview && !preview.ok) return report(preview.error.message);
    const applied = onCommand(batch);
    if (!applied.ok) report(applied.error.message);
  };

  const number = (value: number) => formatLocaleNumber(value, locale);
  const labelOf = (id: ShapeHandleId): string => {
    const value = shape ?? { kind: "arc" as const, start: 0, sweep: 360, inner: 0 };
    if (value.kind === "polygon") return id === "radius" ? t("shape.handle.radius", { value: number(value.radius ?? 0) }) : t("shape.handle.sides", { value: value.sides });
    if (value.kind === "star") {
      if (id === "radius") return t("shape.handle.radius", { value: number(value.radius ?? 0) });
      return id === "ratio" ? t("shape.handle.ratio", { value: Math.round(value.ratio * 100) }) : t("shape.handle.points", { value: value.points });
    }
    if (id === "start") return t("shape.handle.start", { value: number(value.start) });
    if (id === "inner") return t("shape.handle.inner", { value: Math.round(value.inner * 100) });
    return t("shape.handle.sweep", { value: number(value.sweep) });
  };

  const onKeyDown = (event: React.KeyboardEvent, id: ShapeHandleId) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key === "Tab") return;
    // No key on a handle reaches the canvas: arrows would move the layer and Delete would remove it.
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      if (draftRef.current) finish(false);
      else viewRef.current?.focus();
      return;
    }
    const direction = ({ ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 } as Record<string, 1 | -1>)[event.key];
    if (direction) show(nudgedShape(draftRef.current ?? stored, id, direction, event.shiftKey));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>, id: ShapeHandleId, at: { x: number; y: number }) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const pointer = toBox(event.clientX, event.clientY);
    dragRef.current = { id, pointerId: event.pointerId, base: stored, from: at, grab: { x: at.x - pointer.x, y: at.y - pointer.y }, x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    event.stopPropagation();
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_PX) return;
    drag.moved = true;
    const pointer = toBox(event.clientX, event.clientY);
    const to = { x: pointer.x + drag.grab.x, y: pointer.y + drag.grab.y };
    show(draggedShape(drag.base, drag.id, { from: drag.from, to, size, zoom: camera.zoom, inset, snap: event.shiftKey }, draftRef.current ?? drag.base));
  };
  const onPointerUp = (event: React.PointerEvent) => {
    event.stopPropagation();
    if (dragRef.current?.pointerId !== event.pointerId) return;
    const { moved } = dragRef.current;
    finish(true);
    // A dragged handle does not keep the keys: they are the canvas's again. A press alone leaves them here.
    if (moved) viewRef.current?.focus({ preventScroll: true });
  };

  // A handle keeps its button, and so its focus, while the drag changes what there is to show: the sweep
  // coming near a full turn takes the start away, not the handle in the hand.
  const spots = shapeHandleSpots(shape, size, camera.zoom, inset);
  const drawn = drawnHandles(spots, size, touch ? CLEAR_TOUCH : CLEAR_MOUSE, touch ? REACH_TOUCH : REACH_MOUSE);

  return (
    <div className="lh-shape-handles" data-testid="shape-handles" onDoubleClick={(event) => event.stopPropagation()}>
      <span id={hintId} hidden>
        {t("shape.handle.keys")}
      </span>
      {spots.map((spot, index) => {
        const at = toScreen(drawn[index]!);
        return (
          <button
            key={spot.id}
            type="button"
            className="lh-shape-handle"
            data-shape-handle={spot.id}
            aria-label={labelOf(spot.id)}
            aria-describedby={hintId}
            title={labelOf(spot.id)}
            style={{ left: at.x, top: at.y }}
            onKeyDown={(event) => onKeyDown(event, spot.id)}
            onKeyUp={(event) => {
              if (dragRef.current || !draftRef.current || !event.key.startsWith("Arrow")) return;
              event.stopPropagation();
              finish(true);
            }}
            onBlur={() => {
              if (!dragRef.current) finish(true);
            }}
            onPointerDown={(event) => onPointerDown(event, spot.id, spot)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => finish(false)}
          />
        );
      })}
      {dragRef.current && draft ? (
        <span className="lh-canvas-chip lh-shape-chip" style={{ left: middle.x, top: middle.y }} aria-hidden="true">
          {labelOf(dragRef.current.id)}
        </span>
      ) : null}
    </div>
  );
};
