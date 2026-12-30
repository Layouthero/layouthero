// P2-B-09: the name of every frame above it on the canvas. A name is a button: it selects its frame. With the
// keyboard the names are one stop after the canvas; arrows move between them, Enter selects and goes back.
import * as React from "react";
import type { Node, Page } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { layerLabel } from "../i18n/shownName.ts";
import { useMediaQuery } from "../components/useMediaQuery.ts";
import { byId } from "./byId.ts";
import { worldToScreen } from "./camera.ts";
import { NodeKindIcon } from "./NodeKindIcon.tsx";
import { PLAIN_GRID, type DeviceGrid } from "./renderRegion.ts";
import type { Camera, Rect } from "./types.ts";

export interface FrameNamesProps {
  page: Page | null;
  camera: Camera;
  /** The device pixels under the view; an edge begins on a whole one, next to the picture and never on it. */
  grid?: DeviceGrid;
  boxForNode: (id: string) => Rect | null;
  view: { width: number; height: number };
  selection: readonly string[];
  onSelectionChange: (ids: string[]) => void;
}

/** With less of the frame than this in view a name says nothing. */
const MIN_WIDTH = 28;
/** From this width there is room for the size after the name. */
const SIZE_WIDTH = 170;
const HEIGHT = 22;
const TOUCH_HEIGHT = 44;
/** What a fitted page leaves free for the names, on top of its margin. */
export const frameNamesRoom = (): number => (window.matchMedia?.("(pointer: coarse)").matches ? TOUCH_HEIGHT - HEIGHT : 0) + 14;
/** A name is cut at the width of its frame; about this much of a wide frame holds a usual name and size. */
const NAME_WIDTH = 240;
/** A name may lie on this share of the height of another layer; on more of it the layer could not be seen or taken. */
const MAX_HIDDEN = 0.25;
/** From the edge of the view to a name whose frame begins outside it, and between a name and what stands after it. */
const EDGE = 8;

export interface FrameName {
  node: Node;
  left: number;
  top: number;
  width: number;
  /** The size of the frame on screen, to turn the name with it. */
  height: number;
  size: string;
  /** Where the name begins, from the left edge of the frame: it stays in view when the frame begins outside it. */
  shift: number;
  /** How wide the name may be: past the right edge of a narrow frame while nothing stands there. */
  room: number;
}

