// D64b: on-canvas path editing as a self-contained hook, like penTool.tsx. CanvasViewport forwards
// pointer and key events to it while `tool === "select"` and renders `overlay`. Edit mode shows the
// anchors of one path node and the handles of the selected anchor. A drag is held as a draft in
// the hook (nothing is committed per pointermove) and lands as ONE UpdateNode batch on release,
// validated with `onPreview` first: one undo step per edit. The stored document format is untouched.

import * as React from "react";
import type { ApplyResult, CommandResult, CubicCurve, Document, Node, Page, PreviewResult } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { screenToWorld, worldToScreen } from "./camera.ts";
import { drawSnapTargets, eventSnapState, renderGuideLines, snapDrawPoint } from "./drawSnap.tsx";
import { createKeyStep } from "./keyStep.ts";
import {
  EDIT_HIT_RADIUS_PX,
  EDIT_SEGMENT_TOLERANCE_PX,
  EDIT_TOUCH_RADIUS_PX,
  EDIT_TOUCH_SEGMENT_PX,
  angleReference,
  curvesFromAnchors,
  hitAnchor,
  hitHandle,
  hitSegment,
  insertPoint,
  moveAnchor,
  moveHandle,
  nudgeAnchor,
  pathModel,
  refitBox,
  toggleAnchorSmooth,
  toLocalCurves,
  type HandleName,
  type PathModel,
} from "./pathEdit.ts";
import { PEN_DRAG_THRESHOLD_PX, deletePoint, type PenAnchor } from "./penPath.ts";
import { worldToLocalRect } from "./selection.ts";
import type { SnapGuide } from "./snap.ts";
import { buildSurfaceCommand, cloneSurface } from "./surfaceEdit.ts";
import type { Camera, CanvasBatch, Rect, SceneBox } from "./types.ts";
import { getNudgeSnapshot } from "../preferences.ts";

export interface PathEditOptions {
  /** True while the Select tool is active. */
  enabled: boolean;
  document: Document;
  pageId: string;
  page: Page | null;
  camera: Camera;
  sceneNodes: readonly SceneBox[] | null;
  selection: readonly string[];
  snapEnabled: boolean;
  pixelSnap: boolean;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  onPreview?: (batch: CanvasBatch) => CommandResult<PreviewResult>;
  onSelectionChange: (ids: string[]) => void;
  report: (message: string) => void;
}

type EditPointerEvent = {
  clientX: number;
  clientY: number;
  currentTarget: Element;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  pointerType?: string;
};

export interface PathEditTool {
  /** Id of the path being edited, or null. */
  editingId: string | null;
  /** True when `node` is a path the canvas can edit (one run, not rotated, not locked). */
  canEdit: (node: Node) => boolean;
  enter: (nodeId: string) => boolean;
  exit: () => void;
  /** Returns true when the press was consumed. A press elsewhere leaves edit mode and returns false. */
  onPointerDown: (event: EditPointerEvent) => boolean;
  onPointerMove: (event: EditPointerEvent & { buttons: number }) => boolean;
  onPointerUp: () => boolean;
  /** The pointer was taken away: what was being dragged goes back. */
  onPointerCancel: () => void;
  /** Returns true when the key was consumed. */
  onKeyDown: (event: {
    key: string;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
    shiftKey: boolean;
    /** True for all but the first press of a key held down. */
    repeat?: boolean;
    preventDefault: () => void;
    stopPropagation: () => void;
  }) => boolean;
  overlay: React.ReactNode;
}

type Drag =
  | { kind: "anchor"; index: number; startClientX: number; startClientY: number; start: { x: number; y: number }; origin: { x: number; y: number }; base: PenAnchor[]; moved: boolean; node: Node }
  | { kind: "handle"; index: number; which: HandleName; startClientX: number; startClientY: number; start: { x: number; y: number }; origin: { x: number; y: number }; base: PenAnchor[]; moved: boolean; node: Node };

/** Two Alt-presses on one anchor within this time toggle corner/smooth. */
const ALT_DOUBLE_CLICK_MS = 500;

function hasCurves(node: Node): boolean {
  return !node.surface?.drawing_box && (node.surface?.curves?.length ?? 0) > 0;
}

/** What a drag works from: the points and the box they are counted in. */
const drawnAs = (node: Node): string => JSON.stringify([node.surface?.curves, node.geometry]);

