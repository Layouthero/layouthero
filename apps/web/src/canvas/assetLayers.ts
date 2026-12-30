// Image layers (a node of kind `image` with an `asset_ref`). The engine draws them, in their place
// in the stack; this module finds them and hands the engine their pixels: a thumbnail first, then
// about the size they are shown at, decoded off the main thread.
import {
  applyImageAdjust,
  chosenComponentId,
  documentInUse,
  levelValues,
  overrideProperty,
  type Component,
  type Document,
  type ImageAdjust,
  type Node,
  type Page,
} from "@layouthero/core";
import { targetForView, type RustRenderer } from "@layouthero/renderer";
import {
  IMAGE_QUEUE_MIN_EDGE,
  forgetImageSources,
  clearImageSources,
  getImageDecodeService,
  decodeWholePixels,
  imageDecodeMode,
  takeDecodedPixels,
  probeImageSource,
  type ImageSource,
  type WholePixels,
} from "./imageDecodeService.ts";
import { turnedBounds } from "./turnedBox.ts";
import type { SceneBox } from "./types.ts";
import { layerWord } from "../i18n/shownName.ts";

export interface CanvasImageLayer {
  nodeId: string;
  name: string;
  sha256: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees about the centre, as the engine turns the layer's box. */
  rotation?: number;
  /** Non-destructive correction (ED32). The asset bytes and `sha256` never change. */
  adjust?: ImageAdjust;
}

/**
 * Correct RGBA pixels in place with the core formula (same as Rust `apply_image_adjust`).
 * Alpha is kept. An interrupted decode paints `last_good`, as the core defines.
 */
export function adjustRgbaPixels(data: Uint8ClampedArray, adjust: ImageAdjust): void {
  for (let i = 0; i + 3 < data.length; i += 4) {
    const out = applyImageAdjust({ r: data[i]!, g: data[i + 1]!, b: data[i + 2]!, a: data[i + 3]! }, adjust);
    data[i] = out.r;
    data[i + 1] = out.g;
    data[i + 2] = out.b;
  }
}

function hasAdjust(adjust: ImageAdjust | null | undefined): adjust is ImageAdjust {
  return Boolean(adjust) && (adjust!.exposure !== 0 || adjust!.saturation !== 0 || adjust!.contrast !== 0 || adjust!.decode === "interrupted");
}

/** Visible image layers on a page with their projected layout box. */
export function collectImageLayers(
  page: Page,
  sceneNodes: readonly SceneBox[] | null,
): CanvasImageLayer[] {
  const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
  const sceneById = new Map((sceneNodes ?? []).map((node) => [node.id, node]));
  const visibleCache = new Map<string, boolean>();

  const isVisible = (node: Node): boolean => {
    const cached = visibleCache.get(node.id.value);
    if (cached !== undefined) return cached;
    const seen = new Set<string>();
    let current: Node | undefined = node;
    let visible = true;
    while (current) {
      if (seen.has(current.id.value)) break;
      seen.add(current.id.value);
      if (!current.visible) {
        visible = false;
        break;
      }
      current = current.parent_id ? byId.get(current.parent_id.value) : undefined;
    }
    visibleCache.set(node.id.value, visible);
    return visible;
  };

  const layers: CanvasImageLayer[] = [];
  const walk = (id: string) => {
    const node = byId.get(id);
    if (!node) return;
    if (node.kind === "image" && node.asset_ref && isVisible(node)) {
      const box = sceneById.get(node.id.value) ?? node.geometry;
      layers.push({
        nodeId: node.id.value,
        name: node.name,
        sha256: node.asset_ref,
        x: box.x,
        y: box.y,
        width: box.width,
        height: box.height,
        ...(box.rotation ? { rotation: box.rotation } : {}),
        ...(hasAdjust(node.surface?.image_adjust) ? { adjust: node.surface.image_adjust } : {}),
      });
    }
    for (const child of node.children) walk(child.value);
  };
  for (const root of page.ordered_root_ids) walk(root.value);
  return layers;
}