/** What lies over the canvas, in points of the view. */
export interface Cover {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Visible layers that lie on the page itself. */
export function visibleRoots(page: Page): Node[] {
  const nodes = byId(page.nodes);
  return page.ordered_root_ids.map((id) => nodes.get(id.value)).filter((node): node is Node => node?.visible === true);
}

/**
 * The names to draw: those of frames whose upper edge is in view. A name that tools would cover is left out: a button
 * nobody can see must not take the focus, and on the frame itself it would lie on the drawing. It is also left out when it
 * would hide a small layer or much of the frame above: far out, the names would lie on the screens themselves.
 */
export function frameNames(
  roots: readonly Node[],
  camera: Camera,
  boxForNode: (id: string) => Rect | null,
  view: { width: number; height: number },
  covers: readonly Cover[] = [],
  tall = HEIGHT,
): FrameName[] {
  const boxes = roots.flatMap((node) => {
    const box = boxForNode(node.id.value);
    if (!box) return [];
    const { x, y } = worldToScreen(camera, box.x, box.y);
    const [width, height] = [box.width * camera.zoom, box.height * camera.zoom];
    return x > view.width || x + width < 0 || y > view.height + tall || y + height < 0 ? [] : [{ node, box, x, y, width, height }];
  });
  return boxes.flatMap(({ node, box, x, y, width, height }) => {
    const seen = Math.min(x + width, view.width) - Math.max(x, 0);
    if (node.kind !== "frame" || seen < Math.max(MIN_WIDTH, tall) || y < 0) return [];
    const turned = node.geometry.rotation !== 0;
    const shift = turned || x >= 0 ? 0 : EDGE - x;
    const [left, wide] = [x + shift, width - shift];
    const right = left + Math.min(wide, NAME_WIDTH);
    if (covers.some((cover) => cover.left < right && cover.right > left && cover.top < y && cover.bottom > y - tall)) return [];
    const others = boxes.filter((other) => other.node !== node);
    if (others.some((other) => other.x < right && other.x + other.width > left && Math.min(y, other.y + other.height) - Math.max(y - tall, other.y) > other.height * MAX_HIDDEN)) return [];
    // What a name longer than its frame may not reach: the edge of the view, the tools, other layers and their names.
    const beside = [...others.map((other) => ({ left: other.x, right: other.x + other.width, top: other.y - (other.node.kind === "frame" ? tall : 0), bottom: other.y + other.height })), ...covers].filter(
      (other) => other.top < y && other.bottom > y - tall && other.right > left + wide,
    );
    const room = turned ? width : Math.max(wide, Math.min(view.width, ...beside.map((other) => other.left)) - EDGE - left);
    return [{ node, left: x, top: y, width, height, shift, size: `${Math.round(box.width)} × ${Math.round(box.height)}`, room }];
  });
}

/** The row of the widths and of the zoom at the top of the canvas, and the least place for a name between them. */
const TOP_ROW = 50;
const PINNED_MIN = 110;
/** A frame of which less than this is in view, in px of the screen, is not where the person works. */
const PINNED_HEIGHT = 140;

/**
 * Close up, the upper edge of the frame is far above the view and its name with it. Then the name stands at the top of the
 * view, between the widths and the zoom: that of the frame in the middle of the view. Nothing where there is no room.
 */
export function pinnedName(
  roots: readonly Node[],
  camera: Camera,
  boxForNode: (id: string) => Rect | null,
  view: { width: number; height: number },
  covers: readonly Cover[],
): { node: Node; left: number; top: number; width: number } | null {
  const node = [...roots].reverse().find((item) => {
    if (item.kind !== "frame") return false;
    const box = boxForNode(item.id.value);
    if (!box) return false;
    const { x, y } = worldToScreen(camera, box.x, box.y);
    const [right, bottom] = [x + box.width * camera.zoom, y + box.height * camera.zoom];
    return y < 0 && bottom > PINNED_HEIGHT && x < view.width / 2 && right > view.width / 2;
  });
  const row = covers.filter((cover) => cover.top < TOP_ROW).sort((a, b) => a.left - b.left);
  if (!node || row.length === 0) return null;
  const gaps = row.map((cover, index) => ({ left: cover.right + EDGE, right: (row[index + 1]?.left ?? view.width) - EDGE }));
  const widest = gaps.reduce((best, gap) => (gap.right - gap.left > best.right - best.left ? gap : best));
  return widest.right - widest.left < PINNED_MIN ? null : { node, left: widest.left, top: row[0]!.top, width: widest.right - widest.left };
}

/** The smallest box on whole device pixels that holds the box, in CSS px: whatever the browser rounds, nothing inside is covered. */
function outward(at: { left: number; top: number; width: number; height: number }, grid: DeviceGrid): typeof at {
  const side = (from: number, size: number, part: number): [number, number] => {
    // A thousandth of a pixel is the noise of the sum, not a part of the next pixel.
    const first = Math.floor(from * grid.dpr + part + 1e-3);
    return [(first - part) / grid.dpr, (Math.ceil((from + size) * grid.dpr + part - 1e-3) - first) / grid.dpr];
  };
  const [left, width] = side(at.left, at.width, grid.left);
  const [top, height] = side(at.top, at.height, grid.top);
  return { left, top, width, height };
}

/**
 * The edges of the frames in view: a white or cream frame would melt into the light canvas. An edge is drawn over the picture,
 * so a frame has none where a later layer lies on its rim, and none when it is turned.
 */
export function frameEdges(roots: readonly Node[], camera: Camera, boxForNode: (id: string) => Rect | null, view: { width: number; height: number }, grid: DeviceGrid = PLAIN_GRID): { id: string; left: number; top: number; width: number; height: number }[] {
  const boxes = roots.flatMap((node) => {
    const box = boxForNode(node.id.value);
    if (!box) return [];
    const { x, y } = worldToScreen(camera, box.x, box.y);
    const at = { id: node.id.value, left: x, top: y, width: box.width * camera.zoom, height: box.height * camera.zoom };
    return x > view.width || x + at.width < 0 || y > view.height || y + at.height < 0 ? [] : [{ node, at }];
  });
  return boxes.flatMap(({ node, at }, index) => {
    if (node.kind !== "frame" || node.geometry.rotation !== 0) return [];
    const onRim = boxes.slice(index + 1).some(({ at: other }) => {
      const meets = other.left < at.left + at.width && other.left + other.width > at.left && other.top < at.top + at.height && other.top + other.height > at.top;
      const within = other.left > at.left && other.left + other.width < at.left + at.width && other.top > at.top && other.top + other.height < at.top + at.height;
      return meets && !within;
    });
    return onRim ? [] : [{ id: at.id, ...outward(at, grid) }];
  });
}

export const FrameNames: React.FC<FrameNamesProps> = ({ page, camera, grid, boxForNode, view, selection, onSelectionChange }) => {
  const { t } = useI18n();
  const group = React.useRef<HTMLDivElement>(null);
  const [current, setCurrent] = React.useState<string | null>(null);
  // Once per page state: the camera moves many times a second.
  const roots = React.useMemo(() => (page ? visibleRoots(page) : []), [page]);
  // The tools stay where they are while the camera moves. To measure them the browser has to lay the page out, so it is
  // done at once only for another view or page; after an edit, which may show a note over the canvas, in the next frame.
  const [covers, setCovers] = React.useState<readonly Cover[]>([]);
  const measure = React.useCallback(() => {
    const canvas = group.current?.closest<HTMLElement>("[role=application]");
    const origin = canvas?.getBoundingClientRect();
    if (!canvas || !origin) return;
    const tools = canvas.closest(".lh-canvas-root")?.querySelectorAll(".lh-canvas-topbar > *, .lh-tool-pill, .lh-canvas-glyph-note") ?? [];
    // On a narrow window the assistant lies on the canvas.
    const next = [...tools, ...document.querySelectorAll("#lh-ai-dock:not([data-side]) > *")]
      .map((tool) => tool.getBoundingClientRect())
      .filter((box) => box.width > 0 && box.height > 0)
      .map((box) => ({ left: box.left - origin.left, right: box.right - origin.left, top: box.top - origin.top, bottom: box.bottom - origin.top }));
    setCovers((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  }, []);
  const hasFrames = roots.some((node) => node.kind === "frame");
  React.useLayoutEffect(measure, [measure, view.width, view.height, hasFrames, page?.id.value, t]);
  React.useEffect(() => {
    const frame = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(frame);
  }, [measure, roots]);
  React.useEffect(() => {
    const dock = document.getElementById("lh-ai-dock");
    if (!dock) return;
    const observer = new MutationObserver(measure);
    observer.observe(dock, { attributes: true, childList: true });
    return () => observer.disconnect();
  }, [measure, hasFrames]);
  const touch = useMediaQuery("(pointer: coarse)", false);
  const edges = frameEdges(roots, camera, boxForNode, view, grid);
  const names = frameNames(roots, camera, boxForNode, view, covers, touch ? TOUCH_HEIGHT : HEIGHT);
  const pinned = pinnedName(roots, camera, boxForNode, view, covers);
  if (!hasFrames) return null;
  const ids = [...(pinned ? [pinned.node] : []), ...names.map(({ node }) => node)].map((node) => node.id.value);
  const stop = current !== null && ids.includes(current) ? current : ids[0];

  const canvas = () => group.current?.closest<HTMLElement>(".lh-canvas-root")?.querySelector<HTMLElement>("[role=application]");
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      event.stopPropagation();
      (event.target as HTMLElement).click();
      return;
    }
    const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0 && event.key !== "Home" && event.key !== "End") return;
    event.preventDefault();
    event.stopPropagation();
    const at = ids.indexOf(stop!);
    const next = event.key === "Home" ? 0 : event.key === "End" ? ids.length - 1 : (at + step + ids.length) % ids.length;
    const id = ids[next]!;
    setCurrent(id);
    group.current?.querySelector<HTMLElement>(`[data-frame-name="${CSS.escape(id)}"]`)?.focus();
  };

