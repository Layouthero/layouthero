// V5-F14: the slice tool. A drag on the canvas makes an export area; the areas of the page are drawn while the tool is
// in the hand, one of them is chosen, moved and resized by the pointer or the arrow keys. They are drawn over the
// canvas only and are never part of a picture.
import * as React from "react";
import {
  createExportAreaCommand,
  deleteExportAreaCommand,
  nextExportAreaName,
  updateExportAreaCommand,
  type ApplyResult,
  type CommandResult,
  type Document,
  type ExportArea,
  type ExportAreaRect,
  type Page,
} from "@layouthero/core";
import { coreMessageText } from "../../i18n/coreMessages.ts";
import { useI18n } from "../../i18n/index.ts";
import { worldToScreen } from "../camera.ts";
import type { Camera, CanvasBatch } from "../types.ts";
import { handleAt, HANDLES, inside, rectBetween, resized, type Handle, type Point } from "./areaRect.ts";
import "./slice.css";

export interface SliceToolOptions {
  enabled: boolean;
  document: Document;
  pageId: string;
  page: Page | null | undefined;
  camera: Camera;
  /** The chosen area. */
  areaId: string | null;
  onAreaChange: (id: string | null) => void;
  onCommand: (batch: CanvasBatch) => CommandResult<ApplyResult>;
  report: (message: string) => void;
  /** A finger takes a handle from farther away than a mouse. */
  touch: boolean;
}

type KeyEvent = { key: string; shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean; preventDefault: () => void; stopPropagation: () => void };
type PointerAt = { pointerId: number; clientX: number; clientY: number };

export interface SliceTool {
  /** `world` is the point under the pointer, `snapped` the one a side of an area takes. */
  onPointerDown: (event: PointerAt, world: Point, snapped: Point) => void;
  /** `placed` gives a moved area the place that a moved layer would take. */
  onPointerMove: (event: PointerAt, world: Point, snapped: Point, placed: (rect: ExportAreaRect) => ExportAreaRect) => void;
  onPointerUp: (event: PointerAt) => void;
  /** True when the key was the tool's. */
  onKeyDown: (event: KeyEvent) => boolean;
  onKeyUp: (event: { key: string }) => void;
  /** Drops a drag or keys still held. */
  cancel: () => void;
  /**
   * Arrows and Delete as commands of the editor. True while the tool is in the hand: the selected layers are not
   * marked then, and a key must not move or delete what nobody sees as chosen.
   */
  nudge: (dx: number, dy: number) => boolean;
  remove: () => boolean;
  overlay: React.ReactNode;
}

type Drag = {
  pointerId: number;
  start: Point;
  client: Point;
  moved: boolean;
} & ({ kind: "new"; from: Point } | { kind: "move"; area: ExportArea } | { kind: "resize"; area: ExportArea; handle: Handle });

/** Screen pixels a press may wander and still be a click. */
const CLICK_SLOP = 3;
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

