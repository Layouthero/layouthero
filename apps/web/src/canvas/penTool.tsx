// D64: the pen tool as a self-contained hook. CanvasViewport only forwards pointer and key events
// to it while `tool === "pen"` and renders `overlay`. A finished path is ONE CreateNode batch
// (so one undo step) whose node carries `surface.curves`; the Rust renderer paints it.
// ED30: a draft that starts or ends on a vertex or edge of a stored network (or straight path) is a
// branch instead: ONE UpdateNode batch on that layer. Mod held keeps the paths separate.
// The Line tool (`line`) is the same path with two points, drawn by one drag like a rectangle.
// The Arrow tool is that line with a head at its end (`line.head`).

import * as React from "react";
import type { ApplyResult, ColorValue, CommandResult, Document, NodeSurface, Page, Paint, PreviewResult, StrokeHead, Vec2 } from "@layouthero/core";
import { shownPage } from "./drawnRange.ts";
import { useI18n } from "../i18n/index.ts";
import { dropFinder } from "./dropTarget.ts";
import { nextNumber } from "./shapeTools.ts";
import { createRectCommand } from "./frameCommand.ts";
import { colourAt, newLayerPaint, placeAt, putInFrame } from "./newLayer.ts";
import {
  PEN_CLOSE_RADIUS_PX,
  PEN_DRAG_THRESHOLD_PX,
  addAnchor,
  anchorSegments,
  buildPenPath,
  dragLastHandle,
  hitsFirstAnchor,
  removeLastAnchor,
  type PenAnchor,
} from "./penPath.ts";
import { screenToWorld, worldToScreen } from "./camera.ts";
import { buildNetworkCommand, isPlain, networkSurface, penTargetAt, worldOrigin, type PenHit } from "./networkCommand.ts";
import { addBranch, shiftNetwork, type NetworkTarget } from "./networkEdit.ts";
import { EDIT_SEGMENT_TOLERANCE_PX } from "./pathEdit.ts";
import { isFlagOn } from "../rollout/flags.ts";
import { newSolidFill } from "./surfaceEdit.ts";
import { drawSnapTargets, eventSnapState, renderGuideLines, snapDrawPoint } from "./drawSnap.tsx";
import type { SnapGuide } from "./snap.ts";
import type { Camera, CanvasBatch, SceneBox } from "./types.ts";

export interface PenToolOptions {
  enabled: boolean;
  /** The Line tool: a drag draws one straight line, a click one of `clickedLength`; then `onDone`. */
  line?: { clickedLength: number; onDone: () => void; head?: StrokeHead };
  document: Document;
  pageId: string;
  page: Page | null;
  camera: Camera;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  /** A path was drawn and is in the document. */
  onDrawn?: (nodeId: string) => void;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange: (ids: string[]) => void;
  report: (message: string) => void;
  /** Snapping while drawing (D64b): the canvas snap system, its on/off state and pixel snap. */
  sceneNodes?: readonly SceneBox[] | null;
  snapEnabled?: boolean;
  pixelSnap?: boolean;
}

type PenPointerEvent = {
  clientX: number;
  clientY: number;
  currentTarget: Element;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

export interface PenTool {
  /** True while a path is being drawn. */
  active: boolean;
  onPointerDown: (event: PenPointerEvent) => void;
  onPointerMove: (event: PenPointerEvent & { buttons: number }) => void;
  onPointerUp: (event: PenPointerEvent) => void;
  /** Returns true when the key was consumed. */
  onKeyDown: (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventDefault: () => void; stopPropagation: () => void }) => boolean;
  /** The Line tool: stores the line between two points of the page. */
  drawLine: (start: Vec2, end: Vec2) => void;
  /** Drops the draft, as when the system takes the pointer away. */
  cancel: () => void;
  overlay: React.ReactNode;
}

/** The network point a draft started from. */
interface PenAttachment {
  nodeId: string;
  target: NetworkTarget;
}

const TRANSPARENT = { kind: "solid", r: 0, g: 0, b: 0, a: 0 } as const;

