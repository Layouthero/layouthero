// A064: the handles of one gradient over its layer. They follow the layer's turned box and keep their size at every
// zoom. While one is dragged the picture follows; letting it go is one edit and one undo step.
import * as React from "react";
import { removeGradientStop, type ApplyResult, type CommandResult, type Document, type Gradient, type PreviewResult } from "@layouthero/core";
import { LiveEditContext } from "../components/liveEdit.ts";
import { useI18n } from "../i18n/index.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { worldToScreen } from "./camera.ts";
import { addStopAfter, handlePoints, moveHandle, nudgeHandle, type Handle, type HandleId, type Point } from "./gradientEdit.ts";
import { GradientEditContext } from "./gradientTarget.ts";
import { buildSurfaceCommand, cloneSurface, shownSurface, withContentPaint } from "./surfaceEdit.ts";
import type { Camera, CanvasBatch, Rect } from "./types.ts";

export interface GradientHandlesProps {
  /** False while another tool is in the hand or nothing may be changed. */
  enabled: boolean;
  document: Document;
  pageId: string;
  selection: readonly string[];
  camera: Camera;
  /** Where a layer is drawn, before it is turned about its center. */
  boxOf: (id: string) => Rect | null;
  rotationOf: (id: string) => number;
  snap: boolean;
  /** A finger is the pointer, so the handles are larger. */
  touch: boolean;
  /** The element the handles are placed in; it takes the focus back when they leave. */
  viewRef: React.RefObject<HTMLElement | null>;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  report: (message: string) => void;
}

/** A stop handle stands this far off the line, so that it does not hide the end it shares a place with. */
const HANDLE_MOUSE = 24;
const HANDLE_TOUCH = 44;
/** A press that moves less than this is a click. */
const DRAG_PX = 2;
const CONE_REACH = 0.35;

interface Drag {
  id: HandleId;
  pointerId: number;
  base: Gradient;
  /** From the pointer to the handle, in fractions of the box, so that the handle does not jump to the pointer. */
  grab: Point;
  x: number;
  y: number;
  moved: boolean;
}

interface Screen {
  x: number;
  y: number;
}