/** Asset refs of every image layer in the document, pages and component sources. */
export function documentImageLayerAssets(document: Document): Set<string> {
  return new Set(imageLayerEdges(document).keys());
}

/** The pictures among the values of an instance or of a variant, by the key each stands under. */
function pictureValues(values: Readonly<Record<string, unknown>>): Array<[key: string, sha256: string]> {
  return Object.entries(values).flatMap(([key, value]) =>
    typeof value === "string" && value !== "" && overrideProperty(key) === "asset_ref" ? [[key, value] as [string, string]] : []);
}

/** Longest edge, in document px, at which each asset is stored as an image layer, or shown by one in an instance. */
export function imageLayerEdges(document: Document): Map<string, number> {
  const edges = new Map<string, number>();
  const put = (sha: string, edge: number) => edges.set(sha, Math.max(edge, edges.get(sha) ?? 0));
  const edgeOf = (node: Node) => Math.max(node.geometry.width, node.geometry.height);
  const { components } = documentInUse(document);
  const templates = new Map<string, number>();
  for (const { nodes } of [...document.manifest.pages, ...components]) {
    for (const node of nodes) {
      if (node.kind !== "image") continue;
      templates.set(node.id.value, edgeOf(node));
      if (node.asset_ref) put(node.asset_ref, edgeOf(node));
    }
  }
  /** Pictures that stand only in the values of an instance or of a variant. */
  const given = (values: Readonly<Record<string, unknown>>, edge: number) => {
    for (const [key, sha] of pictureValues(values)) put(sha, templates.get(key.slice(key.lastIndexOf("/") + 1, -".asset_ref".length)) ?? edge);
  };
  for (const { nodes } of [...document.manifest.pages, ...components]) for (const node of nodes) if (node.kind === "instance") given(node.overrides, edgeOf(node));
  for (const { nodes, root_node_id, variants } of components) {
    if (!variants?.length) continue;
    const root = nodes.find((node) => node.id.value === root_node_id.value);
    for (const variant of variants) given(variant.properties, root ? edgeOf(root) : 0);
  }
  return edges;
}

/** An image layer inside an instance, by a path of layer ids, and a picture it shows. */
interface InstancePicture {
  path: string;
  image: Node;
  sha256: string;
}

/**
 * The image layers of a component and of those inside it, with the values of the instance around them. What a variant
 * shows is listed beside the picture of the layer: which of its rules holds is the engine's to say.
 */
function picturesIn(
  components: ReadonlyMap<string, Component>,
  id: string,
  values: Record<string, unknown>,
  rules: ReadonlyArray<Record<string, unknown>>,
  chain: readonly string[],
): InstancePicture[] {
  const component = components.get(id);
  if (!component || chain.includes(id)) return [];
  const all = [...rules, ...(component.variants ?? []).map((variant) => variant.properties)];
  const at = (from: Record<string, unknown>, layer: string) => `${layer}.asset_ref` in from ? from[`${layer}.asset_ref`] : layer === component.root_node_id.value ? from.asset_ref : undefined;
  const out: InstancePicture[] = [];
  for (const node of component.nodes) {
    const layer = node.id.value;
    if (node.kind === "image") {
      const own = at(values, layer);
      const shown = own === undefined ? [node.asset_ref, ...all.map((rule) => at(rule, layer))] : [own];
      const pictures = new Set(shown.filter((value): value is string => typeof value === "string" && value !== ""));
      // Each picture is decoded for itself, so each has a name of its own.
      [...pictures].forEach((sha256, index) => out.push({ path: index === 0 ? layer : `${layer}#${index}`, image: node, sha256 }));
    } else if (node.kind === "instance" && node.component_ref) {
      const inside = (from: Record<string, unknown>, own: Record<string, unknown>) => {
        const next = levelValues({ ...node, overrides: own as Node["overrides"] }, from);
        const root = from[`${layer}.asset_ref`];
        return root === undefined ? next : { ...next, asset_ref: root };
      };
      const swapped = component.properties?.some((property) => property.type === "instance") ? chosenComponentId(component, node, values, [...components.values()]) : undefined;
      const shown = swapped ?? node.component_ref.value;
      for (const entry of picturesIn(components, shown, inside(values, node.overrides), all.map((rule) => inside(rule, {})), [...chain, id])) {
        out.push({ ...entry, path: `${layer}/${entry.path}` });
      }
    }
  }
  return out;
}