/** P1-B-06: the line and the area of a new path in colours that show on what they are drawn on. */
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

export function usePenTool(options: PenToolOptions): PenTool {
  const { t } = useI18n();
  const [anchors, setAnchors] = React.useState<PenAnchor[]>([]);
  const [cursor, setCursor] = React.useState<{ x: number; y: number } | null>(null);
  const [guides, setGuides] = React.useState<SnapGuide[]>([]);
  const [connect, setConnect] = React.useState<{ x: number; y: number } | null>(null);
  const anchorsRef = React.useRef<PenAnchor[]>([]);
  const attachRef = React.useRef<PenAttachment | null>(null);
  const dragRef = React.useRef<{ startX: number; startY: number; dragging: boolean } | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const tRef = React.useRef(t);
  tRef.current = t;

  const setBoth = React.useCallback((next: PenAnchor[]) => {
    anchorsRef.current = next;
    if (next.length === 0) attachRef.current = null;
    setAnchors(next);
  }, []);

  /** Store the draft as a branch of a network. A refusal keeps the draft, so no work is lost. */
  const finishBranch = React.useCallback(
    (nodeId: string, start: NetworkTarget | null, end: NetworkTarget | null) => {
      const o = optionsRef.current;
      const say = tRef.current;
      const node = o.page?.nodes.find((item) => item.id.value === nodeId);
      const surface = node && networkSurface(node);
      if (!o.page || !node || !surface?.network || !isPlain(shownPage(o.document, o.page, o.sceneNodes), node)) {
        attachRef.current = null; // the layer is gone or locked: what is left is an ordinary path
        o.report(say("pen.report.networkGone"));
        return;
      }
      const origin = worldOrigin(node, o.sceneNodes ?? null);
      const free = anchorsRef.current.slice(start ? 1 : 0);
      const branch = addBranch(shiftNetwork(surface.network, origin.x, origin.y), start, free, end);
      if (!branch.ok) {
        if (branch.reason === "gone") attachRef.current = null;
        o.report(say(branch.reason === "gone" ? "pen.report.networkGone" : "pen.report.networkDuplicate"));
        return;
      }
      // The first area a layer encloses gets the fill a closed pen path gets.
      const filled = (net: typeof branch.network) => net.regions.some((region) => !region.open);
      if (!filled(surface.network) && filled(branch.network) && (surface.fills?.length ?? 0) === 0) {
        if (node.paint.kind !== "solid" || node.paint.a === 0) surface.fills = [newSolidFill([])];
      }
      const built = buildNetworkCommand(o.document, o.page, o.sceneNodes ?? null, node, surface, branch.network);
      if (!built.ok) {
        o.report(built.message);
        return;
      }
      const preview = o.onPreview?.(built.batch);
      if (preview && !preview.ok) {
        o.report(preview.error.message);
        return;
      }
      const applied = o.onCommand(built.batch);
      if (!applied.ok) {
        o.report(applied.error.message);
        return;
      }
      setBoth([]);
      o.onSelectionChange([nodeId]);
      o.report(
        say("pen.report.networkAdded", {
          name: node.name,
          vertices: branch.network.vertices.length,
          edges: branch.network.edges.length,
          regions: branch.network.regions.length,
          revision: applied.value.revision,
        }),
      );
    },
    [setBoth],
  );

  const finish = React.useCallback(
    (closed: boolean) => {
      const o = optionsRef.current;
      const say = tRef.current;
      const list = anchorsRef.current;
      dragRef.current = null;
      setCursor(null);
      setGuides([]);
      setConnect(null);
      const attached = attachRef.current;
      if (attached && list.length >= 2) {
        finishBranch(attached.nodeId, attached.target, closed ? attached.target : null);
        return;
      }
      const built = buildPenPath(list, closed);
      if (!built.ok) {
        setBoth([]);
        o.report(say("pen.report.tooFew"));
        return;
      }
      if (!o.page) return;
      const head = o.line?.head;
      const name = (n: number) => say(head ? "shape.name.arrow" : o.line ? "pen.lineName" : "pen.name", { n });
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
      const nodes = o.sceneNodes ?? [];
      const [first] = list;
      const shown = shownOn(built.surface, colourAt(o.document, o.page, nodes, first!.x, first!.y));
      const surface = head ? { ...shown, strokes: shown.strokes?.map((stroke) => ({ ...stroke, end_head: head })) ?? [] } : shown;
      const operations = created.batch.operations.map((op) =>
        op.kind === "CreateNode" ? { ...op, node: { ...op.node, paint: TRANSPARENT, surface } } : op,
      );
      // P1-B-05: the path belongs to the frame that it was begun in.
      const place = placeAt(dropFinder(shownPage(o.document, o.page, nodes), nodes, [], built.geometry), first!.x, first!.y);
      const placed = putInFrame({ ...created.batch, operations }, o.page, o.sceneNodes ?? null, place, built.geometry);
      const batch: CanvasBatch = { ...placed, idempotency_key: `create-path:${created.nodeId}` };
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
      setBoth([]);
      o.onDrawn?.(created.nodeId);
      o.onSelectionChange([created.nodeId]);
      if (o.line) {
        o.report(say(head ? "pen.report.arrowDone" : "pen.report.lineDone", { revision: applied.value.revision }));
        o.line.onDone();
        return;
      }
      o.report(
        say(built.closed ? "pen.report.closed" : "pen.report.finished", {
          n: list.length,
          revision: applied.value.revision,
        }),
      );
    },
    [setBoth, finishBranch],
  );

  const cancel = React.useCallback(() => {
    dragRef.current = null;
    setCursor(null);
    setGuides([]);
    setConnect(null);
    setBoth([]);
  }, [setBoth]);

  // Leaving the tool with a drawable path finishes it; leaving with less discards the draft.
  const wasEnabled = React.useRef(options.enabled);
  React.useEffect(() => {
    if (wasEnabled.current && !options.enabled) {
      if (!optionsRef.current.line && anchorsRef.current.length >= 2) {
        const branch = attachRef.current !== null;
        finish(false);
        // The network went away meanwhile: keep the drawing as an ordinary path.
        if (branch && anchorsRef.current.length >= 2 && !attachRef.current) finish(false);
      } else cancel();
      setConnect(null);
    }
    if (!wasEnabled.current && options.enabled) options.report(tRef.current(optionsRef.current.line?.head ? "pen.report.arrowActive" : optionsRef.current.line ? "pen.report.lineActive" : "pen.report.active"));
    wasEnabled.current = options.enabled;
  }, [options.enabled, options.report, finish, cancel]);

  const worldOf = (event: { clientX: number; clientY: number; currentTarget: Element }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return screenToWorld(optionsRef.current.camera, event.clientX - rect.left, event.clientY - rect.top);
  };

  /** Snapped world point: canvas guides, pixel snap, Mod override, Shift = 45° from `origin`. */
  const snapped = (event: PenPointerEvent, raw: { x: number; y: number }, origin: { x: number; y: number } | null) => {
    const o = optionsRef.current;
    const result = snapDrawPoint(raw, {
      targets: drawSnapTargets(o.page, o.sceneNodes ?? null, o.snapEnabled ?? true),
      zoom: o.camera.zoom,
      pixelSnap: Boolean(o.pixelSnap),
      origin,
      ...eventSnapState(event),
    });
    setGuides(result.guides);
    return result.point;
  };

  /** The network point under the pointer; none while Mod is held or network editing is switched off. */
  const connection = (event: PenPointerEvent, raw: { x: number; y: number }): PenHit | null => {
    const o = optionsRef.current;
    if (eventSnapState(event).override || !isFlagOn("paint.network")) return null;
    return penTargetAt(o.page && shownPage(o.document, o.page, o.sceneNodes), o.sceneNodes ?? null, raw, PEN_CLOSE_RADIUS_PX / o.camera.zoom, EDIT_SEGMENT_TOLERANCE_PX / o.camera.zoom);
  };

  const onPointerDown: PenTool["onPointerDown"] = (event) => {
    const o = optionsRef.current;
    const raw = worldOf(event);
    if (o.line) {
      setBoth(addAnchor([], snapped(event, raw, null)));
      setCursor(null);
      dragRef.current = { startX: event.clientX, startY: event.clientY, dragging: false };
      return;
    }
    if (hitsFirstAnchor(anchorsRef.current, raw, PEN_CLOSE_RADIUS_PX / o.camera.zoom)) {
      finish(anchorsRef.current.length >= 3);
      return;
    }
    const hit = connection(event, raw);
    const attached = attachRef.current;
    let note = "";
    if (hit?.kind === "curved") {
      note = tRef.current("pen.report.networkCurved");
    } else if (hit && anchorsRef.current.length === 0) {
      setGuides([]);
      setBoth(addAnchor([], hit.target.point));
      attachRef.current = { nodeId: hit.nodeId, target: hit.target };
      o.report(tRef.current(hit.target.kind === "vertex" ? "pen.report.networkStartVertex" : "pen.report.networkStartEdge"));
      return;
    } else if (hit && attached && attached.nodeId !== hit.nodeId) {
      note = tRef.current("pen.report.networkOther");
    } else if (hit && anchorsRef.current.some((anchor) => anchor.hin || anchor.hout)) {
      note = tRef.current("pen.report.networkDraftCurved");
    } else if (hit) {
      setCursor(null);
      setConnect(null);
      finishBranch(hit.nodeId, attached?.target ?? null, hit.target);
      return;
    }
    const last = anchorsRef.current[anchorsRef.current.length - 1];
    const world = snapped(event, raw, last ? { x: last.x, y: last.y } : null);
    const next = addAnchor(anchorsRef.current, world);
    setBoth(next);
    dragRef.current = { startX: event.clientX, startY: event.clientY, dragging: false };
    o.report([tRef.current("pen.report.anchor", { n: next.length }), note].filter(Boolean).join(" "));
  };

  const onPointerMove: PenTool["onPointerMove"] = (event) => {
    const raw = worldOf(event);
    const drag = dragRef.current;
    const list = anchorsRef.current;
    const last = list[list.length - 1];
    if (optionsRef.current.line && !drag) return;
    if (drag && event.buttons !== 0) {
      if (!drag.dragging && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < PEN_DRAG_THRESHOLD_PX) return;
      if (optionsRef.current.line) {
        drag.dragging = true;
        setCursor(snapped(event, raw, last ?? null));
        return;
      }
      if (attachRef.current) {
        // Network edges are straight in the document format: no handle to pull out.
        dragRef.current = null;
        optionsRef.current.report(tRef.current("pen.report.networkStraight"));
        return;
      }
      drag.dragging = true;
      const world = snapped(event, raw, last ? { x: last.x, y: last.y } : null);
      setBoth(dragLastHandle(list, world));
      return;
    }
    const hit = connection(event, raw);
    setConnect(hit?.kind === "target" ? hit.target.point : null);
    if (last) setCursor(hit?.kind === "target" ? hit.target.point : snapped(event, raw, { x: last.x, y: last.y }));
  };

  const drawLine: PenTool["drawLine"] = (start, end) => {
    if (end.x === start.x && end.y === start.y) {
      cancel();
      optionsRef.current.report(tRef.current("viewport.report.dragTiny"));
      return;
    }
    anchorsRef.current = addAnchor(addAnchor([], start), end);
    finish(false);
    // A refused line is not kept: there is no draft to go on with, as with a rectangle.
    if (anchorsRef.current.length > 0) cancel();
  };

  const onPointerUp: PenTool["onPointerUp"] = (event) => {
    const drag = dragRef.current;
    const { line } = optionsRef.current;
    if (line) {
      const [start] = anchorsRef.current;
      if (!drag || !start) return;
      const end = drag.dragging ? snapped(event, worldOf(event), start) : { x: start.x + line.clickedLength, y: start.y };
      drawLine(start, end);
      return;
    }
    dragRef.current = null;
    setGuides([]);
    if (drag?.dragging) optionsRef.current.report(tRef.current("pen.report.curve", { n: anchorsRef.current.length }));
  };

  const onKeyDown: PenTool["onKeyDown"] = (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const list = anchorsRef.current;
    if (optionsRef.current.line && event.key !== "Escape") return false;
    if (event.key === "Enter") {
      if (list.length === 0) return false;
      event.preventDefault();
      event.stopPropagation();
      if (list.length >= 2) finish(false);
      else {
        cancel();
        optionsRef.current.report(tRef.current("pen.report.cancelled"));
      }
      return true;
    }
    if (event.key === "Escape") {
      if (list.length === 0) return false; // Escape with no draft falls through: back to the Select tool.
      event.preventDefault();
      event.stopPropagation();
      cancel(); // Escape discards the draft, whatever the point count; nothing is committed.
      optionsRef.current.report(tRef.current(optionsRef.current.line ? "viewport.report.previewCancelled" : "pen.report.cancelled"));
      return true;
    }
    if ((event.key === "Backspace" || event.key === "Delete") && list.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      const next = removeLastAnchor(list);
      setBoth(next);
      optionsRef.current.report(
        next.length === 0 ? tRef.current("pen.report.cancelled") : tRef.current("pen.report.removedAnchor", { n: next.length }),
      );
      return true;
    }
    return false;
  };

  const camera = options.camera;
  const screen = (p: { x: number; y: number }) => worldToScreen(camera, p.x, p.y);
  const connectScreen = connect ? screen(connect) : null;
  const connectMark = connectScreen ? (
    <circle className="lh-pen-connect" data-testid="pen-connect" cx={connectScreen.x} cy={connectScreen.y} r={PEN_CLOSE_RADIUS_PX} />
  ) : null;
  let overlay: React.ReactNode = null;
  if (options.enabled && anchors.length === 0 && connectMark) {
    overlay = (
      <svg className="lh-pen-overlay" aria-hidden="true">
        {connectMark}
      </svg>
    );
  } else if (options.enabled && anchors.length > 0) {
    const segments = anchorSegments(anchors, false);
    const d = segments
      .map((c, i) => {
        const a = screen(c.p0);
        const c1 = screen(c.c1);
        const c2 = screen(c.c2);
        const b = screen(c.p1);
        return `${i === 0 ? `M${a.x} ${a.y} ` : ""}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
      })
      .join(" ");
    const last = anchors[anchors.length - 1]!;
    const lastScreen = screen(last);
    const cursorScreen = cursor ? screen(cursor) : null;
    const first = screen(anchors[0]!);
    overlay = (
      <svg className="lh-pen-overlay" aria-hidden="true" data-testid="pen-overlay">
        {d ? <path className="lh-pen-path" d={d} fill="none" /> : null}
        {cursorScreen ? (
          <line className="lh-pen-rubber" x1={lastScreen.x} y1={lastScreen.y} x2={cursorScreen.x} y2={cursorScreen.y} />
        ) : null}
        {anchors.map((anchor, i) => {
          const p = screen(anchor);
          const hin = anchor.hin ? screen(anchor.hin) : null;
          const hout = anchor.hout ? screen(anchor.hout) : null;
          return (
            <g key={i}>
              {hin ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hin.x} y2={hin.y} /> : null}
              {hout ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hout.x} y2={hout.y} /> : null}
              {hin ? <circle className="lh-pen-handle" cx={hin.x} cy={hin.y} r={3} /> : null}
              {hout ? <circle className="lh-pen-handle" cx={hout.x} cy={hout.y} r={3} /> : null}
              <rect className="lh-pen-anchor" x={p.x - 3.5} y={p.y - 3.5} width={7} height={7} />
            </g>
          );
        })}
        {anchors.length >= 2 ? (
          <circle className="lh-pen-close" cx={first.x} cy={first.y} r={PEN_CLOSE_RADIUS_PX} />
        ) : null}
        {connectMark}
        {renderGuideLines(guides, camera)}
      </svg>
    );
  }

  return { active: anchors.length > 0, onPointerDown, onPointerMove, onPointerUp, onKeyDown, drawLine, cancel, overlay };
}
