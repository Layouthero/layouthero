import * as React from "react";
import type { Page } from "@layouthero/core";
import { centerCameraOn, fitBounds, panCameraByWorld } from "./camera.ts";
import { contentOutsideView, markerRect, minimapClickTarget, minimapModel, shownViewport } from "./minimap.ts";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import type { Camera, SceneBox } from "./types.ts";

const MINIMAP_WIDTH = 168;
const MINIMAP_HEIGHT = 112;
/** How long the map stays after the view stopped. */
const REST_MS = 900;
const always = () => true;

export interface MinimapProps {
  page: Page;
  sceneNodes: readonly SceneBox[] | null;
  camera: Camera;
  viewSize: { width: number; height: number };
  onCameraChange: (camera: Camera) => void;
  /** Whether the user moved the view, not an automatic fit. */
  byUser?: () => boolean;
}

/** Narrower canvases have no room for the overview beside the floating tools, so it stands above them. */
const BESIDE_TOOLS = 720;

/**
 * Simplified minimap of page roots with the current viewport rectangle.
 * Click centres the view at that world point; arrow keys pan in world units.
 * Renders nothing for an empty page, or when the whole page is already in view (it would only cover
 * the canvas); it stays while it has keyboard focus.
 */
export const Minimap: React.FC<MinimapProps> = ({
  page,
  sceneNodes,
  camera,
  viewSize,
  onCameraChange,
  byUser = always,
}) => {
  const { t } = useI18n();
  const [announced, setAnnounced] = React.useState("");
  const frameIndexRef = React.useRef(-1);
  const [focused, setFocused] = React.useState(false);
  const model = React.useMemo(
    () =>
      minimapModel({
        page,
        sceneNodes,
        camera,
        viewSize,
        width: MINIMAP_WIDTH,
        height: MINIMAP_HEIGHT,
      }),
    [page, sceneNodes, camera, viewSize],
  );

  // On a smaller window the map would cover the drawing, so there it shows only while the view moves (canvas.css).
  const [moving, setMoving] = React.useState(false);
  const shownCamera = React.useRef(camera);
  React.useEffect(() => {
    const from = shownCamera.current;
    if (from.x === camera.x && from.y === camera.y && from.zoom === camera.zoom) return;
    shownCamera.current = camera;
    if (!byUser()) return;
    setMoving(true);
  }, [camera, byUser]);
  React.useEffect(() => {
    if (!moving) return;
    const rest = setTimeout(() => setMoving(false), REST_MS);
    return () => clearTimeout(rest);
  }, [moving, camera]);

  if (!model || (!focused && !contentOutsideView(model))) return null;

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const mapX = ((event.clientX - rect.left) / rect.width) * model.width;
    const mapY = ((event.clientY - rect.top) / rect.height) * model.height;
    const world = minimapClickTarget(model, mapX, mapY);
    onCameraChange(centerCameraOn(viewSize, world.x, world.y, camera.zoom));
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const stepX = model.worldBounds.width * 0.1;
    const stepY = model.worldBounds.height * 0.1;
    if (event.key === "PageDown" || event.key === "PageUp") {
      event.preventDefault();
      event.stopPropagation();
      const count = model.frameRects.length;
      const step = event.key === "PageDown" ? 1 : -1;
      const from = frameIndexRef.current < 0 && step < 0 ? 0 : frameIndexRef.current;
      const index = (((from + step) % count) + count) % count;
      frameIndexRef.current = index;
      const frame = model.frameRects[index]!;
      const centre = model.mapToWorld(frame.rect.x + frame.rect.width / 2, frame.rect.y + frame.rect.height / 2);
      setAnnounced(t("minimap.frame", { name: frame.name, index: index + 1, count }));
      onCameraChange(centerCameraOn(viewSize, centre.x, centre.y, camera.zoom));
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      event.stopPropagation();
      onCameraChange(panCameraByWorld(camera, -stepX, 0));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      event.stopPropagation();
      onCameraChange(panCameraByWorld(camera, stepX, 0));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      event.stopPropagation();
      onCameraChange(panCameraByWorld(camera, 0, -stepY));
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      event.stopPropagation();
      onCameraChange(panCameraByWorld(camera, 0, stepY));
    } else if (event.key === "Home") {
      event.preventDefault();
      event.stopPropagation();
      onCameraChange(fitBounds(viewSize, model.worldBounds, 24));
    }
  };

  const viewBox = shownViewport(model);

  return (
    <div
      className="lh-minimap"
      role="application"
      aria-label={t("minimap.aria")}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home PageUp PageDown"
      title={t("minimap.title")}
      tabIndex={0}
      // Every child is absolutely placed, so without a size of its own the map collapses to its border.
      style={{ boxSizing: "content-box", width: model.width, height: model.height }}
      data-moving={moving ? "" : undefined}
      data-above-tools={viewSize.width < BESIDE_TOOLS ? "" : undefined}
      data-minimap-zoom={String(camera.zoom)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
    >
      {model.frameRects.map((frame) => {
        const marker = markerRect(frame.rect);
        return (
          <div
            key={frame.id}
            className="lh-minimap-frame"
            data-minimap-frame={frame.id}
            title={layerLabel(frame.name)}
            style={{ left: marker.x, top: marker.y, width: marker.width, height: marker.height }}
          />
        );
      })}
      <div
        className="lh-minimap-viewport"
        data-minimap-viewport={`${model.viewportRect.x},${model.viewportRect.y},${model.viewportRect.width},${model.viewportRect.height}`}
        style={{ left: viewBox.x, top: viewBox.y, width: viewBox.width, height: viewBox.height }}
      />
      <span className="lh-sr-only" aria-live="polite">
        {announced}
      </span>
    </div>
  );
};