/**
 * Image layers inside the visible component instances of a page. The scene has no box for a layer
 * of a component, so each comes with the box of its instance: large enough for its pixels, and on
 * the canvas whenever the layer is.
 */
export function collectInstanceImageLayers(document: Document, page: Page, sceneNodes: readonly SceneBox[]): CanvasImageLayer[] {
  const components = new Map(documentInUse(document).components.map((component) => [component.id.value, component]));
  /** The pictures of a component as it is; most instances change none of them. */
  const plain = new Map<string, InstancePicture[]>();
  const picturesOf = (node: Node): InstancePicture[] => {
    const id = node.component_ref!.value;
    const changed = Object.entries(node.overrides).some(([key, value]) => overrideProperty(key) === "asset_ref" || (typeof value === "string" && components.has(value)));
    if (changed) return picturesIn(components, id, node.overrides, [], []);
    let known = plain.get(id);
    if (!known) plain.set(id, (known = picturesIn(components, id, {}, [], [])));
    return known;
  };
  const boxes = new Map(sceneNodes.map((box) => [box.id, box]));
  const layers: CanvasImageLayer[] = [];
  for (const node of page.nodes) {
    const box = node.kind === "instance" && node.component_ref ? boxes.get(node.id.value) : undefined;
    if (!box || box.painted === false) continue;
    for (const { path, image, sha256 } of picturesOf(node)) {
      layers.push({
        nodeId: `${node.id.value}/${path}`,
        name: `${layerWord(node.name)} / ${layerWord(image.name)}`,
        sha256,
        x: box.x,
        y: box.y,
        width: Math.max(box.width, image.geometry.width),
        height: Math.max(box.height, image.geometry.height),
        ...(box.rotation ? { rotation: box.rotation } : {}),
      });
    }
  }
  return layers;
}

