// V5-F07 "Pencil": the freehand tool as a self-contained hook. CanvasViewport only forwards pointer and key
// events to it while `tool === "pencil"` and renders `overlay`. A lift is ONE CreateNode batch (so one undo
// step) whose node carries the fitted `surface.curves`; the fitting is `pencilFit.ts`, in the web app only.
// The tool stays on after a stroke, as the pen does: draw, lift, draw again.

import * as React from "react";
import type { ApplyResult, ColorValue, CommandResult, Document, NodeSurface, Page, Paint, PreviewResult, Vec2 } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { dropFinder } from "./dropTarget.ts";
import { createRectCommand } from "./frameCommand.ts";
import { colourAt, newLayerPaint, placeAt, putInFrame } from "./newLayer.ts";
import { boxedPath } from "./penPath.ts";
import { screenToWorld, worldToScreen } from "./camera.ts";
import { nextNumber } from "./shapeTools.ts";
import { SMOOTHING_STEPS, fitStroke, type Smoothing } from "./pencilFit.ts";
import type { CanvasBatch, SceneBox } from "./types.ts";

export interface PencilToolOptions {
  enabled: boolean;
  document: Document;
  pageId: string;
  page: Page | null;
  camera: { x: number; y: number; zoom: number };
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** A stroke was drawn and is in the document. */
  onDrawn?: (nodeId: string) => void;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange: (ids: string[]) => void;
  report: (message: string) => void;
  sceneNodes?: readonly SceneBox[] | null;
}

type PencilPointerEvent = {
  clientX: number;
  clientY: number;
  currentTarget: Element;
  pointerId: number;
  pointerType?: string;
  nativeEvent?: PointerEvent;
};

export interface PencilTool {
  /** True while a stroke is being drawn. */
  active: boolean;
  /** The pointer that draws the stroke, or null between strokes. */
  pointerId: number | null;
  onPointerDown: (event: PencilPointerEvent) => void;
  onPointerMove: (event: PencilPointerEvent & { buttons: number }) => void;
  onPointerUp: (event: PencilPointerEvent) => void;
  /** Returns true when the key was consumed. */
  onKeyDown: (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventDefault: () => void; stopPropagation: () => void }) => boolean;
  /** Drops the stroke, as when the system takes the pointer away or a second finger lands. */
  cancel: () => void;
  /** The choice of smoothing, beside the tool; set by `onSmoothingChange`. */
  smoothing: Smoothing;
  onSmoothingChange: (smoothing: Smoothing) => void;
  /** The smoothing choice while the tool is on, or null. */
  smoothingBar: React.ReactNode;
  overlay: React.ReactNode;
}

const TRANSPARENT = { kind: "solid", r: 0, g: 0, b: 0, a: 0 } as const;

/** P1-B-06, as the pen does: the stroke and fill of a new path in colours that show on what they are drawn on. */
function shownOn(surface: NodeSurface, under: ColorValue | null): NodeSurface {
  const line = newLayerPaint("text", under, false);
  const area = newLayerPaint("rect", under, false);
  const colour = (paint: Paint): ColorValue => (paint.kind === "solid" ? { r: paint.r, g: paint.g, b: paint.b, a: paint.a } : { r: 0, g: 0, b: 0, a: 255 });
  return {
    ...surface,
    ...(surface.strokes ? { strokes: surface.strokes.map((stroke) => ({ ...stroke, color: colour(line) })) } : {}),
    ...(surface.fills ? { fills: surface.fills.map((fill) => ({ ...fill, paint: { kind: "solid" as const, color: colour(area) } })) } : {}),
  };
}

