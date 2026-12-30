import * as React from "react";
import type { Document } from "@layouthero/core";
import { layersLeftOut, type RendererScene, type RustRenderer } from "@layouthero/renderer";
import { assetDataUrl } from "../canvas/assetLayers.ts";
import { collectWorkerFonts, collectWorkerPictureAssets, syncDocumentAssets } from "../canvas/rendererAssets.ts";
import { pageFrom, pictureOrigin, surfaceForPage } from "../canvas/surface.ts";
import { loadCanvasRenderer, loadCanvasWasmBytes } from "../canvas/wasmArtifact.ts";
import type { PagePictureReply, PagePictureRequest } from "./pagePictureProtocol.ts";
import { MAX_THUMBNAIL_PIXELS, pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import type { LocalProject } from "./LocalProjectContext.ts";
import { useI18n } from "../i18n/index.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { LeftOutNote } from "./LeftOutNote.tsx";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Picture {
  key: string;
  src: string;
  width: number;
  height: number;
  boxes: ReadonlyMap<string, Box>;
  /** For a layer inside another: the box of the one it is in. */
  parents?: ReadonlyMap<string, Box>;
  /** What lies on the page itself: each gets a thin edge, so a white frame is seen on a light ground. */
  frames?: readonly Box[];
  /** The layers that carry words: a part of the page is not cut through one where that can be helped. */
  words?: readonly Box[];
  /** Names of the layers that could not be drawn. */
  leftOut?: readonly string[];
  /** A part of the same page drawn by the engine at `scale` pixels to one of the page, with what it covers. */
  part?: (place: Box, scale: number) => (Box & { src: string }) | null;
  /** Async zoomed detail crop from the worker renderer. */
  partAsync?: (place: Box, scale: number) => Promise<(Box & { src: string }) | null>;
}

/** The place of the marked layers with some of what is around them, or null when that is most of the page anyway. It lies
 *  within the frame of those layers, so nothing of the frame beside it is seen. */
export function placeAround(boxes: readonly Box[], page: { width: number; height: number; frames?: readonly Box[]; words?: readonly Box[] }): Box | null {
  if (boxes.length === 0) return null;
  const left = Math.max(0, Math.min(...boxes.map((box) => box.x)));
  const top = Math.max(0, Math.min(...boxes.map((box) => box.y)));
  const right = Math.min(page.width, Math.max(...boxes.map((box) => box.x + box.width)));
  const bottom = Math.min(page.height, Math.max(...boxes.map((box) => box.y + box.height)));
  if (right <= left || bottom <= top) return null;
  // The frame under the middle of the layers, widened by what of them sticks out of it.
  const [midX, midY] = [(left + right) / 2, (top + bottom) / 2];
  const frame = page.frames?.find((box) => midX >= box.x && midX <= box.x + box.width && midY >= box.y && midY <= box.y + box.height);
  const bounds = frame
    ? { left: Math.max(0, Math.min(frame.x, left)), top: Math.max(0, Math.min(frame.y, top)), right: Math.min(page.width, Math.max(frame.x + frame.width, right)), bottom: Math.min(page.height, Math.max(frame.y + frame.height, bottom)) }
    : { left: 0, top: 0, right: page.width, bottom: page.height };
  const room = Math.max(PLACE_ROOM, Math.max(right - left, bottom - top) * 0.35);
  const span = (from: number, to: number, least: number, low: number, high: number) => {
    const size = Math.min(high - low, Math.max(to - from + 2 * room, least));
    return [Math.max(low, Math.min(high - size, (from + to - size) / 2)), size] as const;
  };
  const [, high] = span(top, bottom, 0, bounds.top, bounds.bottom);
  // Never a strip: at least as wide as high, and at least half as high as wide, as far as the frame allows.
  const [x, width] = span(left, right, high, bounds.left, bounds.right);
  const [y, height] = span(top, bottom, width / 2, bounds.top, bounds.bottom);
  const edges = { left: x, top: y, right: x + width, bottom: y + height };
  clearOfWords(edges, page.words ?? [], { left, top, right, bottom }, bounds);
  const place = { x: edges.left, y: edges.top, width: edges.right - edges.left, height: edges.bottom - edges.top };
  return place.width * place.height > page.width * page.height * 0.6 ? null : place;
}

type Edges = { left: number; top: number; right: number; bottom: number };

/** Changes a place until no word is cut by its edge. A word is taken in whole or left out by one side, not only the
 *  side that runs through it, as long as the marked layers keep their room: whichever changes the place the least. */