export function useSliceTool(options: SliceToolOptions): SliceTool {
  const { t } = useI18n();
  const { enabled, document, pageId, page, camera, areaId } = options;
  const areas = page?.export_areas ?? [];
  const chosen = areas.find((area) => area.id.value === areaId) ?? null;
  /** What a drag or held keys would make of an area; "" for one that is being drawn. */
  const [draft, setDraft] = React.useState<{ id: string; rect: ExportAreaRect } | null>(null);
  const draftRef = React.useRef(draft);
  const dragRef = React.useRef<Drag | null>(null);
  const keysRef = React.useRef(false);
  const show = (next: { id: string; rect: ExportAreaRect } | null): void => {
    draftRef.current = next;
    setDraft(next);
  };
  const cancel = (): void => {
    dragRef.current = null;
    keysRef.current = false;
    show(null);
  };
  // Another tool or page: nothing of this drag is left.
  React.useEffect(() => cancel, [enabled, pageId]);

  const apply = (built: ReturnType<typeof createExportAreaCommand>): boolean => {
    if (!built.ok) {
      options.report(coreMessageText(built.message));
      return false;
    }
    const applied = options.onCommand(built.batch as CanvasBatch);
    if (!applied.ok) options.report(applied.error.message);
    return applied.ok;
  };
  const sizeText = (rect: ExportAreaRect) => ({ x: rect.x, y: rect.y, width: rect.width, height: rect.height });
  const change = (area: ExportArea, rect: ExportAreaRect): void => {
    const { x, y, width, height } = area.rect;
    if (rect.x === x && rect.y === y && rect.width === width && rect.height === height) return;
    if (apply(updateExportAreaCommand({ document, pageId, areaId: area.id.value, rect }))) {
      options.report(t("slice.report.changed", { name: area.name, ...sizeText(rect) }));
    }
  };

  const remove = (): boolean => {
    if (!enabled) return false;
    if (!chosen) return true;
    cancel();
    if (apply(deleteExportAreaCommand({ document, pageId, areaId: chosen.id.value }))) {
      options.onAreaChange(null);
      options.report(t("slice.report.removed", { name: chosen.name }));
    }
    return true;
  };
  const nudge = (dx: number, dy: number): boolean => {
    if (!enabled) return false;
    if (chosen) change(chosen, { ...chosen.rect, x: chosen.rect.x + dx, y: chosen.rect.y + dy });
    return true;
  };
  /** Held arrows move the picture of the area; one command is stored when they are let go. */
  const commitKeys = (): void => {
    if (!keysRef.current) return;
    keysRef.current = false;
    const next = draftRef.current;
    show(null);
    const area = areas.find((item) => item.id.value === next?.id);
    if (next && area) change(area, next.rect);
  };

  const onPointerDown: SliceTool["onPointerDown"] = (event, world, snapped) => {
    commitKeys();
    const at = { pointerId: event.pointerId, start: world, client: { x: event.clientX, y: event.clientY }, moved: false };
    const reach = (options.touch ? 22 : 8) / camera.zoom;
    const handle = chosen ? handleAt(chosen.rect, world, reach) : undefined;
    if (chosen && handle) {
      dragRef.current = { ...at, kind: "resize", area: chosen, handle };
      return;
    }
    // The chosen one first, then the smallest: an area inside another stays within reach.
    const under =
      chosen && inside(chosen.rect, world)
        ? chosen
        : [...areas].filter((area) => inside(area.rect, world)).sort((a, b) => a.rect.width * a.rect.height - b.rect.width * b.rect.height)[0];
    if (under) {
      options.onAreaChange(under.id.value);
      dragRef.current = { ...at, kind: "move", area: under };
      return;
    }
    dragRef.current = { ...at, kind: "new", from: snapped };
  };

  const onPointerMove: SliceTool["onPointerMove"] = (event, world, snapped, placed) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved && Math.hypot(event.clientX - drag.client.x, event.clientY - drag.client.y) < CLICK_SLOP) return;
    drag.moved = true;
    if (drag.kind === "new") show({ id: "", rect: rectBetween(drag.from, snapped) });
    else if (drag.kind === "resize") show({ id: drag.area.id.value, rect: resized(drag.area.rect, drag.handle, snapped) });
    else {
      const rect = drag.area.rect;
      const at = placed({ ...rect, x: Math.round(rect.x + world.x - drag.start.x), y: Math.round(rect.y + world.y - drag.start.y) });
      // An area lies on whole units, also beside a line that does not.
      show({ id: drag.area.id.value, rect: { ...rect, x: Math.round(at.x), y: Math.round(at.y) } });
    }
  };

  const onPointerUp: SliceTool["onPointerUp"] = (event) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const next = draftRef.current;
    cancel();
    if (!drag.moved || !next) {
      // A click beside every area lets go of the chosen one.
      if (drag.kind === "new") options.onAreaChange(null);
      return;
    }
    if (drag.kind !== "new") {
      change(drag.area, next.rect);
      return;
    }
    const name = nextExportAreaName(document, pageId, t("exportAreas.defaultName"));
    const built = createExportAreaCommand({ document, pageId, name, rect: next.rect });
    if (built.ok && apply(built)) {
      options.onAreaChange(built.areaId);
      options.report(t("slice.report.created", { name, ...sizeText(next.rect) }));
    } else if (!built.ok) options.report(coreMessageText(built.message));
  };

  const onKeyDown: SliceTool["onKeyDown"] = (event) => {
    if (!enabled) return false;
    const take = (): true => {
      event.preventDefault();
      event.stopPropagation();
      return true;
    };
    if (event.key === "Escape") {
      if (dragRef.current || keysRef.current) {
        cancel();
        return take();
      }
      if (!chosen) return false;
      options.onAreaChange(null);
      return take();
    }
    if (event.ctrlKey || event.metaKey) return false;
    if (event.key === "Delete" || event.key === "Backspace") {
      remove();
      return take();
    }
    const arrow = ARROWS[event.key];
    if (!arrow) return false;
    if (!chosen) return take();
    const step = event.shiftKey ? 10 : 1;
    const [dx, dy] = [arrow[0] * step, arrow[1] * step];
    const rect = draftRef.current?.id === chosen.id.value ? draftRef.current.rect : chosen.rect;
    keysRef.current = true;
    // With Alt the right and the lower side move.
    show({
      id: chosen.id.value,
      rect: event.altKey ? { ...rect, width: Math.max(1, rect.width + dx), height: Math.max(1, rect.height + dy) } : { ...rect, x: rect.x + dx, y: rect.y + dy },
    });
    return take();
  };
  const onKeyUp: SliceTool["onKeyUp"] = (event) => {
    if (ARROWS[event.key]) commitKeys();
  };

  // On a small area only the corners are drawn: eight handles would cover it. Its sides still take a press.
  const roomy = (options.touch ? 14 : 8) * 4;
  const drawn = (handle: Handle, rect: ExportAreaRect): boolean =>
    handle.length === 2 || (handle === "n" || handle === "s" ? rect.width : rect.height) * camera.zoom >= roomy;

  const box = (id: string, rect: ExportAreaRect, name: string | null, selected: boolean): React.ReactNode => {
    const from = worldToScreen(camera, rect.x, rect.y);
    return (
      <div
        key={id}
        className={selected ? "lh-slice-area lh-slice-area--chosen" : "lh-slice-area"}
        data-testid="slice-area"
        data-area-id={id}
        data-chosen={selected ? "" : undefined}
        style={{ left: from.x, top: from.y, width: rect.width * camera.zoom, height: rect.height * camera.zoom }}
      >
        <span className="lh-slice-name">{name ?? `${rect.width} × ${rect.height}`}</span>
        {selected ? HANDLES.filter((handle) => drawn(handle, rect)).map((handle) => <span key={handle} className={`lh-slice-handle lh-slice-handle--${handle}`} />) : null}
      </div>
    );
  };
  const overlay = enabled ? (
    <>
      {areas.map((area) => {
        const id = area.id.value;
        return box(id, draft?.id === id ? draft.rect : area.rect, area.name, id === areaId);
      })}
      {draft?.id === "" ? box("", draft.rect, null, false) : null}
    </>
  ) : null;

  return { onPointerDown, onPointerMove, onPointerUp, onKeyDown, onKeyUp, cancel, nudge, remove, overlay };
}
