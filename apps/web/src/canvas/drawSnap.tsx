// D64b: snapping for drawing and editing a path. Reuses the canvas snap system (snap.ts: targets,
// threshold, guides, pixel snap and the Mod override); only the 45° constraint is new.

import * as React from "react";
import type { Page, Vec2 } from "@layouthero/core";
import { worldToScreen } from "./camera.ts";
import { snapAngle45 } from "./pathEdit.ts";
import { collectSnapTargets, isSnapOverride, snapPoint, type SnapBox, type SnapGuide } from "./snap.ts";
import type { Camera, SceneBox } from "./types.ts";

export interface DrawSnapInput {
  targets: readonly SnapBox[];
  zoom: number;
  pixelSnap: boolean;
  /** Shift: constrain to 45° rays from `origin` (when there is one). */
  shift: boolean;
  /** Mod held: the existing snap override. Guides and pixel snap are off; the 45° constraint stays. */
  override: boolean;
  origin: Vec2 | null;
}

export interface DrawSnapResult {
  point: Vec2;
  guides: SnapGuide[];
}

export function snapDrawPoint(raw: Vec2, input: DrawSnapInput): DrawSnapResult {
  if (input.shift && input.origin) return { point: snapAngle45(input.origin, raw), guides: [] };
  const snapped = snapPoint(raw, input.targets, input.zoom, { disabled: input.override, pixelSnap: input.pixelSnap });
  return { point: { x: snapped.x, y: snapped.y }, guides: snapped.guides };
}

/** Snap targets: every visible node box except `exclude` (the path being edited), or none when snapping is off. */
export function drawSnapTargets(
  page: Page | null,
  sceneNodes: readonly SceneBox[] | null,
  enabled: boolean,
  exclude: readonly string[] = [],
): SnapBox[] {
  return enabled && page ? collectSnapTargets(page, sceneNodes, exclude) : [];
}

export function eventSnapState(event: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) {
  return { shift: Boolean(event.shiftKey), override: isSnapOverride({ ctrlKey: Boolean(event.ctrlKey), metaKey: Boolean(event.metaKey) }) };
}

/** Guide lines for an SVG overlay, drawn in screen space. */
export function renderGuideLines(guides: readonly SnapGuide[], camera: Camera): React.ReactNode {
  return guides.map((guide, index) => {
    const a = guide.axis === "x" ? worldToScreen(camera, guide.value, guide.from) : worldToScreen(camera, guide.from, guide.value);
    const b = guide.axis === "x" ? worldToScreen(camera, guide.value, guide.to) : worldToScreen(camera, guide.to, guide.value);
    return (
      <line
        key={`${guide.axis}-${guide.value}-${index}`}
        className="lh-pen-guide"
        data-snap-axis={guide.axis}
        data-snap-value={String(guide.value)}
        x1={a.x}
        y1={a.y}
        x2={b.x}
        y2={b.y}
      />
    );
  });
}