export const GradientHandles: React.FC<GradientHandlesProps> = (props) => {
  const { enabled, document, pageId, selection, camera, boxOf, rotationOf, snap, touch, viewRef, onCommand, onPreview, report } = props;
  const { t } = useI18n();
  const editing = React.useContext(GradientEditContext);
  const live = React.useContext(LiveEditContext);
  const hintId = React.useId();
  const target = editing?.target ?? null;

  const node = target ? document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((item) => item.id.value === target.nodeId) : undefined;
  const paint = node ? (target!.of === "fill" ? shownSurface(node).fills : shownSurface(node).strokes)?.find((item) => item.id === target!.id)?.paint : undefined;
  const stored = paint?.kind === "gradient" ? paint.gradient : null;
  const box = target ? boxOf(target.nodeId) : null;
  const open = Boolean(enabled && stored && box && node && !node.locked && node.visible && selection.length === 1 && selection[0] === target?.nodeId);

  /** The gradient under a pointer or a key that is still held; nothing of it is stored yet. */
  const [draft, setDraftState] = React.useState<Gradient | null>(null);
  const draftRef = React.useRef<Gradient | null>(null);
  const setDraft = (next: Gradient | null) => {
    draftRef.current = next;
    setDraftState(next);
  };
  const dragRef = React.useRef<Drag | null>(null);
  const overlay = React.useRef<HTMLDivElement>(null);
  const toFocus = React.useRef<HandleId | "first" | null>(null);
  const key = target ? `${target.nodeId} ${target.of} ${target.id}` : "";

  // Before the handles are looked for below, in the same commit.
  React.useLayoutEffect(() => {
    toFocus.current = key ? "first" : null;
    dragRef.current = null;
    setDraft(null);
  }, [key]);

  // The mode ends with what it edits: another layer chosen, the gradient gone, the layer locked or hidden.
  React.useEffect(() => {
    if (target && !open) {
      dragRef.current = null;
      setDraft(null);
      editing?.setTarget(null);
    }
  });

  React.useLayoutEffect(() => {
    const wanted = toFocus.current;
    if (!wanted || !overlay.current) return;
    // Compared, not selected: a stop's id comes from the file and may hold any character.
    const handle = [...overlay.current.querySelectorAll<HTMLElement>("[data-gradient-handle]")].find((item) => wanted === "first" || item.dataset.gradientHandle === wanted);
    if (!handle) return;
    toFocus.current = null;
    handle.focus({ preventScroll: true });
  });

  if (!open || !node || !stored || !box || !target) return null;
  const gradient = draft ?? stored;
  const turned = (rotationOf(target.nodeId) * Math.PI) / 180;
  const [cos, sin] = [Math.cos(turned), Math.sin(turned)];
  const origin = worldToScreen(camera, box.x, box.y);
  const size = { width: box.width * camera.zoom, height: box.height * camera.zoom };
  const middle = { x: origin.x + size.width / 2, y: origin.y + size.height / 2 };
  const toScreen = ({ u, v }: Point): Screen => {
    const [dx, dy] = [u * size.width - size.width / 2, v * size.height - size.height / 2];
    return { x: middle.x + dx * cos - dy * sin, y: middle.y + dx * sin + dy * cos };
  };
  const toLayer = (clientX: number, clientY: number): Point => {
    const view = viewRef.current?.getBoundingClientRect();
    const [dx, dy] = [clientX - (view?.left ?? 0) - middle.x, clientY - (view?.top ?? 0) - middle.y];
    return { u: (dx * cos + dy * sin) / (size.width || 1) + 0.5, v: (dy * cos - dx * sin) / (size.height || 1) + 0.5 };
  };

  const batchOf = (next: Gradient) => {
    const surface = cloneSurface(shownSurface(node));
    const item = (target.of === "fill" ? surface.fills : surface.strokes)?.find((entry) => entry.id === target.id);
    if (item?.paint?.kind !== "gradient") return null;
    item.paint.gradient = next;
    return buildSurfaceCommand(document, node.id.value, withContentPaint(node, surface));
  };
  const show = (next: Gradient) => {
    setDraft(next);
    live?.show(() => {
      const built = batchOf(next);
      if (built?.ok) onCommand(built.batch);
    });
  };
  const commit = (next: Gradient): boolean => {
    if (JSON.stringify(next) === JSON.stringify(stored)) return false;
    const built = batchOf(next);
    if (!built) return false;
    if (!built.ok) {
      report(built.message);
      return false;
    }
    const preview = onPreview?.(built.batch);
    if (preview && !preview.ok) {
      report(preview.error.message);
      return false;
    }
    const applied = onCommand(built.batch);
    if (!applied.ok) {
      report(applied.error.message);
      return false;
    }
    return true;
  };
  /** Takes the picture back and, when `keep`, stores what was shown. */
  const finish = (keep: boolean) => {
    const next = draftRef.current;
    dragRef.current = null;
    if (!next) return;
    setDraft(null);
    live?.end();
    if (keep) commit(next);
  };

  const percent = (part: number) => Math.round(part * 100);
  const stops = [...gradient.stops].sort((a, b) => a.offset - b.offset);
  const labelOf = (handle: Handle): string => {
    if (handle.id.startsWith("stop:")) {
      const index = stops.findIndex((stop) => `stop:${stop.id}` === handle.id);
      return t("gradient.handle.stop", { n: index + 1, total: stops.length, percent: percent(stops[index]!.offset) });
    }
    if (handle.id === "radius" && gradient.kind === "radial") return t("gradient.handle.radius", { percent: percent(gradient.r) });
    if (handle.id === "angle" && gradient.kind === "angular") return t("gradient.handle.angle", { degrees: Math.round(gradient.rotation) });
    return t(`gradient.handle.${handle.id as "start" | "end" | "center"}`, { x: percent(handle.u), y: percent(handle.v) });
  };

  // Where the handles stand on the screen: the stops off their line, and further off where two would cover each other.
  const gap = touch ? HANDLE_TOUCH : HANDLE_MOUSE;
  const points = handlePoints(gradient);
  const placed: Screen[] = [];
  const away = (from: Screen): Screen => {
    let to: Screen;
    if (gradient.kind === "angular") {
      const center = toScreen({ u: gradient.cx, v: gradient.cy });
      to = { x: center.x - from.x, y: center.y - from.y };
    } else {
      const a = toScreen(gradient.kind === "linear" ? { u: gradient.x0, v: gradient.y0 } : { u: gradient.cx, v: gradient.cy });
      const b = toScreen(gradient.kind === "linear" ? { u: gradient.x1, v: gradient.y1 } : { u: gradient.cx + gradient.r, v: gradient.cy });
      to = { x: b.y - a.y, y: a.x - b.x };
    }
    const length = Math.hypot(to.x, to.y);
    return length === 0 ? { x: 0, y: -1 } : { x: to.x / length, y: to.y / length };
  };
  const handles = points.map((handle) => {
    const at = toScreen(handle);
    if (!handle.id.startsWith("stop:")) {
      placed.push(at);
      return { handle, at, from: null };
    }
    const off = away(at);
    const spot = { x: at.x + off.x * gap, y: at.y + off.y * gap };
    for (let tries = 0; tries < gradient.stops.length && placed.some((other) => Math.hypot(other.x - spot.x, other.y - spot.y) < gap * 0.75); tries += 1) {
      spot.x += off.x * gap;
      spot.y += off.y * gap;
    }
    placed.push(spot);
    return { handle, at: spot, from: at };
  });

  const onKeyDown = (event: React.KeyboardEvent, handle: Handle) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.key === "Tab") return;
    // No key on a handle reaches the canvas: arrows would move the layer and Delete would remove it.
    event.preventDefault();
    event.stopPropagation();
    const stopId = handle.id.startsWith("stop:") ? handle.id.slice("stop:".length) : null;
    if (event.key === "Escape") {
      if (draftRef.current) finish(false);
      else {
        editing?.setTarget(null);
        viewRef.current?.focus();
      }
      return;
    }
    const arrow = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[event.key];
    if (arrow) {
      const step = event.shiftKey ? 10 : 1;
      // A stop, a radius and an angle are one value: right and up make it larger.
      const single = stopId !== null || handle.id === "radius" || handle.id === "angle";
      const [dx, dy] = single ? [(arrow[0] - arrow[1]) * step, 0] : [arrow[0] * step, arrow[1] * step];
      show(nudgeHandle(draftRef.current ?? stored, handle.id, dx, dy, { width: box.width, height: box.height }));
      return;
    }
    if (stopId === null || event.repeat) return;
    if (event.key === "Enter") {
      const more = addStopAfter(stored, stopId);
      if (more && commit(more.gradient)) toFocus.current = `stop:${more.added}`;
    } else if (event.key === "Delete" || event.key === "Backspace") {
      const removed = removeGradientStop(stored, stopId);
      if (!removed.ok) {
        report(coreMessageText(removed.message));
        return;
      }
      const index = stops.findIndex((stop) => stop.id === stopId);
      const neighbor = stops[index - 1] ?? stops[index + 1];
      if (commit(removed.gradient)) toFocus.current = neighbor ? `stop:${neighbor.id}` : "first";
    }
  };

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>, handle: Handle) => {
    event.stopPropagation();
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const pointer = toLayer(event.clientX, event.clientY);
    dragRef.current = { id: handle.id, pointerId: event.pointerId, base: stored, grab: { u: handle.u - pointer.u, v: handle.v - pointer.v }, x: event.clientX, y: event.clientY, moved: false };
  };
  const onPointerMove = (event: React.PointerEvent) => {
    event.stopPropagation();
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG_PX) return;
    drag.moved = true;
    const pointer = toLayer(event.clientX, event.clientY);
    show(moveHandle(drag.base, drag.id, { u: pointer.u + drag.grab.u, v: pointer.v + drag.grab.v }, { size, snap, angles: event.shiftKey }));
  };
  const onPointerUp = (event: React.PointerEvent) => {
    event.stopPropagation();
    if (dragRef.current?.pointerId === event.pointerId) finish(true);
  };

  let guide: React.ReactNode = null;
  if (gradient.kind === "linear") {
    const a = toScreen({ u: gradient.x0, v: gradient.y0 });
    const b = toScreen({ u: gradient.x1, v: gradient.y1 });
    guide = <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
  } else {
    const center = toScreen({ u: gradient.cx, v: gradient.cy });
    const reach = gradient.kind === "radial" ? gradient.r : CONE_REACH;
    guide = <ellipse cx={center.x} cy={center.y} rx={reach * size.width} ry={reach * size.height} transform={`rotate(${rotationOf(target.nodeId)} ${center.x} ${center.y})`} />;
  }
  const leaders = handles.map(({ handle, at, from }) => (from ? <line key={handle.id} x1={from.x} y1={from.y} x2={at.x} y2={at.y} /> : null));

  return (
    <div ref={overlay} className="lh-gradient-overlay" data-testid="gradient-overlay" onDoubleClick={(event) => event.stopPropagation()}>
      <span id={hintId} hidden>
        {t("gradient.handle.keys")}
      </span>
      <svg aria-hidden="true">
        <g className="lh-gradient-guide-under">{guide}{leaders}</g>
        <g className="lh-gradient-guide">{guide}{leaders}</g>
      </svg>
      {handles.map(({ handle, at }) => {
        const stop = handle.id.startsWith("stop:") ? gradient.stops.find((item) => `stop:${item.id}` === handle.id) : undefined;
        return (
          <button
            key={handle.id}
            type="button"
            className={stop ? "lh-gradient-handle lh-gradient-handle--stop" : "lh-gradient-handle"}
            data-gradient-handle={handle.id}
            aria-label={labelOf(handle)}
            aria-describedby={hintId}
            title={labelOf(handle)}
            style={{ left: at.x, top: at.y, ...(stop ? { "--stop": `rgb(${stop.color.r} ${stop.color.g} ${stop.color.b} / ${stop.color.a / 255})` } : null) } as React.CSSProperties}
            onKeyDown={(event) => onKeyDown(event, handle)}
            onKeyUp={(event) => {
              if (dragRef.current || !draftRef.current || !event.key.startsWith("Arrow")) return;
              event.stopPropagation();
              finish(true);
            }}
            onBlur={() => {
              if (!dragRef.current) finish(true);
            }}
            onPointerDown={(event) => onPointerDown(event, handle)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => finish(false)}
          />
        );
      })}
    </div>
  );
};
