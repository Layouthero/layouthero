// D64b and V5-F07 "Edit any path": point editing on the canvas as a self-contained hook, like penTool.tsx.
// CanvasViewport forwards pointer and key events to it while `tool === "select"` and renders `overlay` and `bar`.
// It edits every run of one path layer, turned or not. All work is in px of the layer: a press is turned back into
// them and the overlay turns them forward. A drag is held as a draft (nothing is committed per pointermove) and
// lands as ONE UpdateNode on release, validated with `onPreview` first: one undo step per edit.

import * as React from "react";
import {
  addPoint,
  bendSegment,
  breakAt,
  deletePoints,
  deleteSegment,
  isEndPoint,
  joinEnds,
  locatePoint,
  movePoints,
  pointCount,
  pointIndex,
  pointType,
  pointsInLasso,
  pointsInRect,
  readRuns,
  segmentEnds,
  turnPoint,
  uprightPoint,
  withHandle,
  withPointType,
  writeRuns,
  type ApplyResult,
  type CommandResult,
  type Document,
  type HandleSide,
  type Node,
  type Page,
  type PathPoint,
  type PathRun,
  type PointType,
  type PreviewResult,
  type Vec2,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { screenToWorld, worldToScreen } from "./camera.ts";
import { drawSnapTargets, eventSnapState, renderGuideLines, snapDrawPoint } from "./drawSnap.tsx";
import { createKeyStep } from "./keyStep.ts";
import { getNudgeSnapshot } from "../preferences.ts";
import { PointBar, type PointAction, type PointBarState } from "./PathPointBar.tsx";
import { pathCommand, surfaceWithRuns, type PathChange } from "./pathDoc.ts";
import { EDIT_HIT_RADIUS_PX, EDIT_SEGMENT_TOLERANCE_PX, PATH_EDIT_LIMIT, EDIT_TOUCH_RADIUS_PX, EDIT_TOUCH_SEGMENT_PX, angleReference, hitAnchor, hitHandle, hitSegment } from "./pathEdit.ts";
import { PEN_DRAG_THRESHOLD_PX } from "./penPath.ts";
import type { SnapGuide } from "./snap.ts";
import type { Camera, CanvasBatch, SceneBox } from "./types.ts";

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
  /** A click beside the path ended point editing: select what lies at this point of the page. */
  onClickOutside: (world: Vec2) => void;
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
  /** True when `node` has a path whose points the canvas can edit (not locked). */
  canEdit: (node: Node) => boolean;
  enter: (nodeId: string) => boolean;
  exit: () => void;
  /** Returns true when the press was consumed. */
  onPointerDown: (event: EditPointerEvent) => boolean;
  onPointerMove: (event: EditPointerEvent & { buttons: number }) => boolean;
  onPointerUp: () => boolean;
  /** The pointer was taken away: what was being dragged goes back. */
  onPointerCancel: () => void;
  /** Returns true when the key was consumed. */
  onKeyDown: (event: {
    key: string;
    code?: string;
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
  bar: React.ReactNode;
}

/** Where the press started, on the screen and in px of the layer, and the path as it was then. */
type Press = { clientX: number; clientY: number; local: Vec2; moved: boolean; node: Node };
type Drag =
  | (Press & { kind: "points"; index: number; base: PathRun[]; chosen: ReadonlySet<number>; collapse: boolean })
  | (Press & { kind: "handle"; index: number; side: HandleSide; base: PathRun[]; start: Vec2 })
  | (Press & { kind: "segment"; segment: number; t: number; base: PathRun[] })
  | (Press & { kind: "choose"; before: ReadonlySet<number>; world: Vec2; outline: Vec2[] });

/** Two Alt-presses on one anchor within this time toggle corner/smooth. */
const ALT_DOUBLE_CLICK_MS = 500;
const NONE: ReadonlySet<number> = new Set<number>();
const TYPE_REPORT = {
  corner: "pathEdit.report.cornered",
  smooth: "pathEdit.report.smoothed",
  aligned: "pathEdit.report.aligned",
  free: "pathEdit.report.freed",
} as const;

function hasCurves(node: Node): boolean {
  return !node.surface?.drawing_box && (node.surface?.curves?.length ?? 0) > 0;
}
const editable = (node: Node): boolean => hasCurves(node) && !node.locked;
/** What a drag works from: the points and the box they are counted in. */
const drawnAs = (node: Node): string => JSON.stringify([node.surface?.curves, node.geometry]);

/** Where the layer shows on the page: the scene box when the engine has one, else its geometry. */
function frameOf(node: Node, scene: SceneBox | undefined) {
  const box = scene ?? node.geometry;
  const rotation = scene ? (scene.rotation ?? 0) : node.geometry.rotation;
  const turned = { x: box.x, y: box.y, width: box.width, height: box.height, rotation };
  const centre = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  return {
    rotation,
    toLocal(world: Vec2): Vec2 {
      const upright = uprightPoint(turned, world.x, world.y);
      return { x: upright.x - turned.x, y: upright.y - turned.y };
    },
    toWorld: (local: Vec2): Vec2 => turnPoint({ x: turned.x + local.x, y: turned.y + local.y }, centre, rotation),
  };
}

export function usePathEdit(options: PathEditOptions): PathEditTool {
  const { t } = useI18n();
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [chosen, setChosenState] = React.useState<ReadonlySet<number>>(NONE);
  const [draft, setDraft] = React.useState<PathRun[] | null>(null);
  const [outline, setOutline] = React.useState<{ lasso: boolean; points: Vec2[] } | null>(null);
  const [guides, setGuides] = React.useState<SnapGuide[]>([]);
  const [lasso, setLasso] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  /** "Aligned" and "free" asked for points whose handles happen to be mirrored; kept while the path is edited. */
  const [types, setTypes] = React.useState<ReadonlyMap<number, PointType>>(new Map());
  const editingRef = React.useRef<string | null>(null);
  const chosenRef = React.useRef<ReadonlySet<number>>(NONE);
  /** The point that `[` and `]` walk from. */
  const cursorRef = React.useRef<number | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const lastAltDownRef = React.useRef<{ index: number; time: number } | null>(null);
  const draftRef = React.useRef<PathRun[] | null>(null);
  const optionsRef = React.useRef(options);
  optionsRef.current = options;
  const tRef = React.useRef(t);
  tRef.current = t;

  const setChosen = (next: ReadonlySet<number>) => {
    chosenRef.current = next;
    setChosenState(next);
  };
  const setDraftBoth = (next: PathRun[] | null) => {
    draftRef.current = next;
    setDraft(next);
  };

  const modelOf = (o: PathEditOptions, id: string | null) => {
    if (!id || !o.page) return null;
    const node = o.page.nodes.find((item) => item.id.value === id);
    if (!node || !hasCurves(node)) return null;
    const frame = frameOf(node, o.sceneNodes?.find((item) => item.id === id));
    return { node, frame, runs: readRuns(node.surface!.curves!) };
  };
  const current = modelOf(options, editingId);
  const currentRef = React.useRef(current);
  currentRef.current = current;

  const reset = () => {
    dragRef.current = null;
    cursorRef.current = null;
    setChosen(NONE);
    setDraftBoth(null);
    setOutline(null);
    setGuides([]);
    setTypes(new Map());
  };

  const exit = React.useCallback(() => {
    if (editingRef.current === null) return;
    editingRef.current = null;
    setEditingId(null);
    reset();
    optionsRef.current.report(tRef.current("pathEdit.report.exit"));
  }, []);

  const canEdit = React.useCallback((node: Node) => editable(node), []);

  const enter = React.useCallback((nodeId: string): boolean => {
    const o = optionsRef.current;
    if (editingRef.current === nodeId) return true;
    const node = o.page?.nodes.find((item) => item.id.value === nodeId);
    if (!node || !hasCurves(node)) return false;
    if (!editable(node)) {
      o.report(tRef.current("pathEdit.report.unsupported"));
      return false;
    }
    const points = pointCount(readRuns(node.surface!.curves!));
    if (points > PATH_EDIT_LIMIT) {
      o.report(tRef.current("pathEdit.report.tooMany", { n: points, limit: PATH_EDIT_LIMIT }));
      return false;
    }
    editingRef.current = nodeId;
    setEditingId(nodeId);
    reset();
    if (!(o.selection.length === 1 && o.selection[0] === nodeId)) o.onSelectionChange([nodeId]);
    o.report(tRef.current("pathEdit.report.enter", { n: points }));
    return true;
  }, []);

  // Leaving the Select tool, losing the selection or losing the path ends edit mode.
  React.useEffect(() => {
    if (editingRef.current === null) return;
    const stillThere = options.page?.nodes.some((node) => node.id.value === editingRef.current && editable(node));
    if (!options.enabled || !options.selection.includes(editingRef.current) || !stillThere) exit();
  }, [options.enabled, options.selection, options.page, exit]);

  // An undo or another editor may leave fewer points than are chosen.
  const count = current ? pointCount(current.runs) : 0;
  React.useEffect(() => {
    if (editingRef.current !== null && [...chosenRef.current].some((index) => index >= count)) {
      setChosen(new Set([...chosenRef.current].filter((index) => index < count)));
    }
  }, [count]);

  const worldOf = (event: EditPointerEvent) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return screenToWorld(optionsRef.current.camera, event.clientX - rect.left, event.clientY - rect.top);
  };

  const typeOf = (index: number, point: PathPoint): PointType => {
    const read = pointType(point);
    const asked = types.get(index);
    if (asked === "aligned" && (read === "smooth" || read === "aligned")) return "aligned";
    if (asked === "free" && read !== "corner") return "free";
    return read;
  };

  /** One command for the change; the chosen points and the message follow only when it was accepted. */
  const [keyStep] = React.useState(createKeyStep);
  /** `key` names what an arrow moves, so that a held one is one step of undo. */
  const commit = (change: PathChange, next: ReadonlySet<number>, message: (revision: number) => string, key?: { of: string; held: boolean }): boolean => {
    const o = optionsRef.current;
    const cur = currentRef.current;
    if (!cur) return false;
    const built = pathCommand(o.document, cur.node, surfaceWithRuns(cur.node.surface, change));
    if (!built.ok) {
      o.report(built.message);
      return false;
    }
    if (o.onPreview) {
      const preview = o.onPreview(built.batch);
      if (!preview.ok) {
        o.report(preview.error.message);
        return false;
      }
    }
    const applied = key ? keyStep.apply(key.of, key.held, built.batch, o.onCommand)! : o.onCommand(built.batch);
    if (!applied.ok) {
      o.report(applied.error.message);
      return false;
    }
    setChosen(next);
    o.report(message(applied.value.revision));
    return true;
  };

  /** A change that adds or takes points away: their numbers change, so what was asked by number is forgotten. */
  const restructure: typeof commit = (change, next, message) => {
    // A path grows no further than what is edited one by one: past that it could not be opened again.
    const surface = currentRef.current?.node.surface;
    if (surface?.curves) {
      const then = pointCount(readRuns(surfaceWithRuns(surface, change).curves!));
      if (then > PATH_EDIT_LIMIT && then > pointCount(readRuns(surface.curves))) {
        report(tRef.current("pathEdit.report.full", { limit: PATH_EDIT_LIMIT }));
        return false;
      }
    }
    const done = commit(change, next, message);
    if (done) {
      cursorRef.current = null;
      setTypes(new Map());
    }
    return done;
  };

  const report = (message: string) => optionsRef.current.report(message);

  const commitMove = (runs: PathRun[], points: ReadonlySet<number>, key?: { of: string; held: boolean }) => {
    const [first] = points;
    commit({ runs }, points, (revision) =>
      points.size === 1
        ? tRef.current("pathEdit.report.moved", { n: first! + 1, revision })
        : tRef.current("pathEdit.report.movedMany", { count: points.size, revision }),
    key);
  };

  const choose = (next: ReadonlySet<number>) => {
    setChosen(next);
    const cur = currentRef.current;
    if (!cur || next.size === 0) return;
    const [first] = next;
    report(
      next.size === 1
        ? tRef.current("pathEdit.report.point", { n: first! + 1, total: pointCount(cur.runs) })
        : tRef.current("pathEdit.report.points", { count: next.size }),
    );
  };

  // ---------------------------------------------------------------- actions of the bar and the keys

  const applyType = (type: PointType) => {
    const cur = currentRef.current;
    const points = chosenRef.current;
    if (!cur || points.size === 0) return;
    let runs: PathRun[] = cur.runs;
    let changed = 0;
    for (const index of points) {
      const next = withPointType(runs, index, type);
      if (!next) continue;
      runs = next;
      changed += 1;
    }
    if (changed === 0) {
      report(tRef.current("pathEdit.report.toggleImpossible"));
      return;
    }
    const asked = new Map(types);
    for (const index of points) {
      if (type === "aligned" || type === "free") asked.set(index, type);
      else asked.delete(index);
    }
    const [first] = points;
    const message = (revision: number) =>
      points.size === 1
        ? tRef.current(TYPE_REPORT[type], { n: first! + 1, revision })
        : tRef.current("pathEdit.report.typed", { count: points.size, revision });
    // "Aligned" of a mirrored pair moves nothing: there is no command, only what the next drag keeps.
    const same = JSON.stringify(writeRuns(runs)) === JSON.stringify(writeRuns(cur.runs));
    if (same) {
      setTypes(asked);
      report(tRef.current("pathEdit.report.typeKept"));
    } else if (commit({ runs }, points, message)) setTypes(asked);
  };

  /** Corner and smooth, as `C` and Alt+double-click: all to corners when none is a corner already. */
  const toggle = (points: ReadonlySet<number>) => {
    const cur = currentRef.current;
    if (!cur) return;
    const all = cur.runs.flatMap((run) => run.points);
    const toCorner = [...points].every((index) => all[index] && pointType(all[index]!) !== "corner");
    setChosen(points);
    applyType(toCorner ? "corner" : "smooth");
  };

  /** The run that "close" and "open" act on: that of the first chosen point, or the only one there is. */
  const targetRun = (runs: PathRun[], points: ReadonlySet<number>): number | null => {
    const [first] = points;
    if (first !== undefined) return locatePoint(runs, first)?.run ?? null;
    return runs.length === 1 ? 0 : null;
  };

  /** The segment whose two ends are the two chosen points, or -1. */
  const chosenSegment = (runs: PathRun[], points: ReadonlySet<number>): number => {
    if (points.size !== 2) return -1;
    for (let segment = 0; ; segment += 1) {
      const ends = segmentEnds(runs, segment);
      if (!ends) return -1;
      if (points.has(ends[0]) && points.has(ends[1])) return segment;
    }
  };

  const deleteChosen = () => {
    const cur = currentRef.current;
    const points = chosenRef.current;
    if (!cur) return;
    if (points.size === 0) {
      report(tRef.current("pathEdit.report.noPoint"));
      return;
    }
    const next = deletePoints(cur.runs, points);
    if (!next) {
      report(tRef.current("surface.vector.deletePointMin"));
      return;
    }
    const [first] = points;
    // One point gone leaves its neighbour chosen, so that the key can be pressed again.
    const after = points.size === 1 ? new Set([Math.min(first!, pointCount(next) - 1)]) : NONE;
    restructure({ runs: next }, after, (revision) =>
      points.size === 1
        ? tRef.current("pathEdit.report.deleted", { n: first! + 1, revision })
        : tRef.current("pathEdit.report.deletedMany", { count: points.size, revision }),
    );
  };

  const act = (action: PointAction) => {
    const cur = currentRef.current;
    if (!cur) return;
    const points = chosenRef.current;
    const runs = cur.runs;
    const [first, second] = points;
    const revisionMessage = (key: "broken" | "joined" | "closed" | "opened" | "segmentDeleted") => (revision: number) =>
      tRef.current(`pathEdit.report.${key}`, { revision });
    if (action === "done") {
      exit();
      return;
    }
    if (action === "delete") {
      deleteChosen();
      return;
    }
    /** A break at a point; both new ends stay chosen, so that the next press can join them again. */
    const breakRun = (at: number, message: "broken" | "opened") => {
      const place = locatePoint(runs, at);
      const next = breakAt(runs, at);
      if (!next || !place) return;
      const ends = runs[place.run]!.closed
        ? [pointIndex(next, place.run, 0), pointIndex(next, place.run, next[place.run]!.points.length - 1)]
        : [at, at + 1];
      restructure({ runs: next, opened: true }, new Set(ends), revisionMessage(message));
    };
    if (action === "break" && first !== undefined) {
      breakRun(first, "broken");
      return;
    }
    if (action === "join" && first !== undefined && second !== undefined) {
      const same = locatePoint(runs, first)?.run === locatePoint(runs, second)?.run;
      const joined = joinEnds(runs, first, second);
      if (!joined) {
        report(tRef.current("surface.vector.joinNone"));
        return;
      }
      // A point of the run that was made stays chosen: "close" and "open" act on its run.
      restructure({ runs: joined.runs, closed: same ? joined.run : undefined }, new Set([pointIndex(joined.runs, joined.run, 0)]), revisionMessage(same ? "closed" : "joined"));
      return;
    }
    const target = targetRun(runs, points);
    if (action === "close" && target !== null) {
      const run = runs[target]!;
      let next: PathRun[] = runs;
      // A run whose ends meet already is drawn open only because the layer says so.
      if (!run.closed) {
        const joined = joinEnds(runs, pointIndex(runs, target, 0), pointIndex(runs, target, run.points.length - 1));
        if (!joined) {
          report(tRef.current("surface.vector.joinNone"));
          return;
        }
        next = joined.runs;
      }
      restructure({ runs: next, closed: target }, new Set([pointIndex(next, target, 0)]), revisionMessage("closed"));
      return;
    }
    if (action === "open" && target !== null) {
      // At the chosen point of that run, or at its start: no segment goes.
      breakRun(first !== undefined ? first : pointIndex(runs, target, 0), "opened");
      return;
    }
    if (action === "deleteSegment" && first !== undefined && second !== undefined) {
      const next = deleteSegment(runs, chosenSegment(runs, points));
      if (!next) return;
      // The two points the segment ran between stay chosen, where they are still there.
      const old = runs.flatMap((run) => run.points);
      const kept = next.flatMap((run) => run.points).flatMap((p, index) => ([old[first]!, old[second]!].some((q) => p.x === q.x && p.y === q.y) ? [index] : []));
      restructure({ runs: next, opened: true }, new Set(kept), revisionMessage("segmentDeleted"));
    }
  };

  // ---------------------------------------------------------------- pointer

  const onPointerDown: PathEditTool["onPointerDown"] = (event) => {
    const cur = currentRef.current;
    if (editingRef.current === null || !cur) return false;
    const o = optionsRef.current;
    const world = worldOf(event);
    const local = cur.frame.toLocal(world);
    const press: Press = { clientX: event.clientX, clientY: event.clientY, local, moved: false, node: cur.node };
    const runs = cur.runs;
    const all = runs.flatMap((run) => run.points);
    const finger = event.pointerType === "touch";
    const radius = (finger ? EDIT_TOUCH_RADIUS_PX : EDIT_HIT_RADIUS_PX) / o.camera.zoom;
    const points = chosenRef.current;
    const additive = event.shiftKey === true || adding;
    const [only] = points;
    const index = hitAnchor(all, local, radius);
    if (points.size === 1 && all[only!]) {
      const side = hitHandle(all[only!]!, local, radius);
      // A finger reaches both a short handle and its point: the nearer one is meant.
      const away = (p: Vec2) => Math.hypot(p.x - local.x, p.y - local.y);
      if (side && (index < 0 || away(all[only!]![side]!) <= away(all[index]!))) {
        dragRef.current = { ...press, kind: "handle", index: only!, side, base: runs, start: { ...all[only!]![side]! } };
        return true;
      }
    }
    if (index >= 0) {
      // Alt+double-click toggles corner/smooth; the first press only chooses.
      const now = Date.now();
      const last = lastAltDownRef.current;
      lastAltDownRef.current = event.altKey ? { index, time: now } : null;
      if (event.altKey && last && last.index === index && now - last.time <= ALT_DOUBLE_CLICK_MS) {
        lastAltDownRef.current = null;
        toggle(new Set([index]));
        return true;
      }
      cursorRef.current = index;
      if (additive) {
        const next = new Set(points);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        choose(next);
        if (next.has(index)) dragRef.current = { ...press, kind: "points", index, base: runs, chosen: next, collapse: false };
        return true;
      }
      const next = points.has(index) ? points : new Set([index]);
      if (next !== points) choose(next);
      dragRef.current = { ...press, kind: "points", index, base: runs, chosen: next, collapse: next.size > 1 };
      return true;
    }
    const segment = hitSegment(writeRuns(runs), local, (finger ? EDIT_TOUCH_SEGMENT_PX : EDIT_SEGMENT_TOLERANCE_PX) / o.camera.zoom);
    if (segment) {
      dragRef.current = { ...press, kind: "segment", segment: segment.segment, t: segment.t, base: runs };
      return true;
    }
    dragRef.current = { ...press, kind: "choose", before: additive ? points : NONE, world, outline: [local] };
    return true;
  };

  /**
   * A drag works from the path as it was pressed. When a key, the assistant or another person changed it since,
   * letting go would write the old path over the change, so the drag is dropped instead.
   */
  const dropIfChanged = (drag: Drag, node: Node): boolean => {
    if (drag.kind === "choose" || drag.node === node) return false;
    if (drawnAs(drag.node) === drawnAs(node)) {
      drag.node = node;
      return false;
    }
    dragRef.current = null;
    setDraftBoth(null);
    setGuides([]);
    report(tRef.current("pathEdit.report.changed"));
    return true;
  };

  const onPointerMove: PathEditTool["onPointerMove"] = (event) => {
    const drag = dragRef.current;
    const cur = currentRef.current;
    if (!drag || !cur) return false;
    if (event.buttons === 0) return false;
    if (dropIfChanged(drag, cur.node)) return true;
    if (!drag.moved && Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY) < PEN_DRAG_THRESHOLD_PX) return true;
    drag.moved = true;
    const o = optionsRef.current;
    const local = cur.frame.toLocal(worldOf(event));
    const by = { x: local.x - drag.local.x, y: local.y - drag.local.y };
    /** Where `from`, pulled with the pointer, comes to lie. A turned layer does not snap: the guides are upright. */
    const snapped = (from: Vec2, origin: Vec2 | null): Vec2 => {
      const target = { x: from.x + by.x, y: from.y + by.y };
      if (cur.frame.rotation !== 0) return target;
      const result = snapDrawPoint(cur.frame.toWorld(target), {
        targets: drawSnapTargets(o.page, o.sceneNodes, o.snapEnabled, editingRef.current ? [editingRef.current] : []),
        zoom: o.camera.zoom,
        pixelSnap: o.pixelSnap,
        origin: origin ? cur.frame.toWorld(origin) : null,
        ...eventSnapState(event),
      });
      setGuides(result.guides);
      return cur.frame.toLocal(result.point);
    };
    if (drag.kind === "points") {
      const place = locatePoint(drag.base, drag.index)!;
      const run = drag.base[place.run]!;
      const from = run.points[place.point]!;
      const to = snapped(from, angleReference(run.points, place.point, run.closed));
      setDraftBoth(movePoints(drag.base, drag.chosen, to.x - from.x, to.y - from.y));
    } else if (drag.kind === "handle") {
      const place = locatePoint(drag.base, drag.index)!;
      const point = drag.base[place.run]!.points[place.point]!;
      const to = snapped(drag.start, point);
      const next = drag.base.map((run) => ({ ...run, points: [...run.points] }));
      next[place.run]!.points[place.point] = withHandle(point, drag.side, to, event.altKey ? "free" : typeOf(drag.index, point));
      setDraftBoth(next);
    } else if (drag.kind === "segment") {
      setDraftBoth(bendSegment(drag.base, drag.segment, drag.t, by.x, by.y, typeOf));
    } else {
      if (lasso) drag.outline.push(local);
      else drag.outline = [drag.local, local];
      const inside = lasso ? pointsInLasso(cur.runs, drag.outline) : pointsInRect(cur.runs, drag.local, local);
      setChosen(new Set([...drag.before, ...inside]));
      setOutline({ lasso, points: [...drag.outline] });
    }
    return true;
  };

  const onPointerUp: PathEditTool["onPointerUp"] = () => {
    const drag = dragRef.current;
    if (!drag) return false;
    if (currentRef.current && dropIfChanged(drag, currentRef.current.node)) return true;
    dragRef.current = null;
    setGuides([]);
    setOutline(null);
    const next = draftRef.current;
    setDraftBoth(null);
    if (drag.kind === "points") {
      if (drag.moved && next) commitMove(next, drag.chosen);
      else if (!drag.moved && drag.collapse) choose(new Set([drag.index]));
    } else if (drag.kind === "handle") {
      if (drag.moved && next) {
        commit({ runs: next }, new Set([drag.index]), (revision) => tRef.current("pathEdit.report.handle", { n: drag.index + 1, revision }));
      }
    } else if (drag.kind === "segment") {
      if (drag.moved) {
        if (next) commit({ runs: next }, chosenRef.current, (revision) => tRef.current("pathEdit.report.bent", { revision }));
      } else {
        const added = addPoint(drag.base, drag.segment, drag.t);
        if (added) restructure({ runs: added.runs }, new Set([added.index]), (revision) => tRef.current("pathEdit.report.inserted", { n: added.index + 1, revision }));
      }
    } else if (drag.moved) {
      choose(chosenRef.current);
    } else if (drag.before.size === 0 && !adding) {
      exit();
      optionsRef.current.onClickOutside(drag.world);
    }
    return true;
  };

  const onPointerCancel = () => {
    if (dragRef.current) cancel();
  };

  const cancel = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "choose") setChosen(drag.before);
    setDraftBoth(null);
    setOutline(null);
    setGuides([]);
    report(tRef.current("pathEdit.report.cancelled"));
  };

  // ---------------------------------------------------------------- keys

  const onKeyDown: PathEditTool["onKeyDown"] = (event) => {
    const o = optionsRef.current;
    const cur = currentRef.current;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (editingRef.current === null) {
      // Enter on a selected path enters edit mode.
      if (event.key !== "Enter" || event.ctrlKey || event.metaKey || event.altKey || !o.enabled || o.selection.length !== 1) return false;
      const node = o.page?.nodes.find((item) => item.id.value === o.selection[0]);
      if (!node || !hasCurves(node)) return false;
      consume();
      enter(node.id.value);
      return true;
    }
    if (!cur) return false;
    if (event.key === "Escape") {
      if (dragRef.current) cancel();
      else exit();
      return consume();
    }
    const total = pointCount(cur.runs);
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.key === "a" || event.key === "A")) {
      choose(new Set(Array.from({ length: total }, (_, index) => index)));
      return consume();
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return false;
    const points = chosenRef.current;
    const back = event.code === "BracketLeft" || event.key === "[";
    if (back || event.code === "BracketRight" || event.key === "]") {
      const step = back ? -1 : 1;
      const [first] = points;
      const from = cursorRef.current ?? first ?? null;
      const to = from === null ? (step > 0 ? 0 : total - 1) : (from + step + total) % total;
      cursorRef.current = to;
      choose(event.shiftKey ? new Set([...points, to]) : new Set([to]));
      return consume();
    }
    if (event.key === "c" || event.key === "C") {
      if (event.shiftKey) return false;
      if (points.size === 0) report(tRef.current("pathEdit.report.noPointToggle"));
      else toggle(points);
      return consume();
    }
    if (event.key === "Delete" || event.key === "Backspace") {
      deleteChosen();
      return consume();
    }
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = arrows[event.key];
    if (direction) {
      if (points.size === 0) return false; // no point chosen: the arrow keys keep nudging the layer
      const amount = getNudgeSnapshot()[event.shiftKey ? "big" : "small"];
      // The way on the screen, turned back into the layer.
      const by = turnPoint({ x: direction[0] * amount, y: direction[1] * amount }, { x: 0, y: 0 }, -cur.frame.rotation);
      commitMove(movePoints(cur.runs, points, by.x, by.y), points, { of: `${cur.node.id.value} ${[...points].join(",")}`, held: event.repeat === true });
      return consume();
    }
    return false;
  };

  // ---------------------------------------------------------------- drawing

  let overlay: React.ReactNode = null;
  let bar: React.ReactNode = null;
  if (options.enabled && editingId && current) {
    const camera = options.camera;
    const screen = (p: Vec2) => {
      const world = current.frame.toWorld(p);
      return worldToScreen(camera, world.x, world.y);
    };
    const runs = draft ?? current.runs;
    const xy = (p: Vec2) => {
      const at = screen(p);
      return `${at.x} ${at.y}`;
    };
    const d = runs
      .map((run) => writeRuns([run]).map((c, i) => `${i === 0 ? `M${xy(c.p0)} ` : ""}C${xy(c.c1)} ${xy(c.c2)} ${xy(c.p1)}`).join(" "))
      .join(" ");
    const all = runs.flatMap((run) => run.points);
    const single = chosen.size === 1;
    const lines = outline ? outline.points.map(screen) : null;
    let choice: string | null = null;
    if (outline && !outline.lasso && outline.points.length === 2) {
      const [a, b] = outline.points as [Vec2, Vec2];
      choice = `M${xy(a)} L${xy({ x: b.x, y: a.y })} L${xy(b)} L${xy({ x: a.x, y: b.y })} Z`;
    } else if (lines) choice = `M${lines.map((p) => `${p.x} ${p.y}`).join(" L")} Z`;
    overlay = (
      <svg className="lh-pen-overlay" aria-hidden="true" data-testid="path-edit-overlay">
        <path className="lh-pen-path" d={d} fill="none" />
        {all.map((point, i) => {
          const p = screen(point);
          const isChosen = chosen.has(i);
          const hin = single && isChosen && point.hin ? screen(point.hin) : null;
          const hout = single && isChosen && point.hout ? screen(point.hout) : null;
          return (
            <g key={i}>
              {hin ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hin.x} y2={hin.y} /> : null}
              {hout ? <line className="lh-pen-handle-line" x1={p.x} y1={p.y} x2={hout.x} y2={hout.y} /> : null}
              {hin ? <circle className="lh-pen-handle" data-handle="hin" data-anchor-index={i} cx={hin.x} cy={hin.y} r={3} /> : null}
              {hout ? <circle className="lh-pen-handle" data-handle="hout" data-anchor-index={i} cx={hout.x} cy={hout.y} r={3} /> : null}
              <rect
                className={isChosen ? "lh-pen-anchor lh-pen-anchor--selected" : "lh-pen-anchor"}
                data-anchor-index={i}
                data-selected={isChosen ? "true" : "false"}
                x={p.x - 3.5}
                y={p.y - 3.5}
                width={7}
                height={7}
              />
            </g>
          );
        })}
        {choice ? <path className="lh-pen-choice" data-testid="path-edit-choice" d={choice} /> : null}
        {renderGuideLines(guides, camera)}
      </svg>
    );

    const sorted = [...chosen].filter((index) => index < all.length).sort((a, b) => a - b);
    const target = targetRun(current.runs, new Set(sorted));
    const run = target === null ? null : current.runs[target]!;
    const drawnClosed = Boolean(run?.closed) && current.node.surface?.path_open !== true;
    const kinds = new Set(sorted.map((index) => typeOf(index, all[index]!)));
    const [a, b] = sorted;
    const state: PointBarState = {
      type: kinds.size === 1 ? [...kinds][0]! : null,
      chosen: sorted.length,
      lasso,
      adding,
      can: {
        break: sorted.length === 1 && !isEndPoint(current.runs, a!),
        join: sorted.length === 2 && isEndPoint(current.runs, a!) && isEndPoint(current.runs, b!),
        close: run !== null && !drawnClosed && (run.closed || run.points.length >= 2),
        open: drawnClosed,
        deleteSegment: chosenSegment(current.runs, new Set(sorted)) >= 0,
        delete: sorted.length > 0,
      },
    };
    const reach = writeRuns(runs).flatMap((curve) => [curve.p0, curve.c1, curve.c2, curve.p1]).map(screen);
    const xs = reach.map((p) => p.x);
    const ys = reach.map((p) => p.y);
    const shape = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    bar = <PointBar state={state} {...(draft ? {} : { shape })} onType={applyType} onAction={act} onLasso={setLasso} onAdding={setAdding} onKey={onKeyDown} />;
  }

  return { editingId, canEdit, enter, exit, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onKeyDown, overlay, bar };
}
