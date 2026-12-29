// V5-F08: guides on the canvas. A drag from a ruler makes one, a drag of a guide moves or removes it, and a chosen
// guide takes the arrows and Delete. CanvasViewport forwards pointer and key events here; each gesture is one command.
import * as React from "react";
import type { ApplyResult, CommandResult, Guide, Operation, Page } from "@layouthero/core";
import { createId, MAX_GUIDES, parseId } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { screenToWorld } from "./camera.ts";
import { findGuide, guidesOf, guidePositionAt, hitGuide, sameGuide, type GuideRef } from "./guideEdit.ts";
import { guideLine, type GuideLine } from "./guideLines.ts";
import { RULER_SIZE } from "./Rulers.tsx";
import type { TurnedBox } from "./turnedBox.ts";
import type { Camera, CanvasBatch } from "./types.ts";
import { getNudgeSnapshot } from "../preferences.ts";

export interface GuideToolOptions {
  page: Page | null;
  pageId: string;
  revision: number;
  camera: Camera;
  viewRef: React.RefObject<HTMLElement | null>;
  rulers: boolean;
  /** False: nothing can be drawn here, so no guide can be dragged or changed. */
  editable: boolean;
  /** The guide lines as drawn now. */
  lines: () => GuideLine[];
  frameBox: (frameId: string) => TurnedBox | null;
  /** The frame that a guide let go at this canvas point belongs to; null for the page. */
  frameAt: (x: number, y: number) => string | null;
  /** What a click would choose if there were no guide: a layer, not only a top frame as the ground; else null. */
  layerClick: (event: PointerLike) => (() => void) | null;
  /** The person has given this key to a command of their own, which then has it and not the chosen guide. */
  ownKey: (event: KeyLike) => boolean;
  selected: GuideRef | null;
  onSelect: (guide: GuideRef | null) => void;
  /** Marks the frame that would get the new guide. */
  onMarkFrame: (frameId: string | null) => void;
  /** A guide is being made: hidden guides are shown again. */
  onShowGuides: () => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  report: (message: string) => void;
}

type PointerLike = { clientX: number; clientY: number; pointerId: number; pointerType?: string; shiftKey?: boolean };
type KeyLike = { key: string; code?: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventDefault: () => void; stopPropagation: () => void };

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  /** A new guide from a ruler, or one that is there. */
  fresh: boolean;
  owner: string | null;
  guide: Guide;
  moved: boolean;
  /** A layer lies under the guide: a press that goes nowhere chooses it, and only a drag takes the guide. */
  choose?: (() => void) | undefined;
}

interface Draft {
  /** The guide this stands for; null for a new one. */
  of: GuideRef | null;
  /** Null: let go here, the guide is gone. */
  line: GuideLine | null;
  chip: { x: number; y: number; text: string } | null;
}

const NEW_ID = "guide-in-hand";
/** How far a press travels before it is a drag; the same as for layers. */
const DRAG_THRESHOLD_PX = 3;