  const button = (id: string): React.ComponentProps<"button"> & { "data-frame-name": string } => ({
    type: "button",
    className: "lh-frame-name",
    "data-frame-name": id,
    "aria-pressed": selection.includes(id),
    tabIndex: id === stop ? 0 : -1,
    onFocus: () => setCurrent(id),
    // The canvas under the name would begin a selection box here. Other buttons still move the canvas.
    onPointerDown: (event) => {
      if (event.button === 0) event.stopPropagation();
    },
    onClick: (event) => {
      event.stopPropagation();
      const several = event.shiftKey || event.metaKey || event.ctrlKey;
      onSelectionChange(!several ? [id] : selection.includes(id) ? selection.filter((item) => item !== id) : [...selection, id]);
      // The button selects; the canvas gets the focus back, so that its keys and handles work on the frame at once.
      canvas()?.focus();
    },
  });

  return (
    <>
    {/* Lines of a drawing, not borders or shadows of boxes: the browser moves a box to a whole CSS px, on a dense screen onto the picture. */}
    <svg className="lh-frame-edges" aria-hidden="true">
      {edges.map(({ id, left, top, width, height }) => <rect key={id} className="lh-frame-edge" x={left - 0.5} y={top - 0.5} width={width + 1} height={height + 1} />)}
    </svg>
    <div ref={group} role="group" aria-label={t("frameNames.aria")} onKeyDown={onKeyDown}>
      {pinned ? (
        <div className="lh-frame-name-box lh-frame-name-box--pinned" style={{ left: pinned.left, top: pinned.top, width: pinned.width }}>
          <button {...button(pinned.node.id.value)} title={layerLabel(pinned.node.name)} style={{ maxWidth: pinned.width }}>
            <NodeKindIcon kind="frame" size={12} />
            <span className="lh-frame-name-words">
              <span className="lh-frame-name-text">{layerLabel(pinned.node.name)}</span>
            </span>
          </button>
        </div>
      ) : null}
      {names.map(({ node, left, top, width, height, size, shift, room }) => {
        const id = node.id.value;
        const rotation = node.geometry.rotation;
        return (
          <div
            key={id}
            className="lh-frame-name-box"
            style={{ left, top, width, height, ...(rotation !== 0 ? { transform: `rotate(${rotation}deg)` } : {}) }}
          >
            <button {...button(id)} title={`${layerLabel(node.name)} · ${size}`} style={{ left: shift, maxWidth: room }}>
              {room >= 64 ? <NodeKindIcon kind="frame" size={12} /> : null}
              <span className="lh-frame-name-words">
                <span className="lh-frame-name-text">{layerLabel(node.name)}</span>
                {room >= SIZE_WIDTH ? <span className="lh-frame-name-size">{size}</span> : null}
              </span>
            </button>
          </div>
        );
      })}
    </div>
    </>
  );
};
