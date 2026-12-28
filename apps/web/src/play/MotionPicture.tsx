import * as React from "react";
import type { MotionRect } from "@layouthero/renderer";
import { frameAt } from "./motionClock.ts";
import { meet, parts, patches, type Edges } from "./motionPatches.ts";
import type { PrepareMotion } from "./useFrameRenderer.ts";
import type { PlayMotion } from "./usePlayMotion.ts";
import type { PlayVariants } from "./playNavigation.ts";

export interface MotionOptions {
  prepare: PrepareMotion;
  register: PlayMotion;
}

type Ready = NonNullable<Awaited<ReturnType<PrepareMotion>>>;
function pixels(box: MotionRect, scale: number): Edges {
  return {
    left: Math.floor(box.x * scale), top: Math.floor(box.y * scale),
    right: Math.ceil((box.x + box.width) * scale), bottom: Math.ceil((box.y + box.height) * scale),
  };
}

/** One canvas for each patch that moves; the still picture shows everywhere else. */
function paintMotion(ready: Ready, scale: number, surface: HTMLElement): { paint: (elapsed: number) => void; stop: () => void } {
  const frame = surface.parentElement;
  const viewport = frame?.closest(".lh-play-viewport");
  if (!frame || !viewport) return { paint: () => {}, stop: () => {} };
  const width = Math.max(1, Math.round(ready.width * scale));
  const height = Math.max(1, Math.round(ready.height * scale));
  const whole = { left: 0, top: 0, right: width, bottom: height };
  const assets = [...ready.timing].map(([id, timing]) => ({ id, timing, boxes: ready.scene.bounds[id]!.map((box) => pixels(box, scale)) }));
  const halo = Math.min(1024, Math.ceil(ready.scene.halo * scale) + 1);
  const stamps: string[] = [];
  const canvasAt = (index: number) => {
    const found = surface.children[index];
    if (found) return found as HTMLCanvasElement;
    const canvas = document.createElement("canvas");
    canvas.className = "lh-play-motion";
    canvas.dataset.testid = "play-motion-canvas";
    surface.append(canvas);
    return canvas;
  };
  const framesIn = (area: Edges, elapsed: number) => {
    const frames: Record<string, number> = {};
    for (const asset of assets) if (asset.boxes.some((box) => meet(box, area))) frames[asset.id] = frameAt(asset.timing, elapsed);
    return frames;
  };
  const drawPart = (read: Edges, frames: Record<string, number>) => {
    const drawn = ready.scene.draw({ x: read.left / scale, y: read.top / scale, width: read.right - read.left, height: read.bottom - read.top, scale }, frames);
    for (const asset of assets) {
      const last = drawn.ended[asset.id];
      if (last !== undefined) {
        asset.timing.ends.length = last + 1;
        asset.timing.loopCount = null;
      }
    }
    return drawn.rgba;
  };
  // Reading a frame out of the file costs many times what drawing it does, so the next one is read in the time
  // between two drawings: a drawing then finds its pictures ready. The engine keeps what it has read.
  const ahead = new Map<string, number>();
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const readAhead = (visible: Edges, elapsed: number) => {
    const next: Record<string, number> = {};
    for (const { id, timing, boxes } of assets) {
      const index = (frameAt(timing, elapsed) + 1) % timing.ends.length;
      if (index !== 0 && ahead.get(id) !== index && boxes.some((box) => meet(box, visible))) next[id] = index;
    }
    if (Object.keys(next).length === 0) return;
    clearTimeout(waiting);
    waiting = setTimeout(() => {
      for (const [id, index] of Object.entries(next)) {
        ahead.set(id, index);
        try {
          drawPart({ left: 0, top: 0, right: 1, bottom: 1 }, { [id]: index });
        } catch {
          // The drawing that needs this frame meets the same fault, and shows the still picture.
        }
      }
    });
  };
  const paint = (elapsed: number) => {
    const display = frame.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    if (display.width <= 0 || display.height <= 0) return;
    const visible = meet(whole, {
      left: Math.floor((Math.max(0, view.left) - display.left) * width / display.width),
      top: Math.floor((Math.max(0, view.top) - display.top) * height / display.height),
      right: Math.ceil((Math.min(window.innerWidth, view.right) - display.left) * width / display.width),
      bottom: Math.ceil((Math.min(window.innerHeight, view.bottom) - display.top) * height / display.height),
    });
    const moved = visible ? assets.flatMap((asset) => (
      frameAt(asset.timing, elapsed) === 0 ? [] : asset.boxes.flatMap((box) => meet(box, visible) ?? [])
    )) : [];
    const areas = patches(moved);
    for (let index = areas.length; index < surface.children.length; index++) {
      canvasAt(index).hidden = true;
      stamps[index] = "";
    }
    areas.forEach((area, index) => {
      const canvas = canvasAt(index);
      const stamp = JSON.stringify([area, framesIn(area, elapsed)]);
      if (stamp === stamps[index]) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const patchWidth = area.right - area.left;
      const patchHeight = area.bottom - area.top;
      if (canvas.width !== patchWidth) canvas.width = patchWidth;
      if (canvas.height !== patchHeight) canvas.height = patchHeight;
      for (const { part, read } of parts(area, whole, halo)) {
        // The pixels around a part are there for the renderer's blur kernels. All assets within
        // them use the same moment in time, including those just beyond the visible edge.
        const columns = read.right - read.left;
        const rows = read.bottom - read.top;
        const pixels = drawPart(read, framesIn(read, elapsed));
        const rgba = pixels.buffer instanceof ArrayBuffer
          ? new Uint8ClampedArray(pixels.buffer, pixels.byteOffset, pixels.byteLength)
          : new Uint8ClampedArray(pixels);
        const x = part.left - read.left;
        const y = part.top - read.top;
        ctx.putImageData(
          new ImageData(rgba, columns, rows), part.left - area.left - x, part.top - area.top - y,
          x, y, part.right - part.left, part.bottom - part.top,
        );
      }
      canvas.style.left = `${100 * area.left / width}%`;
      canvas.style.top = `${100 * area.top / height}%`;
      canvas.style.width = `${100 * patchWidth / width}%`;
      canvas.style.height = `${100 * patchHeight / height}%`;
      canvas.hidden = false;
      stamps[index] = stamp;
    });
    if (visible) readAhead(visible, elapsed);
  };
  return { paint, stop: () => clearTimeout(waiting) };
}