function clearOfWords(place: Edges, words: readonly Box[], marked: Edges, bounds: Edges): void {
  const area = (edges: Edges) => (edges.right - edges.left) * (edges.bottom - edges.top);
  // Every pass settles one word; a later change can cut another, so there are a few more passes than words matter.
  for (let pass = 0; pass < 8; pass += 1) {
    const cut = words.find((word) => {
      const [right, bottom] = [word.x + word.width, word.y + word.height];
      const seen = word.x < place.right && right > place.left && word.y < place.bottom && bottom > place.top;
      return seen && !(word.x >= place.left && right <= place.right && word.y >= place.top && bottom <= place.bottom);
    });
    if (!cut) return;
    const its = { left: cut.x, top: cut.y, right: cut.x + cut.width, bottom: cut.y + cut.height };
    const choices: Edges[] = [];
    if (its.left >= bounds.left && its.top >= bounds.top && its.right <= bounds.right && its.bottom <= bounds.bottom)
      choices.push({
        left: Math.min(place.left, Math.max(bounds.left, its.left - MARK_ROOM)),
        top: Math.min(place.top, Math.max(bounds.top, its.top - MARK_ROOM)),
        right: Math.max(place.right, Math.min(bounds.right, its.right + MARK_ROOM)),
        bottom: Math.max(place.bottom, Math.min(bounds.bottom, its.bottom + MARK_ROOM)),
      });
    if (its.right + 1 <= marked.left - MARK_ROOM) choices.push({ ...place, left: its.right + 1 });
    if (its.bottom + 1 <= marked.top - MARK_ROOM) choices.push({ ...place, top: its.bottom + 1 });
    if (its.left - 1 >= marked.right + MARK_ROOM) choices.push({ ...place, right: its.left - 1 });
    if (its.top - 1 >= marked.bottom + MARK_ROOM) choices.push({ ...place, bottom: its.top - 1 });
    const best = choices.sort((a, b) => Math.abs(area(a) - area(place)) - Math.abs(area(b) - area(place)))[0];
    // A word that crosses a marked layer and leaves its frame: nothing helps.
    if (!best) return;
    Object.assign(place, best);
  }
}

/** The least room around a place that is shown by itself, and how many times larger than the page it may be drawn. */
const PLACE_ROOM = 80;
const PLACE_SCALE = 2;
/** The longest side of a part that the engine draws. */
const MAX_PART_EDGE = 4096;

/** Room kept around a marked layer, in pixels of the page. */
const MARK_ROOM = 6;