export function useGuideTool(options: GuideToolOptions) {
  const { t } = useI18n();
  const dragRef = React.useRef<Drag | null>(null);
  const nudgeRef = React.useRef<{ ref: GuideRef; from: number; position: number; key: string } | null>(null);
  const [draft, setDraft] = React.useState<Draft | null>(null);
  const [hover, setHover] = React.useState<"x" | "y" | null>(null);

  const local = (event: PointerLike) => {
    const rect = options.viewRef.current?.getBoundingClientRect();
    const x = event.clientX - (rect?.left ?? 0);
    const y = event.clientY - (rect?.top ?? 0);
    return { x, y, inside: x >= 0 && y >= 0 && (!rect || (x <= rect.width && y <= rect.height)) };
  };

  const send = (operation: Operation, said: string): boolean => {
    const applied = options.onCommand({ expected_revision: options.revision, operations: [operation] });
    options.report(applied.ok ? said : commandErrorText(applied.error));
    return applied.ok;
  };
  const target = (owner: string | null) => ({ page_id: parseId(options.pageId), ...(owner === null ? {} : { node_id: parseId(owner) }) });
  const frameName = (owner: string) => options.page?.nodes.find((node) => node.id.value === owner)?.name ?? owner;

  /** Where the guide in the hand would land; null on its own ruler or outside the canvas. */
  const landing = (drag: Drag, event: PointerLike): { owner: string | null; position: number } | null => {
    const { x, y, inside } = local(event);
    const onRuler = options.rulers && (drag.guide.axis === "x" ? x < RULER_SIZE : y < RULER_SIZE);
    if (!inside || onRuler) return null;
    const world = screenToWorld(options.camera, x, y);
    const owner = drag.fresh ? options.frameAt(world.x, world.y) : drag.owner;
    const frame = owner === null ? null : options.frameBox(owner);
    return { owner, position: guidePositionAt(drag.guide.axis, frame, world.x, world.y) };
  };

  const lineAt = (guide: Guide, owner: string | null, position: number) =>
    guideLine(owner, { ...guide, position }, owner === null ? null : options.frameBox(owner));

  const stop = () => {
    dragRef.current = null;
    setDraft(null);
    options.onMarkFrame(null);
  };

  /** Commits a move made with held arrows. */
  const flush = () => {
    const nudge = nudgeRef.current;
    if (!nudge) return;
    nudgeRef.current = null;
    setDraft(null);
    if (nudge.position === nudge.from) return;
    send(
      { kind: "UpdateGuide", ...target(nudge.ref.owner), id: parseId(nudge.ref.id), position: nudge.position },
      t("viewport.report.guideMoved", { position: nudge.position }),
    );
  };

  /** A press on a ruler. Returns true when it was taken. */
  const onRulerDown = (event: PointerLike): boolean => {
    flush();
    const page = options.page;
    if (!page || !options.rulers || !options.editable || event.pointerType === "touch") return false;
    const { x, y } = local(event);
    // The corner where the rulers meet belongs to neither.
    if ((x < RULER_SIZE) === (y < RULER_SIZE)) return false;
    const guide: Guide = { id: parseId(NEW_ID), axis: x < RULER_SIZE ? "x" : "y", position: 0 };
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, fresh: true, owner: null, guide, moved: false };
    return true;
  };

  /** The guide under the pointer, or null. */
  const under = (event: PointerLike): GuideLine | null => {
    if (event.pointerType === "touch") return null;
    const { x, y } = local(event);
    const world = screenToWorld(options.camera, x, y);
    return hitGuide(options.lines(), world.x, world.y, options.camera.zoom);
  };

  /**
   * A press on a guide. Returns true when it was taken. A click where a layer lies under the guide chooses the
   * layer; a drag from there moves the guide.
   */
  const onGuideDown = (event: PointerLike): boolean => {
    flush();
    const page = options.page;
    const line = page && options.editable ? under(event) : null;
    const found = page && line ? findGuide(page, line) : null;
    if (!line || !found) {
      if (options.selected) options.onSelect(null);
      return false;
    }
    const ref = { owner: line.owner, id: line.id };
    const choose = options.layerClick(event) ?? undefined;
    // A locked guide is not dragged, so a layer under it has the whole press.
    if (choose && found.guide.locked) {
      if (options.selected) options.onSelect(null);
      return false;
    }
    if (!choose) {
      options.onSelect(ref);
      options.report(
        found.guide.locked
          ? t("viewport.report.guideLocked")
          : t("viewport.report.guideSelected", { position: found.guide.position }),
      );
    }
    if (!found.guide.locked) {
      dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, fresh: false, owner: line.owner, guide: found.guide, moved: false, choose };
    }
    return true;
  };

  const onPointerMove = (event: PointerLike): boolean => {
    const drag = dragRef.current;
    if (!drag) return false;
    if (drag.pointerId !== event.pointerId) return true;
    if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD_PX) return true;
    if (!drag.moved && drag.fresh) options.onShowGuides();
    if (!drag.moved && drag.choose) options.onSelect({ owner: drag.owner, id: drag.guide.id.value });
    drag.moved = true;
    const at = landing(drag, event);
    const { x, y } = local(event);
    setDraft({
      of: drag.fresh ? null : { owner: drag.owner, id: drag.guide.id.value },
      line: at ? lineAt(drag.guide, at.owner, at.position) : null,
      chip: at ? { x, y, text: `${drag.guide.axis === "x" ? "X" : "Y"} ${at.position}` } : null,
    });
    options.onMarkFrame(drag.fresh ? (at?.owner ?? null) : null);
    return true;
  };

  const onPointerUp = (event: PointerLike): boolean => {
    const drag = dragRef.current;
    if (!drag) return false;
    stop();
    // A press that went nowhere chose the guide, or the layer under it, and nothing more.
    if (!drag.moved) drag.choose?.();
    if (!drag.moved || !options.page) return true;
    const at = landing(drag, event);
    if (drag.fresh) {
      if (!at) return true;
      // Said here, so that the person reads why and not only that the change cannot be made.
      if (guidesOf(options.page, at.owner).length >= MAX_GUIDES) {
        options.report(t("inspector.guides.full", { count: MAX_GUIDES }));
        return true;
      }
      // A random id: two people who each add a guide must not make the same one (the cloud merge matches by id).
      const id = createId();
      const said =
        at.owner === null
          ? t("viewport.report.guideAdded", { position: at.position })
          : t("viewport.report.guideAddedToFrame", { position: at.position, name: frameName(at.owner) });
      if (send({ kind: "AddGuide", ...target(at.owner), guide: { id, axis: drag.guide.axis, position: at.position } }, said)) {
        options.onSelect({ owner: at.owner, id: id.value });
      }
      return true;
    }
    if (!at) {
      if (send({ kind: "RemoveGuide", ...target(drag.owner), id: drag.guide.id }, t("viewport.report.guideRemoved"))) options.onSelect(null);
      return true;
    }
    if (at.position !== drag.guide.position) {
      send({ kind: "UpdateGuide", ...target(drag.owner), id: drag.guide.id, position: at.position }, t("viewport.report.guideMoved", { position: at.position }));
    }
    return true;
  };

  /** Gives up a drag. Returns true when there was one. */
  const cancel = (): boolean => {
    nudgeRef.current = null;
    const held = dragRef.current !== null;
    if (held) stop();
    else setDraft(null);
    return held;
  };

  const onKeyDown = (event: KeyLike): boolean => {
    const taken = () => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (dragRef.current) {
      if (event.key !== "Escape") return false;
      cancel();
      options.report(t("viewport.report.guideCancelled"));
      return taken();
    }
    const ref = options.selected;
    const found = ref && options.page ? findGuide(options.page, ref) : null;
    if (!ref || !found || !options.editable || event.ctrlKey || event.metaKey || event.altKey) return false;
    if (event.key === "Escape") {
      flush();
      options.onSelect(null);
      return taken();
    }
    const arrow = ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key);
    const remove = event.key === "Delete" || event.key === "Backspace";
    if (!arrow && !remove) return false;
    if (options.ownKey(event)) return false;
    if (found.guide.locked) {
      options.report(t("viewport.report.guideLocked"));
      return taken();
    }
    if (remove) {
      nudgeRef.current = null;
      setDraft(null);
      if (send({ kind: "RemoveGuide", ...target(ref.owner), id: found.guide.id }, t("viewport.report.guideRemoved"))) options.onSelect(null);
      return taken();
    }
    const horizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
    // An arrow along the line would move nothing.
    if (horizontal !== (found.guide.axis === "x")) return taken();
    const step = (event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 1) * getNudgeSnapshot()[event.shiftKey ? "big" : "small"];
    const held = nudgeRef.current && sameGuide(nudgeRef.current.ref, ref) ? nudgeRef.current : null;
    const position = Math.round(((held?.position ?? found.guide.position) + step) * 1000) / 1000;
    nudgeRef.current = { ref, from: found.guide.position, position, key: event.key };
    setDraft({ of: ref, line: lineAt(found.guide, ref.owner, position), chip: null });
    return taken();
  };

  const onKeyUp = (event: { key: string }): void => {
    if (nudgeRef.current?.key === event.key) flush();
  };

  /** The cursor over a guide that can be dragged; not where the press would go to a chosen layer. */
  const onHover = (event: PointerLike, onLayer = false): void => {
    const line = options.editable && !onLayer ? under(event) : null;
    setHover(line && !line.locked ? line.axis : null);
  };

  /** The lines to draw, with the guide in the hand where it would land. */
  const shownLines = (lines: GuideLine[]): GuideLine[] => {
    if (!draft) return lines;
    const rest = draft.of ? lines.filter((line) => !sameGuide(line, draft.of)) : lines;
    return draft.line ? [...rest, draft.line] : rest;
  };

  const chip = draft?.chip ? (
    <span className="lh-canvas-chip lh-canvas-guide-chip" aria-hidden="true" style={{ left: draft.chip.x, top: draft.chip.y }}>
      {draft.chip.text}
    </span>
  ) : null;

  return { onRulerDown, onGuideDown, onPointerMove, onPointerUp, onKeyDown, onKeyUp, onHover, cancel, flush, hover, shownLines, chip };
}