export function MotionPicture({ motion, frameId, scale, variants, looks, version, pending = false, children }: {
  motion?: MotionOptions | null;
  frameId: string;
  scale: number;
  variants: PlayVariants;
  looks?: Readonly<Record<string, string>>;
  version: string | number;
  /** The picture below still shows the state before these variants: nothing moves over it until the new one stands. */
  pending?: boolean;
  children: React.ReactNode;
}) {
  const patchesRef = React.useRef<HTMLDivElement>(null);
  const [ready, setReady] = React.useState<{ ticket: string; projected: Ready } | null>(null);
  const prepare = motion?.prepare;
  const register = motion?.register;
  const ticket = JSON.stringify([frameId, version, variants, looks ?? {}]);
  React.useEffect(() => {
    if (!prepare) return;
    const [frame, , values, currentLooks] = JSON.parse(ticket) as [string, unknown, PlayVariants, Record<string, string>];
    let left = false;
    let live: Ready | null = null;
    void prepare(frame, values, currentLooks, () => left).then((projected) => {
      if (!projected) return;
      if (left) projected.scene.dispose();
      else {
        live = projected;
        setReady({ ticket, projected });
      }
    }, () => undefined);
    return () => {
      left = true;
      live?.scene.dispose();
    };
  }, [prepare, ticket]);
  const projected = !pending && ready?.ticket === ticket && prepare ? ready.projected : null;
  React.useLayoutEffect(() => {
    if (!projected || !register || !patchesRef.current) return;
    const surface = patchesRef.current;
    const { paint, stop } = paintMotion(projected, scale, surface);
    const remove = register((elapsed) => {
      try {
        paint(elapsed);
      } catch {
        // If a picture cannot be drawn, its still raster is already present.
        stop();
        surface.replaceChildren();
        remove();
      }
    });
    return () => {
      stop();
      remove();
      surface.replaceChildren();
    };
  }, [projected, register, scale]);
  if (!projected) return children;
  return (
    <>
      {children}
      <div className="lh-play-motions" ref={patchesRef} aria-hidden="true" />
    </>
  );
}