/** One page of the open project, drawn by the engine of the canvas. Null while it is drawn or when it cannot be. */
export function usePagePicture(
  project: LocalProject,
  document: Document,
  pageId: string | null,
  loadRenderer: (signal?: AbortSignal) => Promise<RustRenderer> = loadCanvasRenderer,
  /** Keep the engine, so that parts of the page can be drawn at the size they are shown. */
  parts = false,
  /** What of the document this picture is drawn from (e.g. private layers in or out): the same page and revision can draw two different pictures. */
  keySuffix = "",
): { picture: Picture | null; failed: boolean } {
  const page = document.manifest.pages.find((item) => item.id.value === pageId) ?? null;
  const key = page ? `${page.id.value}:${document.manifest.revision}${keySuffix ? `:${keySuffix}` : ""}` : "";
  const [drawn, setDrawn] = React.useState<{ key: string; picture: Picture | null }>({ key: "", picture: null });
  const load = React.useRef(loadRenderer);
  load.current = loadRenderer;
  // The engine of the picture that is shown, when parts of it may be asked for.
  const held = React.useRef<{ dispose: () => void } | null>(null);
  React.useEffect(
    () => () => {
      held.current?.dispose();
      held.current = null;
    },
    [],
  );
  React.useEffect(() => {
    if (!page) return;
    const abort = new AbortController();
    // Also a page of few layers: one large photo takes the engine as long as a hundred layers.
    const useWorker = load.current === loadCanvasRenderer && typeof Worker !== "undefined";
    const buildPicture = (
      single: Document,
      scene: Pick<RendererScene, "png" | "width" | "height" | "nodes" | "diagnostics">,
    ): Picture => {
      const boxes = new Map(scene.nodes.map((box) => [box.id, box]));
      const frames = page.ordered_root_ids.flatMap((id) => (page.nodes.find((node) => node.id.value === id.value)?.kind === "frame" ? (boxes.get(id.value) ?? []) : []));
      const words = page.nodes.flatMap((node) => (node.kind === "text" || node.kind === "instance" ? (boxes.get(node.id.value) ?? []) : []));
      const parents = new Map(page.nodes.flatMap((node) => {
        const box = node.parent_id ? boxes.get(node.parent_id.value) : undefined;
        return box ? [[node.id.value, box] as const] : [];
      }));
      const leftOut = layersLeftOut(single, scene).map((layer) => layer.name);
      return { key, src: pngBytesToDataUrl(scene.png), width: scene.width, height: scene.height, boxes, parents, frames, words, leftOut };
    };
    void (async () => {
      let renderer: RustRenderer | null = null;
      let worker: Worker | null = null;
      let picture: Picture | null = null;
      try {
        const drawnPage = pageFrom(page, pictureOrigin([page]));
        const surface = page.ordered_root_ids.length > 0 ? surfaceForPage(drawnPage) : null;
        if (surface?.ok && surface.width * surface.height <= MAX_THUMBNAIL_PIXELS * 4) {
          const listed = typeof project.session.listAssets === "function" ? await project.session.listAssets() : null;
          if (abort.signal.aborted) return;
          const urls = Object.fromEntries((listed?.ok ? listed.value.assets : []).map((asset) => [asset.sha256, assetDataUrl(asset.mimeType, asset.bytes)]));
          const single = { ...document, manifest: { ...document.manifest, pages: [drawnPage] } };
          if (useWorker) {
            try {
              const [wasmBytes, assets, fonts] = await Promise.all([
                loadCanvasWasmBytes(abort.signal),
                collectWorkerPictureAssets(single, urls),
                collectWorkerFonts(single, urls),
              ]);
              if (abort.signal.aborted) return;
              const active = new Worker(new URL("./pagePicture.worker.ts", import.meta.url), { type: "module" });
              worker = active;
              let nextId = 1;
              const scene = await new Promise<Pick<RendererScene, "png" | "width" | "height" | "nodes" | "diagnostics">> ((resolve, reject) => {
                const reqId = nextId++;
                const cleanup = () => {
                  abort.signal.removeEventListener("abort", onAbort);
                  active.removeEventListener("message", onMessage);
                  active.removeEventListener("error", onError);
                };
                const onAbort = () => {
                  cleanup();
                  reject(new DOMException("Aborted", "AbortError"));
                };
                const onMessage = (event: MessageEvent<PagePictureReply>) => {
                  const reply = event.data;
                  if (reply.id !== reqId) return;
                  cleanup();
                  if (reply.type === "rendered") resolve(reply);
                  else reject(new Error(reply.type === "failed" ? reply.message : "unexpected reply"));
                };
                const onError = () => {
                  cleanup();
                  reject(new Error("picture worker failed"));
                };
                abort.signal.addEventListener("abort", onAbort, { once: true });
                active.addEventListener("message", onMessage);
                active.addEventListener("error", onError);
                active.postMessage({
                  type: "render",
                  id: reqId,
                  wasmBytes,
                  document: single,
                  width: surface.width,
                  height: surface.height,
                  assets,
                  fonts,
                } satisfies PagePictureRequest);
              });
              if (abort.signal.aborted) return;
              if (scene.png.byteLength > 0) {
                picture = buildPicture(single, scene);
                if (parts) {
                  picture.partAsync = (place, wanted) => {
                    const scale = Math.min(wanted, MAX_PART_EDGE / Math.max(place.width, place.height));
                    const [width, height] = [Math.ceil(place.width * scale), Math.ceil(place.height * scale)];
                    if (!(width > 0 && height > 0) || abort.signal.aborted) return Promise.resolve(null);
                    const reqId = nextId++;
                    return new Promise((resolve) => {
                      const cleanup = () => {
                        abort.signal.removeEventListener("abort", onAbort);
                        active.removeEventListener("message", onMessage);
                        active.removeEventListener("error", onError);
                      };
                      const onAbort = () => { cleanup(); resolve(null); };
                      const onMessage = (event: MessageEvent<PagePictureReply>) => {
                        const reply = event.data;
                        if (reply.id !== reqId) return;
                        cleanup();
                        if (reply.type === "region" && reply.png && reply.png.byteLength > 0) {
                          resolve({ src: pngBytesToDataUrl(reply.png), x: place.x, y: place.y, width: width / scale, height: height / scale });
                        } else {
                          resolve(null);
                        }
                      };
                      const onError = () => { cleanup(); resolve(null); };
                      abort.signal.addEventListener("abort", onAbort, { once: true });
                      active.addEventListener("message", onMessage);
                      active.addEventListener("error", onError);
                      active.postMessage({
                        type: "region",
                        id: reqId,
                        document: single,
                        width: surface.width,
                        height: surface.height,
                        region: { x: place.x, y: place.y, width, height, scale },
                      } satisfies PagePictureRequest);
                    });
                  };
                }
              }
            } catch {
              worker?.terminate();
              worker = null;
              picture = null;
            }
          }
          if (!picture && !abort.signal.aborted) {
            renderer = await load.current(abort.signal);
            if (abort.signal.aborted) return;
            await syncDocumentAssets(renderer, single, urls).settled;
            if (abort.signal.aborted) return;
            const scene = renderer.projectShapes(single, surface.width, surface.height);
            if (scene.png.byteLength > 0) {
              picture = buildPicture(single, scene);
              const engine = renderer;
              if (parts && engine.projectShapesRegion) picture.part = (place, scale) => drawPart(engine, single, surface, place, scale);
            }
          }
        }
      } catch {
        // No engine, no picture: the page around it says everything in words.
      } finally {
        if (!picture?.part || abort.signal.aborted) renderer?.dispose();
        if (!picture?.partAsync || abort.signal.aborted) {
          worker?.terminate();
          worker = null;
        }
      }
      if (abort.signal.aborted) return;
      held.current?.dispose();
      held.current = picture?.part ? renderer : picture?.partAsync && worker ? { dispose: () => worker?.terminate() } : null;
      setDrawn({ key, picture });
    })();
    return () => abort.abort();
    // The key names the page and the revision; the document object changes more often than what it holds.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, project]);
  // The last picture stays until the next one is ready, so an edit does not make the place blink.
  const same = drawn.picture?.key.startsWith(`${pageId}:`) ?? false;
  return { picture: same ? drawn.picture : null, failed: drawn.key === key && drawn.picture === null };
}

/** Null when the engine cannot draw it; the picture of the whole page is then what is seen. */
function drawPart(renderer: RustRenderer, document: Document, page: { width: number; height: number }, place: Box, wanted: number): (Box & { src: string }) | null {
  const scale = Math.min(wanted, MAX_PART_EDGE / Math.max(place.width, place.height));
  const [width, height] = [Math.ceil(place.width * scale), Math.ceil(place.height * scale)];
  if (!(width > 0 && height > 0)) return null;
  try {
    const { png } = renderer.projectShapesRegion!(document, page.width, page.height, { x: place.x, y: place.y, width, height, scale });
    return png && png.byteLength > 0 ? { src: pngBytesToDataUrl(png), x: place.x, y: place.y, width: width / scale, height: height / scale } : null;
  } catch {
    return null;
  }
}

/** How far past one edge, as a finding of the audit says it. */
export interface Past {
  edge: "left" | "top" | "right" | "bottom";
  by: number;
}

/** What the audit found past each edge of `parent`: it begins at that edge and is as long as the finding says. */
export function pastEdges(box: Box, parent: Box, clipped: readonly Past[]): Array<Box & Past> {
  return clipped
    .filter(({ by }) => by > 0.5)
    .map(({ edge, by }) => ({
      edge,
      by,
      ...(edge === "left" || edge === "right"
        ? { x: edge === "left" ? parent.x - by : parent.x + parent.width, y: box.y, width: by, height: box.height }
        : { x: box.x, y: edge === "top" ? parent.y - by : parent.y + parent.height, width: box.width, height: by }),
    }));
}

/** The picture of a page with the named layers marked on it. The marks repeat what the text beside says. */
export function PagePicture({ picture, failed, label, note, marks = [], place: shown = null, past }: { picture: Picture | null; failed: boolean; label: string; note: string; marks?: readonly string[]; /** The part of the page to show; without it the whole page. */ place?: Box | null; /** Show what of a marked layer the audit found past the layer it is in, and by how much. */ past?: readonly Past[] | undefined }) {
  const { locale } = useI18n();
  // How wide the place is on the screen, in the pixels of the screen.
  const [across, setAcross] = React.useState(0);
  const measure = React.useCallback((part: HTMLDivElement | null) => {
    if (!part || typeof ResizeObserver === "undefined") return;
    const read = () => setAcross(Math.round(part.getBoundingClientRect().width * (window.devicePixelRatio || 1)));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(part);
    return () => watch.disconnect();
  }, []);
  const { x, y, width: wide, height: high } = shown ?? { x: 0, y: 0, width: 0, height: 0 };
  const syncSharp = React.useMemo(
    () => (wide > 0 && across > 0 ? (picture?.part?.({ x, y, width: wide, height: high }, across / wide) ?? null) : null),
    [picture, x, y, wide, high, across],
  );
  const [asyncSharp, setAsyncSharp] = React.useState<{ key: string; value: (Box & { src: string }) | null }>({ key: "", value: null });
  const sharpKey = picture ? `${picture.key}:${x}:${y}:${wide}:${high}:${across}` : "";
  React.useEffect(() => {
    if (!picture?.partAsync || !(wide > 0 && across > 0)) return;
    let cancelled = false;
    void picture.partAsync({ x, y, width: wide, height: high }, across / wide).then((value) => {
      if (!cancelled) setAsyncSharp({ key: sharpKey, value });
    });
    return () => {
      cancelled = true;
    };
  }, [picture, x, y, wide, high, across, sharpKey]);
  const sharp = syncSharp ?? (asyncSharp.key === sharpKey ? asyncSharp.value : null);
  if (failed) return <p className="lh-hint">{note}</p>;
  if (!picture) return <div className="lh-page-picture" aria-hidden="true" data-state="loading" />;
  const share = (value: number, of: number) => `${(value / of) * 100}%`;
  const place = (left: number, top: number, right: number, bottom: number) => ({
    left: share(left, picture.width),
    top: share(top, picture.height),
    width: share(right - left, picture.width),
    height: share(bottom - top, picture.height),
  });
  const drawn = (
    <>
      <img src={picture.src} width={picture.width} height={picture.height} alt={label} draggable={false} />
      {sharp ? <img className="lh-page-part" data-testid="page-part" src={sharp.src} alt="" style={place(sharp.x, sharp.y, sharp.x + sharp.width, sharp.y + sharp.height)} /> : null}
      {picture.frames?.map((box, index) => (
        <span key={index} className="lh-frame-edge" data-testid="page-frame-edge" aria-hidden="true" style={place(box.x, box.y, box.x + box.width, box.y + box.height)} />
      ))}
      {past
        ? marks.map((id) => {
            const [box, parent] = [picture.boxes.get(id), picture.parents?.get(id)];
            const parts = box && parent ? pastEdges(box, parent, past) : [];
            if (!parent || parts.length === 0) return null;
            return (
              <React.Fragment key={`past-${id}`}>
                <span className="lh-page-parent" data-testid="page-parent-edge" aria-hidden="true" style={place(parent.x, parent.y, parent.x + parent.width, parent.y + parent.height)} />
                {parts.map((part) => (
                  <span key={part.edge} className="lh-page-past" data-testid="page-past" data-side={part.edge} aria-hidden="true" style={place(part.x, part.y, part.x + part.width, part.y + part.height)}>
                    <span>{formatLocaleNumber(Math.round(part.by), locale)} px</span>
                  </span>
                ))}
              </React.Fragment>
            );
          })
        : null}
      {marks.map((id) => {
        const box = picture.boxes.get(id);
        if (!box) return null;
        return (
          <span
            key={id}
            className="lh-page-mark"
            data-testid="page-mark"
            data-node-id={id}
            data-alone={marks.length === 1 || undefined}
            aria-hidden="true"
            style={place(
              Math.max(0, box.x - MARK_ROOM),
              Math.max(0, box.y - MARK_ROOM),
              Math.min(picture.width, box.x + box.width + MARK_ROOM),
              Math.min(picture.height, box.y + box.height + MARK_ROOM),
            )}
          />
        );
      })}
    </>
  );
  if (shown) {
    // As wide as there is room, as high as the picture may be, and never more than twice the size of the page.
    const width = `min(100%, ${shown.width * PLACE_SCALE}px, var(--page-picture-height, 100vh) * ${shown.width / shown.height})`;
    return (
      <div className="lh-page-picture" data-testid="page-picture" data-place="true">
        <div ref={measure} className="lh-page-place" style={{ width, aspectRatio: `${shown.width} / ${shown.height}` }}>
          <div className="lh-page-sheet" style={{ width: share(picture.width, shown.width), left: `-${share(shown.x, shown.width)}`, top: `-${share(shown.y, shown.height)}` }}>{drawn}</div>
        </div>
        <LeftOutNote names={picture.leftOut} />
      </div>
    );
  }
  // Its size is said here: Safari reads the picture a moment after it is put on the page, and what is below would move.
  const whole = `min(100%, ${picture.width}px, var(--page-picture-height, 100000px) * ${picture.width / picture.height})`;
  return (
    <div className="lh-page-picture" data-testid="page-picture">
      <div className="lh-page-sheet" data-whole="true" style={{ width: whole, aspectRatio: `${picture.width} / ${picture.height}` }}>{drawn}</div>
      <LeftOutNote names={picture.leftOut} />
    </div>
  );
}
