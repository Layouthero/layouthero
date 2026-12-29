// V5-F08: the zoom tool. A drawn area fills the view, a click steps in and Alt with a click steps out; nothing is
// selected or changed. Holding its key and letting go goes back to the tool before, as Space does for the hand.
import * as React from "react";
import { isTextEntry } from "../editor/inputGuard.ts";
import { eventToCombo, isDialogContext, resolveBinding } from "../editor/keymap.ts";
import { getKeymapSnapshot } from "../preferences.ts";
import { fitBounds, nextZoomStep, screenToWorld, worldToScreen, zoomAtPoint } from "./camera.ts";
import type { Camera, CanvasTool } from "./types.ts";

/** A press that moved less than this is a click. */
const CLICK_PX = 4;
/** A key held longer than this was held for one use, not pressed to choose the tool. */
const HELD_MS = 300;

interface Drag {
  pointerId: number;
  /** Where the press began: in the view, and in the world, so that a wheel turned during the drag moves neither. */
  from: { x: number; y: number };
  world: { x: number; y: number };
  to: { x: number; y: number };
}

export interface ZoomToolOptions {
  tool: CanvasTool;
  onToolChange: (tool: CanvasTool) => void;
  viewRef: React.RefObject<HTMLElement | null>;
  camera: Camera;
  setCamera: (camera: Camera) => void;
  /** What lies over the top and the bottom of the view. */
  covered: () => { top: number; bottom: number };
  viewSize: () => { width: number; height: number };
  /** The view was moved by the person: nothing fits it on its own any more. */
  moved: () => void;
}

export interface ZoomTool {
  /** True when the press or its end belongs to this tool. */
  onPointerDown: (event: React.PointerEvent) => boolean;
  onPointerMove: (event: React.PointerEvent) => boolean;
  onPointerUp: (event: React.PointerEvent) => boolean;
  /** Ends a drag without moving the view; true when there was one. */
  cancel: () => boolean;
  /** The area drawn, in the coordinates of the view. */
  overlay: React.ReactNode;
}

export function useZoomTool(options: ZoomToolOptions): ZoomTool {
  const [drag, setDrag] = React.useState<Drag | null>(null);
  const dragRef = React.useRef<Drag | null>(null);
  const show = (next: Drag | null) => {
    dragRef.current = next;
    setDrag(next);
  };
  const toolRef = React.useRef(options.tool);
  toolRef.current = options.tool;
  const changeRef = React.useRef(options.onToolChange);
  changeRef.current = options.onToolChange;
  /** The key that chose the tool while it is still down. `back` waits for a drag to end. */
  const heldRef = React.useRef<{ code: string; before: CanvasTool; at: number; used: boolean; back: boolean } | null>(null);

  React.useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.repeat || toolRef.current === "zoom" || isTextEntry(event.target) || isDialogContext(event.target)) return;
      const binding = resolveBinding("zoom-tool", "Z", getKeymapSnapshot());
      if (binding === null || eventToCombo(event) !== binding) return;
      heldRef.current = { code: event.code, before: toolRef.current, at: event.timeStamp, used: false, back: false };
    };
    const release = (used: boolean) => {
      const held = heldRef.current;
      if (!held || toolRef.current !== "zoom" || !used) {
        heldRef.current = null;
        return;
      }
      if (dragRef.current) held.back = true;
      else {
        heldRef.current = null;
        changeRef.current(held.before);
      }
    };
    const up = (event: KeyboardEvent) => {
      const held = heldRef.current;
      if (held && event.code === held.code) release(held.used || event.timeStamp - held.at >= HELD_MS);
    };
    // A release that happens in another window never arrives.
    const blur = () => release(true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // Another tool was chosen during a drag.
  React.useEffect(() => {
    if (options.tool !== "zoom") show(null);
  }, [options.tool]);

  const at = (event: React.PointerEvent) => {
    const box = options.viewRef.current?.getBoundingClientRect();
    return { x: event.clientX - (box?.left ?? 0), y: event.clientY - (box?.top ?? 0) };
  };
  const goBack = () => {
    const held = heldRef.current;
    if (!held?.back) return;
    heldRef.current = null;
    changeRef.current(held.before);
  };

  return {
    onPointerDown: (event) => {
      if (options.tool !== "zoom") return false;
      const from = at(event);
      if (heldRef.current) heldRef.current.used = true;
      show({ pointerId: event.pointerId, from, world: screenToWorld(options.camera, from.x, from.y), to: from });
      return true;
    },
    onPointerMove: (event) => {
      if (options.tool !== "zoom") return false;
      const current = dragRef.current;
      if (current?.pointerId === event.pointerId) show({ ...current, to: at(event) });
      return true;
    },
    onPointerUp: (event) => {
      const current = dragRef.current;
      if (options.tool !== "zoom" || !current || current.pointerId !== event.pointerId) return options.tool === "zoom";
      show(null);
      const to = at(event);
      options.moved();
      const { camera } = options;
      if (Math.hypot(to.x - current.from.x, to.y - current.from.y) < CLICK_PX) {
        options.setCamera(zoomAtPoint(camera, to.x, to.y, nextZoomStep(camera.zoom, event.altKey ? "out" : "in")));
      } else {
        const end = screenToWorld(camera, to.x, to.y);
        const area = {
          x: Math.min(current.world.x, end.x),
          y: Math.min(current.world.y, end.y),
          // A drag straight across or down has one side: the other then sets no limit.
          width: Math.max(1 / camera.zoom, Math.abs(end.x - current.world.x)),
          height: Math.max(1 / camera.zoom, Math.abs(end.y - current.world.y)),
        };
        options.setCamera(fitBounds(options.viewSize(), area, 0, Infinity, options.covered()));
      }
      goBack();
      return true;
    },
    cancel: () => {
      if (!dragRef.current) return false;
      show(null);
      goBack();
      return true;
    },
    overlay: drag ? (
      <div
        className="lh-canvas-zoom-area"
        data-testid="canvas-zoom-area"
        aria-hidden="true"
        style={(() => {
          const from = worldToScreen(options.camera, drag.world.x, drag.world.y);
          return { left: Math.min(from.x, drag.to.x), top: Math.min(from.y, drag.to.y), width: Math.abs(drag.to.x - from.x), height: Math.abs(drag.to.y - from.y) };
        })()}
      />
    ) : null,
  };
}