export function assetDataUrl(mimeType: string, bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * D30: runtime decode state of image layers. It is never stored in the project: the stored
 * `image_adjust.last_good` is a single colour and `applyImageAdjust` paints it flat, so the
 * last good decoded IMAGE lives here, per layer, and is handed to the engine when a later decode
 * fails or is aborted. A layer that never decoded shows the engine's placeholder.
 */
export type ImageDecodeStatus = "ok" | "interrupted";

interface LastGoodImage {
  url: string;
  /** Null: the engine has the pixels and nothing else is kept; the url is decoded again if it is needed. */
  image: CanvasImageSource | null;
}

const lastGood = new Map<string, LastGoodImage>();
const decodeStatus = new Map<string, ImageDecodeStatus>();
const attemptedUrl = new Map<string, string>();
const decodeListeners = new Set<() => void>();
const redrawListeners = new Set<() => void>();

function notifyDecode(): void {
  for (const listener of [...decodeListeners]) listener();
}

function setDecodeStatus(nodeId: string, status: ImageDecodeStatus): void {
  if ((decodeStatus.get(nodeId) ?? "ok") === status) return;
  if (status === "ok") decodeStatus.delete(nodeId);
  else decodeStatus.set(nodeId, status);
  notifyDecode();
}

export function getImageDecodeStatus(nodeId: string): ImageDecodeStatus {
  return decodeStatus.get(nodeId) ?? "ok";
}

/** For `useSyncExternalStore`: called whenever any layer's decode status changes. */
export function subscribeImageDecode(listener: () => void): () => void {
  decodeListeners.add(listener);
  return () => {
    decodeListeners.delete(listener);
  };
}

/** The viewport subscribes to supply the pixels of image layers again after a retry. */
export function subscribeImageRedraw(listener: () => void): () => void {
  redrawListeners.add(listener);
  // PF22: a thumbnail or the full bitmap that finished after the paint asks for a repaint. Several
  // bitmaps that arrive within one frame share a single repaint.
  let scheduled = false;
  let disposed = false;
  const coalesced = () => {
    if (scheduled || disposed) return;
    scheduled = true;
    const run = () => {
      scheduled = false;
      if (!disposed) listener();
    };
    if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
    else setTimeout(run, 16);
  };
  const offReady = getImageDecodeService().onReady(coalesced);
  return () => {
    disposed = true;
    redrawListeners.delete(listener);
    offReady();
  };
}

/** PF22: the canvas with this scope closed or lost its layers; cancel and free what it still waits for. */
export function releaseImageLayerScope(scope: string): void {
  getImageDecodeService().reconcile(`${scope}:`, new Set());
}

/**
 * Retry the decode of an interrupted layer: forget the failed attempt for its asset and ask the
 * viewport for its pixels again. A failed decode is cached as `null`, so without this a retry would
 * replay the same failure.
 */
export function retryImageDecode(nodeId: string): void {
  const url = attemptedUrl.get(nodeId);
  if (url !== undefined) {
    getImageDecodeService().forgetFailure(url);
    const cached = imageCache.get(url);
    if (cached) {
      void cached.then((image) => {
        if (image === null && imageCache.get(url) === cached) imageCache.delete(url);
      });
    }
  }
  // Let the eviction above (a microtask on an already settled promise) run before repainting.
  void Promise.resolve().then(() => {
    for (const listener of [...redrawListeners]) listener();
  });
}

function usable(image: CanvasImageSource | null): image is CanvasImageSource {
  if (image === null) return false;
  if ("naturalWidth" in image) return image.naturalWidth > 0 && image.naturalHeight > 0;
  // A closed ImageBitmap reports 0x0.
  const sized = image as { width: number; height: number };
  return sized.width > 0 && sized.height > 0;
}

/** Whether a stored PNG, JPEG or WebP is complete: `<img>` also "loads" a cut-off one, as blank pixels. */
async function isComplete(url: string): Promise<boolean> {
  const data = /^data:(image\/(?:png|jpeg|webp));base64,/.exec(url);
  if (!data || typeof createImageBitmap !== "function") return true;
  try {
    const bytes = Uint8Array.from(atob(url.slice(data[0].length)), (char) => char.charCodeAt(0));
    (await createImageBitmap(new Blob([bytes], { type: data[1]! }))).close();
    return true;
  } catch {
    return false;
  }
}

function loadImage(url: string): Promise<HTMLImageElement | null> {
  const cached = imageCache.get(url);
  if (cached) return cached;
  const pending = new Promise<HTMLImageElement | null>((resolve) => {
    if (typeof Image === "undefined") {
      resolve(null);
      return;
    }
    const image = new Image();
    image.onload = () => void isComplete(url).then((complete) => resolve(complete ? image : null));
    image.onerror = () => resolve(null);
    image.onabort = () => resolve(null);
    image.src = url;
  });
  imageCache.set(url, pending);
  return pending;
}

/** The engine shows this copy of an asset in image layers (`LAYER_VIEW_SUFFIX` in the engine). */
const VIEW = "#view";
/** ... and this one while the asset cannot be decoded (`LAYER_LAST_GOOD_SUFFIX`). */
const LAST_GOOD = "#last";
/** Pixels handed over for layers that are not on the canvas now are given up beyond this. */
const MAX_VIEW_BYTES = 96 * 1024 * 1024;
/** Longest edge an SVG layer is drawn at. The engine's surface is not larger. */
const MAX_SVG_EDGE = 4096;
/** Handing over pixels yields to the page after this long. */
const SUPPLY_SLICE_MS = 8;
/** Small images decoded in the worker ahead of the one the engine gets next (at most 4 MB each). */
const WHOLE_AHEAD = 8;
/**
 * New pixels the engine gets before it draws. Every draw scales the new images down to their layers
 * and paints the canvas, so one draw per image is slow and one draw for all is a long task.
 */
const DRAW_BATCH_PIXELS = 4_000_000;

interface LayerView {
  /** Url the state is about; null when the project has no such asset. */
  url: string | null;
  /** `empty`: a transparent pixel, or the picture from before the url changed. */
  state: "missing" | "empty" | "preview" | "final" | "failed";
  /** Size of the pixels the engine has. */
  width: number;
  height: number;
  /** These are the file's own pixels: no size the layer gets needs others. */
  whole?: boolean;
}

const layerViews = new WeakMap<RustRenderer, Map<string, LayerView>>();
/** Engines that got pixels in a call that was cancelled before it could say so. The next call says it. */
const unreported = new WeakSet<RustRenderer>();

function viewsOf(renderer: RustRenderer): Map<string, LayerView> {
  let views = layerViews.get(renderer);
  if (!views) layerViews.set(renderer, (views = new Map()));
  return views;
}

function clearView(renderer: RustRenderer, sha: string, view: LayerView): void {
  renderer.registerAssetRgba!(sha + VIEW, 1, 1, new Uint8Array(4));
  Object.assign(view, { state: "empty", width: 1, height: 1 });
}

/**
 * Before a projection: an image that is still being decoded shows nothing (not the "missing"
 * placeholder), one the project does not have shows the placeholder, and the pixels of images that
 * are not `needed` any more are freed. True when anything changed for the engine.
 */
export function prepareImageLayers(
  renderer: RustRenderer,
  needed: ReadonlySet<string>,
  assetUrls: Readonly<Record<string, string>>,
  loading = false,
): boolean {
  if (!renderer.registerAssetRgba || !renderer.removeAsset) return false;
  const views = viewsOf(renderer);
  let changed = false;
  for (const sha of [...views.keys()]) {
    if (needed.has(sha)) continue;
    views.delete(sha);
    renderer.removeAsset(sha + VIEW);
    renderer.removeAsset(sha + LAST_GOOD);
    changed = true;
  }
  for (const sha of needed) {
    const url = assetUrls[sha] ?? null;
    const view = views.get(sha);
    if (view && view.url === url && !(view.state === "missing" && loading)) continue;
    const next: LayerView = view ?? { url, state: "missing", width: 0, height: 0 };
    views.set(sha, next);
    const had = next.state;
    next.url = url;
    if (url === null && !loading) {
      renderer.removeAsset(sha + VIEW);
      renderer.removeAsset(sha + LAST_GOOD);
      Object.assign(next, { state: "missing", width: 0, height: 0 });
      changed ||= had !== "missing";
    } else if (had === "preview" || had === "final") {
      // The same asset under another url: keep the picture until the new one is decoded.
      next.state = "empty";
    } else {
      clearView(renderer, sha, next);
      changed = true;
    }
  }
  return changed;
}

/** Decodes of small images that were started and not yet handed to an engine, by url. */
const wholePixels = new Map<string, Promise<WholePixels | null>>();

function wholePixelsOf(url: string): Promise<WholePixels | null> {
  let pending = wholePixels.get(url);
  if (!pending) wholePixels.set(url, (pending = decodeWholePixels(url)));
  return pending;
}

export type PixelReader = (image: CanvasImageSource, width: number, height: number) => Uint8Array | null;

/** Straight-alpha RGBA of an image drawn at `width` x `height`. */
const readPixels: PixelReader = (image, width, height) => {
  const decoded = takeDecodedPixels(image);
  if (decoded) return decoded;
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(image, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
};

function sizeOf(image: CanvasImageSource): { width: number; height: number } {
  return "naturalWidth" in image
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : (image as { width: number; height: number });
}

/** Whether pixels of this size are at least as good as `target` and not wastefully larger. */
function covers(view: LayerView, target: { width: number; height: number }): boolean {
  return (
    view.state === "final" &&
    view.width >= target.width &&
    view.height >= target.height &&
    view.width <= target.width * 2 + 1 &&
    view.height <= target.height * 2 + 1
  );
}

export interface SupplyOptions {
  /** Owner of the pending decodes; see `releaseImageLayerScope`. */
  scope?: string;
  /** Raster px per px of the layer boxes (pixel preview at 2x). */
  scale?: number;
  /** The part of the page the engine rasterises, in the px of the layer boxes. Default: all of it. */
  window?: { x: number; y: number; width: number; height: number };
  /** Test seam. */
  readPixels?: PixelReader;
}

/**
 * Hand the engine the pixels of the image layers that are on the canvas. `onChange` is called when
 * it has something new to draw. `assetUrls` maps a SHA-256 to a data URL of the stored project asset
 * (SVG is sanitized before storage and rendered through <img>/drawImage, never inline markup).
 *
 * PF22: a PNG/JPEG/WebP larger than `IMAGE_QUEUE_MIN_EDGE` is not decoded here. It goes through the
 * bounded decode queue (`createImageBitmap`, off the main thread): the engine gets the best bitmap
 * that is ready now (thumbnail first, then the view-sized or original one) and the queue asks for
 * another call when the next one is ready. A layer outside the canvas releases its pending decodes.
 * A smaller one is decoded whole in the same worker, a few ahead of the one the engine gets next.
 * The `<img>` path is left for SVG, for browsers without the worker, and to judge a damaged file.
 */
export async function supplyImageLayers(
  renderer: RustRenderer,
  layers: readonly CanvasImageLayer[],
  assetUrls: Readonly<Record<string, string>>,
  onChange: () => void,
  isCancelled: () => boolean,
  options: SupplyOptions = {},
): Promise<void> {
  if (!renderer.registerAsset || !renderer.registerAssetRgba || !renderer.removeAsset) return;
  const read = options.readPixels ?? readPixels;
  const scope = options.scope ?? "default";
  const views = viewsOf(renderer);
  const service = imageDecodeMode() === "queue" && typeof createImageBitmap === "function" ? getImageDecodeService() : null;

  const groups = new Map<string, { sha: string; url: string; layers: CanvasImageLayer[]; width: number; height: number; source: ImageSource | null; small: boolean }>();
  const wanted = new Set<string>();
  for (const layer of layers) {
    const url = assetUrls[layer.sha256];
    if (!url || !layerOnCanvas(layer, options.window)) continue;
    let group = groups.get(layer.sha256);
    if (!group) {
      const probed = service ? await probeImageSource(url) : null;
      if (isCancelled()) return;
      const large = probed !== null && Math.max(probed.size.width, probed.size.height) > IMAGE_QUEUE_MIN_EDGE;
      group = { sha: layer.sha256, url, layers: [], width: 1, height: 1, source: large ? probed : null, small: probed !== null && !large };
      groups.set(layer.sha256, group);
    }
    group.layers.push(layer);
    group.width = Math.max(group.width, Math.round(layer.width * (options.scale ?? 1)));
    group.height = Math.max(group.height, Math.round(layer.height * (options.scale ?? 1)));
    if (group.source) wanted.add(`${scope}:${layer.nodeId}`);
    attemptedUrl.set(layer.nodeId, url);
  }
  service?.reconcile(`${scope}:`, wanted);

  const order = [...groups.values()];
  // Decodes a cancelled call left behind for images nobody shows now.
  const shown = new Set(order.map((group) => group.url));
  for (const url of [...wholePixels.keys()]) if (!shown.has(url)) wholePixels.delete(url);
  /** A small image whose own pixels the engine does not have yet, and that is not known to be damaged. */
  const decodesWhole = ({ sha, url, small }: (typeof order)[number]) => {
    const view = views.get(sha);
    return small && !imageCache.has(url) && !(view?.url === url && view.state === "final" && view.whole);
  };

  let started = performance.now();
  let changed = unreported.delete(renderer);
  let batched = 0;
  const report = () => {
    if (changed && isCancelled()) unreported.add(renderer);
    if (changed) onChange();
    changed = false;
    batched = 0;
  };
  try {
    for (const [index, group] of order.entries()) {
      if (isCancelled()) return;
      const { sha, url, source } = group;
      let view = views.get(sha);
      if (!view || view.url !== url) {
        prepareImageLayers(renderer, new Set([...views.keys(), sha]), { ...urlsOf(views), [sha]: url });
        view = views.get(sha)!;
        changed = true;
      }
      if (group.small && view.state === "final" && view.whole) {
        for (const { nodeId } of group.layers) {
          lastGood.set(nodeId, { url, image: null });
          setDecodeStatus(nodeId, "ok");
        }
        continue;
      }
      if (decodesWhole(group)) {
        for (const next of order.slice(index, index + WHOLE_AHEAD)) if (decodesWhole(next)) void wholePixelsOf(next.url);
        const whole = await wholePixelsOf(url);
        if (isCancelled()) return;
        wholePixels.delete(url);
        if (whole && renderer.registerAssetRgba(sha + VIEW, whole.width, whole.height, whole.pixels).ok) {
          renderer.removeAsset(sha + LAST_GOOD);
          Object.assign(view, { state: "final", width: whole.width, height: whole.height, whole: true });
          for (const { nodeId } of group.layers) {
            lastGood.set(nodeId, { url, image: null });
            setDecodeStatus(nodeId, "ok");
          }
          changed = true;
          batched += whole.width * whole.height;
          if (batched >= DRAW_BATCH_PIXELS) {
            report();
            await new Promise((resolve) => setTimeout(resolve, 0));
            started = performance.now();
          }
          continue;
        }
      }
      let image: CanvasImageSource | null;
      let target: { width: number; height: number };
      let final = true;
      let vector = false;
      if (source && service) {
        const edge = Math.max(group.width, group.height);
        target = targetForView(source.size, edge, 1);
        if (covers(view, target)) {
          for (const { nodeId } of group.layers) setDecodeStatus(nodeId, "ok");
          continue;
        }
        const best = service.best(url, source.size, edge);
        if (!best?.final) {
          for (const { nodeId } of group.layers) {
            const owner = `${scope}:${nodeId}`;
            void service.request(owner, url, source, source.size, "preview", edge).then((bitmap) => {
              if (bitmap) void service.request(owner, url, source, source.size, "final", edge);
            });
          }
        }
        if (!best && !service.hasFailed(url)) continue; // the queue reports when the thumbnail is ready
        image = service.hasFailed(url) ? null : (best!.bitmap as unknown as CanvasImageSource);
        final = best?.final ?? false;
        // What the engine has is better than a thumbnail.
        if (image && !final && (view.state === "final" || view.state === "preview")) continue;
        if (usable(image)) target = sizeOf(image);
      } else {
        image = await loadImage(url);
        if (isCancelled()) return;
        target = usable(image) ? sizeOf(image) : { width: 1, height: 1 };
        if (usable(image) && url.startsWith("data:image/svg+xml")) {
          // Vector: drawn at the size it is shown, whatever size the file names.
          vector = true;
          const grow = Math.max(group.width / target.width, group.height / target.height);
          const fit = Math.min(grow, MAX_SVG_EDGE / Math.max(target.width, target.height));
          target = { width: Math.max(1, Math.ceil(target.width * fit)), height: Math.max(1, Math.ceil(target.height * fit)) };
        }
      }
      if (usable(image)) {
        for (const { nodeId } of group.layers) {
          lastGood.set(nodeId, { url, image });
          setDecodeStatus(nodeId, "ok");
        }
        // A vector is cheap to draw again, and sharp only at its own size: a larger picture from an
        // earlier zoom, scaled down, is softer and differs from what opening the project here shows.
        const same = view.state === "final" && view.width === target.width && view.height === target.height;
        if (vector ? same : covers(view, target)) continue;
        const pixels = read(image, target.width, target.height);
        if (!pixels || !renderer.registerAssetRgba(sha + VIEW, target.width, target.height, pixels).ok) continue;
        renderer.removeAsset(sha + LAST_GOOD);
        Object.assign(view, { state: final ? "final" : "preview", width: target.width, height: target.height, whole: group.small });
        changed = true;
      } else {
        // D30: the decode failed or was aborted. The last good image of a layer stays.
        const good: Array<{ nodeId: string; image: CanvasImageSource }> = [];
        for (const { nodeId } of group.layers) {
          const last = lastGood.get(nodeId);
          const picture = last ? (last.image ?? (await loadImage(last.url))) : null;
          if (isCancelled()) return;
          if (usable(picture)) good.push({ nodeId, image: picture });
        }
        for (const { nodeId } of good) setDecodeStatus(nodeId, "interrupted");
        if (view.state === "failed") continue;
        if (good.length > 0) {
          const size = sizeOf(good[0]!.image);
          const pixels = read(good[0]!.image, size.width, size.height);
          if (pixels) renderer.registerAssetRgba(sha + LAST_GOOD, size.width, size.height, pixels);
        }
        // Bytes that are no image: the engine marks the layer as damaged and says so.
        renderer.registerAsset(sha + VIEW, new Uint8Array(1));
        Object.assign(view, { state: "failed", width: 0, height: 0 });
        changed = true;
      }
      if (performance.now() - started > SUPPLY_SLICE_MS) {
        report();
        await new Promise((resolve) => setTimeout(resolve, 0));
        started = performance.now();
      }
    }
    let bytes = 0;
    for (const view of views.values()) bytes += view.width * view.height * 4;
    for (const [sha, view] of views) {
      if (bytes <= MAX_VIEW_BYTES) break;
      if (groups.has(sha) || (view.state !== "final" && view.state !== "preview")) continue;
      bytes -= view.width * view.height * 4;
      clearView(renderer, sha, view);
    }
  } finally {
    report();
  }
}

function urlsOf(views: ReadonlyMap<string, LayerView>): Record<string, string> {
  return Object.fromEntries([...views].flatMap(([sha, { url }]) => (url ? [[sha, url]] : [])));
}

function layerOnCanvas(layer: CanvasImageLayer, window: SupplyOptions["window"]): boolean {
  if (!window) return true;
  const box = turnedBounds(layer);
  return (
    box.x < window.x + window.width &&
    box.y < window.y + window.height &&
    box.x + box.width > window.x &&
    box.y + box.height > window.y
  );
}

export interface AssetImageCacheStats {
  entries: number;
  /** Promises still holding a decoded image. Equals `entries` while the cache owns them. */
  activeRefs: number;
}

export function getAssetImageCacheStats(): AssetImageCacheStats {
  return { entries: imageCache.size, activeRefs: imageCache.size };
}

/**
 * Drop decoded bitmaps for the given asset URLs. Used when a project viewport
 * closes so the next open does not retain the previous images (PF16).
 */
export function releaseAssetImages(urls: readonly string[]): number {
  let released = 0;
  getImageDecodeService().dropUrls(urls);
  forgetImageSources(urls);
  const closed = new Set(urls);
  for (const [nodeId, good] of [...lastGood]) {
    if (!closed.has(good.url)) continue;
    lastGood.delete(nodeId);
    setDecodeStatus(nodeId, "ok");
  }
  for (const url of urls) {
    wholePixels.delete(url);
    const pending = imageCache.get(url);
    if (!pending) continue;
    imageCache.delete(url);
    released += 1;
    void pending.then((image) => {
      if (image) image.src = "";
    });
  }
  return released;
}

/** Test-only hook to clear decoded image cache between cases. */
export function clearAssetImageCache(): void {
  getImageDecodeService().clear();
  clearImageSources();
  wholePixels.clear();
  imageCache.clear();
  lastGood.clear();
  attemptedUrl.clear();
  if (decodeStatus.size > 0) {
    decodeStatus.clear();
    notifyDecode();
  }
}