export function usePencilTool(options: PencilToolOptions): PencilTool {
  const { t } = useI18n();
  const [samples, setSamples] = React.useState<Vec2[]>([]);
  // Kept between strokes in the session, as the pen's last shape is kept in the toolbar.
  const [smoothing, setSmoothing] = React.useState<Smoothing>(() => {
    try {
      const kept = window.sessionStorage.getItem("layouthero:pencil-smoothing-v1");
      return SMOOTHING_STEPS.includes(kept as Smoothing) ? (kept as Smoothing) : "medium";
    } catch {
      return "medium";
    }
  });
  const samplesRef = React.useRef<Vec2[]>([]);
  const pointerRef = React.useRef<number | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const tRef = React.useRef(t);
  tRef.current = t;

  const worldOf = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return worldFrom(rect, event.clientX, event.clientY);
  };
  // Coalesced events are native and carry no currentTarget: the rect comes from the React event.
  const worldFrom = (rect: DOMRect, clientX: number, clientY: number) =>
    screenToWorld(optionsRef.current.camera, clientX - rect.left, clientY - rect.top);

  const cancel = React.useCallback(() => {
    pointerRef.current = null;
    samplesRef.current = [];
    setSamples([]);
  }, []);

  // Entering the tool says what it does, as the pen does. Another tool chosen in the middle of a stroke drops the
  // stroke: the pointer goes up over that tool, and the next stroke must not go on from the old one.
  const wasEnabled = React.useRef(options.enabled);
  React.useEffect(() => {
    if (wasEnabled.current && !options.enabled) cancel();
    if (!wasEnabled.current && options.enabled) options.report(tRef.current("pencil.report.active"));
    wasEnabled.current = options.enabled;
  }, [options.enabled, options.report, cancel]);

  const finish = React.useCallback(() => {
      const o = optionsRef.current;
      const say = tRef.current;
      pointerRef.current = null;
      const points = samplesRef.current;
      samplesRef.current = [];
      setSamples([]);
      const fitted = fitStroke(points, { zoom: o.camera.zoom, smoothing });
      if (!fitted || !o.page) return;
      const built = boxedPath(fitted.curves, fitted.closed);
      const name = (n: number) => say("pencil.name", { n });
      const created = createRectCommand({
        document: o.document,
        pageId: o.pageId,
        name: name(nextNumber(o.page, name)),
        geometry: built.geometry,
      });
      if (!created.ok) {
        o.report(created.message);
        return;
      }
      // The first sample of the stroke in world space, where the layer belongs.
      const start = points[0]!;
      const surface = shownOn(built.surface, colourAt(o.document, o.page, o.sceneNodes ?? [], start.x, start.y));
      const operations = created.batch.operations.map((op) =>
        op.kind === "CreateNode" ? { ...op, node: { ...op.node, paint: TRANSPARENT, surface } } : op,
      );
      const place = placeAt(dropFinder(o.page, o.sceneNodes ?? [], [], built.geometry), start.x, start.y);
      const placed = putInFrame({ ...created.batch, operations }, o.page, o.sceneNodes ?? null, place, built.geometry);
      const batch: CanvasBatch = { ...placed, idempotency_key: `create-pencil:${created.nodeId}` };
      if (o.onPreview) {
        const preview = o.onPreview(batch);
        if (!preview.ok) {
          o.report(preview.error.message);
          return;
        }
      }
      const applied = o.onCommand(batch);
      if (!applied.ok) {
        o.report(applied.error.message);
        return;
      }
      o.onDrawn?.(created.nodeId);
      o.onSelectionChange([created.nodeId]);
      o.report(say(fitted.closed ? "pencil.report.closed" : "pencil.report.finished", { n: fitted.curves.length, revision: applied.value.revision }));
    },
    [smoothing],
  );

  const onPointerDown: PencilTool["onPointerDown"] = (event) => {
    if (pointerRef.current !== null) return; // a second finger: the viewport pans instead
    pointerRef.current = event.pointerId;
    const point = worldOf(event);
    samplesRef.current = [point];
    setSamples([point]);
  };

  const onPointerMove: PencilTool["onPointerMove"] = (event) => {
    if (pointerRef.current !== event.pointerId || event.buttons === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const coalesced = event.nativeEvent?.getCoalescedEvents?.() ?? [event.nativeEvent ?? event];
    const added = coalesced.map((item) => worldFrom(rect, item.clientX, item.clientY));
    if (added.length === 0) return;
    samplesRef.current = [...samplesRef.current, ...added];
    setSamples(samplesRef.current);
  };

  const onPointerUp: PencilTool["onPointerUp"] = (event) => {
    if (pointerRef.current !== event.pointerId) return;
    // The release point itself may extend the stroke by a little.
    const point = worldOf(event);
    const last = samplesRef.current.at(-1);
    if (last && (last.x !== point.x || last.y !== point.y)) samplesRef.current = [...samplesRef.current, point];
    finish();
  };

  const onKeyDown: PencilTool["onKeyDown"] = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === "Escape" && pointerRef.current !== null) {
      event.preventDefault();
      event.stopPropagation();
      cancel();
      optionsRef.current.report(tRef.current("pencil.report.cancelled"));
      return true;
    }
    return false;
  };

  const onSmoothingChange = React.useCallback((next: Smoothing) => {
    setSmoothing(next);
    try {
      window.sessionStorage.setItem("layouthero:pencil-smoothing-v1", next);
    } catch {
      // A full or blocked store keeps the choice for this stroke only.
    }
  }, []);

  const camera = options.camera;
  const screen = (p: Vec2) => worldToScreen(camera, p.x, p.y);
  const overlay =
    options.enabled && samples.length > 0 ? (
      <svg className="lh-pen-overlay" aria-hidden="true" data-testid="pencil-overlay">
        <polyline
          className="lh-pencil-preview"
          points={samples.map((p) => `${screen(p).x} ${screen(p).y}`).join(" ")}
          fill="none"
        />
      </svg>
    ) : null;

  // Above the tools while the pencil is on: the three smoothing steps.
  const smoothingBar =
    options.enabled ? (
      <div
        className="lh-pencil-smoothing"
        role="toolbar"
        aria-label={t("pencil.smoothing.aria")}
        data-testid="pencil-smoothing"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <span className="lh-pencil-smoothing-name" aria-hidden="true">{t("pencil.smoothing.name")}</span>
        {SMOOTHING_STEPS.map((step) => (
          <button
            key={step}
            type="button"
            className="lh-pencil-smoothing-button"
            aria-pressed={smoothing === step}
            data-smoothing={step}
            onClick={() => onSmoothingChange(step)}
          >
            {t(`pencil.smoothing.${step}` as const)}
          </button>
        ))}
      </div>
    ) : null;

  return {
    active: pointerRef.current !== null,
    get pointerId() {
      return pointerRef.current;
    },
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onKeyDown,
    cancel,
    smoothing,
    onSmoothingChange,
    smoothingBar,
    overlay,
  };
}