/** The canvas maps points by offset only, so a path that is turned, itself or by a parent, is not edited here. */
function editable(node: Node, scene: readonly SceneBox[] | null | undefined): boolean {
  const turned = node.geometry.rotation !== 0 || Boolean(scene?.find((box) => box.id === node.id.value)?.rotation);
  return hasCurves(node) && !node.locked && !turned && pathModel(node.surface!.curves!) !== null;
}

export function usePathEdit(options: PathEditOptions): PathEditTool {
  const { t } = useI18n();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [selected, setSelectedState] = React.useState<number | null>(null);
  const [draft, setDraft] = React.useState<PenAnchor[] | null>(null);
  const [guides, setGuides] = React.useState<SnapGuide[]>([]);
  const editingRef = React.useRef<string | null>(null);
  const selectedRef = React.useRef<number | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const lastAltDownRef = React.useRef<{ index: number; time: number } | null>(null);
  const draftRef = React.useRef<PenAnchor[] | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const tRef = React.useRef(t);
  tRef.current = t;

  const setSelected = (index: number | null) => {
    selectedRef.current = index;
    setSelectedState(index);
  };
  const setDraftBoth = (next: PenAnchor[] | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  // Where the path sits in the world: the scene box when the engine has one, else its geometry.
  const modelOf = (o: PathEditOptions, id: string | null): { node: Node; model: PathModel; origin: { x: number; y: number } } | null => {
    if (!id || !o.page) return null;
    const node = o.page.nodes.find((item) => item.id.value === id);
    if (!node || !hasCurves(node)) return null;
    const scene = o.sceneNodes?.find((item) => item.id === id);
    const origin = scene ? { x: scene.x, y: scene.y } : { x: node.geometry.x, y: node.geometry.y };
    const model = pathModel(node.surface!.curves!, origin);
    return model ? { node, model, origin } : null;
  };
  const current = modelOf(options, editingId);
  const currentRef = React.useRef(current);
  currentRef.current = current;

  const exit = React.useCallback(() => {
    if (editingRef.current === null) return;
    editingRef.current = null;
    dragRef.current = null;
    setEditingId(null);
    setSelected(null);
    setDraftBoth(null);
    setGuides([]);
    optionsRef.current.report(tRef.current("pathEdit.report.exit"));
  }, []);

  const canEdit = React.useCallback((node: Node) => editable(node, optionsRef.current.sceneNodes), []);

  const enter = React.useCallback((nodeId: string): boolean => {
    const o = optionsRef.current;
    if (editingRef.current === nodeId) return true;
    const node = o.page?.nodes.find((item) => item.id.value === nodeId);
    if (!node || !hasCurves(node)) return false;
    if (!editable(node, optionsRef.current.sceneNodes)) {
      o.report(tRef.current("pathEdit.report.unsupported"));
      return false;
    }
    editingRef.current = nodeId;
    dragRef.current = null;
    setEditingId(nodeId);
    setSelected(null);
    setDraftBoth(null);
    if (!(o.selection.length === 1 && o.selection[0] === nodeId)) o.onSelectionChange([nodeId]);
    const model = pathModel(node.surface!.curves!);
    o.report(tRef.current("pathEdit.report.enter", { n: model?.anchors.length ?? 0 }));
    return true;
  }, []);

  // Leaving the Select tool, losing the selection or losing the path ends edit mode.
  React.useEffect(() => {
    if (editingRef.current === null) return;
    const stillThere = options.page?.nodes.some((node) => node.id.value === editingRef.current && editable(node, options.sceneNodes));
    if (!options.enabled || !options.selection.includes(editingRef.current) || !stillThere) exit();
  }, [options.enabled, options.selection, options.page, exit]);

  const worldOf = (event: EditPointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return screenToWorld(optionsRef.current.camera, event.clientX - rect.left, event.clientY - rect.top);
  };

  /** One UpdateNode batch for the path: new curves, and the box only when the path outgrew it. */
  const [keyStep] = React.useState(createKeyStep);
  /** `key` names what an arrow moves, so that a held one is one step of undo. */
  const commit = (worldCurves: CubicCurve[], nextSelected: number | null, message: (revision: number) => string, key?: { of: string; held: boolean }): boolean => {
    const o = optionsRef.current;
    const cur = currentRef.current;
    if (!cur || !o.page) return false;
    const { node, origin } = cur;
    const oldBox: Rect = { x: origin.x, y: origin.y, width: node.geometry.width, height: node.geometry.height };
    const box = refitBox(worldCurves, oldBox);
    const surface = cloneSurface(node.surface);
    surface.curves = toLocalCurves(worldCurves, box);
    const built = buildSurfaceCommand(o.document, node.id.value, surface);
    if (!built.ok) {
      o.report(built.message);
      return false;
    }
    let batch = built.batch;
    const grew = box.x !== oldBox.x || box.y !== oldBox.y || box.width !== oldBox.width || box.height !== oldBox.height;
    if (grew) {
      const { rect } = worldToLocalRect(o.page, o.sceneNodes, node.id.value, box);
      batch = {
        ...batch,
        operations: batch.operations.map((op) =>
          op.kind === "UpdateNode" ? { ...op, patch: { ...op.patch, geometry: { ...node.geometry, ...rect } } } : op,
        ),
      };
    }
    if (o.onPreview) {
      const preview = o.onPreview(batch);
      if (!preview.ok) {
        o.report(preview.error.message);
        return false;
      }
    }
    const applied = key ? keyStep.apply(key.of, key.held, batch, o.onCommand)! : o.onCommand(batch);
    if (!applied.ok) {
      o.report(applied.error.message);
      return false;
    }
    setSelected(nextSelected);
    o.report(message(applied.value.revision));
    return true;
  };

  const commitAnchors = (anchors: PenAnchor[], index: number, kind: "moved" | "handle", key?: { of: string; held: boolean }) => {
    const cur = currentRef.current;
    if (!cur) return;
    const curves = curvesFromAnchors(anchors, cur.model.closed, cur.model.ids);
    commit(curves, index, (revision) => tRef.current(kind === "moved" ? "pathEdit.report.moved" : "pathEdit.report.handle", { n: index + 1, revision }), key);
  };

  const snapFor = (event: EditPointerEvent, raw: { x: number; y: number }, origin: { x: number; y: number } | null) => {
    const o = optionsRef.current;
    const result = snapDrawPoint(raw, {
      targets: drawSnapTargets(o.page, o.sceneNodes, o.snapEnabled, editingRef.current ? [editingRef.current] : []),
      zoom: o.camera.zoom,
      pixelSnap: o.pixelSnap,
      origin,
      ...eventSnapState(event),
    });
    setGuides(result.guides);
    return result.point;
  };

  /** Corner <-> smooth for anchor `index`: ONE UpdateNode (curves, plus the box when handles outgrow it). */
  const toggleSmooth = (index: number) => {
    const cur = currentRef.current;
    if (!cur) return;
    const next = toggleAnchorSmooth(cur.model.anchors, index, cur.model.closed);
    if (!next) {
      optionsRef.current.report(tRef.current("pathEdit.report.toggleImpossible"));
      return;
    }
    const smooth = next[index]!.hin !== null || next[index]!.hout !== null;
    const curves = curvesFromAnchors(next, cur.model.closed, cur.model.ids);
    commit(curves, index, (revision) => tRef.current(smooth ? "pathEdit.report.smoothed" : "pathEdit.report.cornered", { n: index + 1, revision }));
  };

  const select = (index: number | null) => {
    setSelected(index);
    const cur = currentRef.current;
    if (index !== null && cur) optionsRef.current.report(tRef.current("pathEdit.report.point", { n: index + 1, total: cur.model.anchors.length }));
  };

  const onPointerDown: PathEditTool["onPointerDown"] = (event) => {
    const cur = currentRef.current;
    if (editingRef.current === null || !cur) return false;
    const o = optionsRef.current;
    const world = worldOf(event);
    const anchors = cur.model.anchors;
    const finger = event.pointerType === "touch";
    const radius = (finger ? EDIT_TOUCH_RADIUS_PX : EDIT_HIT_RADIUS_PX) / o.camera.zoom;
    const sel = selectedRef.current;
    const index = hitAnchor(anchors, world, radius);
    if (sel !== null && anchors[sel]) {
      const which = hitHandle(anchors[sel]!, world, radius);
      // A finger reaches both a short handle and its point: the nearer one is meant.
      const away = (p: { x: number; y: number }) => Math.hypot(p.x - world.x, p.y - world.y);
      if (which && (index < 0 || away(anchors[sel]![which]!) <= away(anchors[index]!))) {
        dragRef.current = {
          kind: "handle",
          index: sel,
          which,
          startClientX: event.clientX,
          startClientY: event.clientY,
          start: { ...anchors[sel]![which]! },
          origin: world,
          base: anchors,
          node: cur.node,
          moved: false,
        };
        return true;
      }
    }
    if (index >= 0) {
      // Alt+double-click toggles corner/smooth; the first press only selects.
      const now = Date.now();
      const last = lastAltDownRef.current;
      lastAltDownRef.current = event.altKey ? { index, time: now } : null;
      if (event.altKey && last && last.index === index && now - last.time <= ALT_DOUBLE_CLICK_MS) {
        lastAltDownRef.current = null;
        select(index);
        toggleSmooth(index);
        return true;
      }
      select(index);
      dragRef.current = {
        kind: "anchor",
        index,
        startClientX: event.clientX,
        startClientY: event.clientY,
        start: { x: anchors[index]!.x, y: anchors[index]!.y },
        origin: world,
        base: anchors,
        node: cur.node,
        moved: false,
      };
      return true;
    }
    const worldCurves = curvesFromAnchors(anchors, cur.model.closed, cur.model.ids);
    const segment = hitSegment(worldCurves, world, (finger ? EDIT_TOUCH_SEGMENT_PX : EDIT_SEGMENT_TOLERANCE_PX) / o.camera.zoom);
    if (segment) {
      const inserted = insertPoint(worldCurves, segment.segment, segment.t);
      if (inserted) {
        commit(inserted.curves, inserted.anchorIndex, (revision) => tRef.current("pathEdit.report.inserted", { n: inserted.anchorIndex + 1, revision }));
      }
      return true;
    }
    exit();
    return false;
  };

  /**
   * A drag works from the path as it was pressed. When a key, the assistant or another person changed it since,
   * letting go would write the old path over the change, so the drag is dropped instead.
   */
  const dropIfChanged = (drag: Drag, node: Node): boolean => {
    if (drag.node === node) return false;
    if (drawnAs(drag.node) === drawnAs(node)) {
      drag.node = node;
      return false;
    }
    dragRef.current = null;
    setDraftBoth(null);
    setGuides([]);
    optionsRef.current.report(tRef.current("pathEdit.report.changed"));
    return true;
  };

  const onPointerMove: PathEditTool["onPointerMove"] = (event) => {
    const drag = dragRef.current;
    const cur = currentRef.current;
    if (!drag || !cur) return false;
    if (event.buttons === 0) return false;
    if (dropIfChanged(drag, cur.node)) return true;
    if (!drag.moved && Math.hypot(event.clientX - drag.startClientX, event.clientY - drag.startClientY) < PEN_DRAG_THRESHOLD_PX) return true;
    drag.moved = true;
    const raw = worldOf(event);
    const target = { x: drag.start.x + raw.x - drag.origin.x, y: drag.start.y + raw.y - drag.origin.y };
    if (drag.kind === "anchor") {
      const ref = angleReference(drag.base, drag.index, cur.model.closed);
      const point = snapFor(event, target, ref);
      setDraftBoth(moveAnchor(drag.base, drag.index, point));
    } else {
      const anchor = drag.base[drag.index]!;
      const point = snapFor(event, target, { x: anchor.x, y: anchor.y });
      setDraftBoth(moveHandle(drag.base, drag.index, drag.which, point, !event.altKey));
    }
    return true;
  };

  const onPointerUp: PathEditTool["onPointerUp"] = () => {
    const drag = dragRef.current;
    if (!drag) return false;
    if (currentRef.current && dropIfChanged(drag, currentRef.current.node)) return true;
    dragRef.current = null;
    setGuides([]);
    const next = draftRef.current;
    setDraftBoth(null);
    if (drag.moved && next) commitAnchors(next, drag.index, drag.kind === "anchor" ? "moved" : "handle");
    return true;
  };

  const onPointerCancel: PathEditTool["onPointerCancel"] = () => {
    if (dragRef.current) {
      dragRef.current = null;
      setDraftBoth(null);
      setGuides([]);
      optionsRef.current.report(tRef.current("pathEdit.report.cancelled"));
    }
  };

  const onKeyDown: PathEditTool["onKeyDown"] = (event) => {
    const o = optionsRef.current;
    const cur = currentRef.current;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (editingRef.current === null) {
      // Enter on a selected, editable path enters edit mode.
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || !o.enabled || o.selection.length !== 1) return false;
      const node = o.page?.nodes.find((item) => item.id.value === o.selection[0]);
      if (!node || !hasCurves(node)) return false;
      consume();
      enter(node.id.value);
      return true;
    }
    if (!cur) return false;
    if (event.key === "Escape") {
      if (dragRef.current) {
        dragRef.current = null;
        setDraftBoth(null);
        setGuides([]);
        o.report(tRef.current("pathEdit.report.cancelled"));
      } else exit();
      return consume();
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const sel = selectedRef.current;
    const count = cur.model.anchors.length;
    if (event.key === "[" || event.key === "]") {
      const step = event.key === "]" ? 1 : -1;
      select(sel === null ? (step > 0 ? 0 : count - 1) : (sel + step + count) % count);
      return consume();
    }
    if (event.key === "c" || event.key === "C") {
      if (event.shiftKey) return false;
      if (sel === null) {
        o.report(tRef.current("pathEdit.report.noPointToggle"));
        return consume();
      }
      toggleSmooth(sel);
      return consume();
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      if (sel === null) {
        o.report(tRef.current("pathEdit.report.noPoint"));
        return consume();
      }
      const worldCurves = curvesFromAnchors(cur.model.anchors, cur.model.closed, cur.model.ids);
      const next = deletePoint(worldCurves, sel);
      if (!next) o.report(tRef.current("surface.vector.deletePointMin"));
      else {
        const left = (cur.model.closed ? next.length : next.length + 1) - 1;
        commit(next, Math.min(sel, left), (revision) => tRef.current("pathEdit.report.deleted", { n: sel + 1, revision }));
      }
      return consume();
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const dir = arrows[event.key];
    if (dir) {
      if (sel === null) return false; // no anchor selected: the arrow keys keep nudging the layer
      const amount = getNudgeSnapshot()[event.shiftKey ? "big" : "small"];
      commitAnchors(nudgeAnchor(cur.model.anchors, sel, dir[0] * amount, dir[1] * amount), sel, "moved", { of: `${cur.node.id.value} ${sel}`, held: event.repeat === true });
      return consume();
    }
    return false;
  };

  let overlay: React.ReactNode = null;
  if (options.enabled && editingId && current) {
    const camera = options.camera;
    const screen = (p: { x: number; y: number }) => worldToScreen(camera, p.x, p.y);
    const anchors = draft ?? current.model.anchors;
    const curves = curvesFromAnchors(anchors, current.model.closed, current.model.ids);
    const d = curves
      .map((c, i) => {
        const a = screen(c.p0);
        const c1 = screen(c.c1);
        const c2 = screen(c.c2);
        const b = screen(c.p1);
        return `${i === 0 ? `M${a.x} ${a.y} ` : ""}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${b.x} ${b.y}`;
      })
      .join(" ");
    overlay = (
      <svg className="lh-pen-overlay" aria-hidden="true" data-testid="path-edit-overlay">
        <path className="lh-pen-path" d={d} fill="none" />
        {anchors.map((anchor, i) => {
          const p = screen(anchor);
          const isSelected = selected === i;
          const hin = isSelected && anchor.hin ? screen(anchor.hin) : null;
          const hout = isSelected && anchor.hout ? screen(anchor.hout) : null;
          return (
            <g key={i}>
              {hin ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hin.x} y2={hin.y} /> : null}
              {hout ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hout.x} y2={hout.y} /> : null}
              {hin ? <circle className="lh-pen-handle" data-handle="hin" data-anchor-index={i} cx={hin.x} cy={hin.y} r={3} /> : null}
              {hout ? <circle className="lh-pen-handle" data-handle="hout" data-anchor-index={i} cx={hout.x} cy={hout.y} r={3} /> : null}
              <rect
                className={isSelected ? "lh-pen-anchor lh-pen-anchor--selected" : "lh-pen-anchor"}
                data-anchor-index={i}
                data-selected={isSelected ? "true" : "false"}
                x={p.x - 3.5}
                y={p.y - 3.5}
                width={7}
                height={7}
              />
            </g>
          );
        })}
        {renderGuideLines(guides, camera)}
      </svg>
    );
  }

  return { editingId, canEdit, enter, exit, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, overlay };
}
