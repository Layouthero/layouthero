import * as React from "react";
import type { Document } from "@layouthero/core";
import { layersLeftOut, type RendererScene, type RustRenderer } from "@layouthero/renderer";
import { LeftOutNote } from "../components/LeftOutNote.tsx";
import { useI18n } from "../i18n/index.ts";
import { layerWord } from "../i18n/shownName.ts";
import { pngBytesToDataUrl } from "../projects/useProjectThumbnails.ts";
import { sceneBoxContains } from "./selection.ts";
import { syncDocumentAssets } from "./rendererAssets.ts";
import { loadCanvasRenderer } from "./wasmArtifact.ts";
import { MAX_VIEW_EDGE, screenRootId, widthViewDocument } from "./widthViews.ts";

export interface WidthViewsProps {
  document: Document;
  pageId: string;
  widths: readonly number[];
  title: string;
  selection: readonly string[];
  onSelectionChange: (ids: string[]) => void;
  onClose: () => void;
  loadRenderer?: ((signal?: AbortSignal) => Promise<RustRenderer>) | undefined;
  assetUrls: Record<string, string>;
}

interface View {
  width: number;
  height: number;
  document: Document | null;
  scene: Pick<RendererScene, "nodes">;
  /** Names of the layers that could not be drawn at this width. */
  leftOut?: string[];
  error?: string;
}

/** A picture of the whole view with as many pixels as the screen has where it is shown. */
function drawView(renderer: RustRenderer, { document, width, height }: View, shownWidth: number | undefined): string {
  if (!document) return "";
  const density = window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
  const wanted = ((shownWidth || width) / width) * density;
  const across = Math.max(1, Math.round(width * Math.min(wanted, MAX_VIEW_EDGE / Math.max(width, height))));
  const scale = across / width;
  const png =
    scale === 1 || !renderer.projectShapesRegion
      ? renderer.projectShapes(document, width, height).png
      : renderer.projectShapesRegion(document, width, height, {
          x: 0,
          y: 0,
          width: across,
          height: Math.min(MAX_VIEW_EDGE, Math.max(1, Math.round(height * scale))),
          scale,
        }).png;
  return png.byteLength > 0 ? pngBytesToDataUrl(png) : "";
}

/**
 * The screen at one or several widths, drawn by the engine over the canvas. Selection is the same
 * one the canvas and the layers use. Read-only: values are edited in the inspector.
 */
export const WidthViews: React.FC<WidthViewsProps> = ({
  document,
  pageId,
  widths,
  title,
  selection,
  onSelectionChange,
  onClose,
  loadRenderer = loadCanvasRenderer,
  assetUrls,
}) => {
  const { t } = useI18n();
  const ref = React.useRef<HTMLDivElement>(null);
  const [renderer, setRenderer] = React.useState<RustRenderer | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const [assetEpoch, setAssetEpoch] = React.useState(0);
  const page = document.manifest.pages.find((p) => p.id.value === pageId);
  const rootId = page ? screenRootId(page, selection[0]) : null;
  const rootName = page?.nodes.find((n) => n.id.value === rootId)?.name ?? "";

  // The canvas underneath must not take focus or pointer input while it is covered.
  React.useEffect(() => {
    const self = ref.current;
    const covered = Array.from(self?.parentElement?.children ?? []).filter(
      (el): el is HTMLElement => el !== self && el instanceof HTMLElement,
    );
    // Escape closes the view, so take the focus that was in the covered part; leave an inspector field alone.
    const active = window.document.activeElement;
    const lostFocus = !active || active === window.document.body || covered.some((el) => el.contains(active));
    covered.forEach((el) => (el.inert = true));
    if (lostFocus) self?.focus({ preventScroll: true });
    return () => covered.forEach((el) => (el.inert = false));
  }, []);

  React.useEffect(() => {
    const controller = new AbortController();
    let loaded: RustRenderer | null = null;
    loadRenderer(controller.signal).then(
      (next) => {
        if (controller.signal.aborted) return next.dispose();
        loaded = next;
        setRenderer(next);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setFailed(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      controller.abort();
      loaded?.dispose();
      setRenderer(null);
    };
  }, [loadRenderer]);

  const widthKey = widths.join(",");
  const views = React.useMemo((): View[] => {
    if (!renderer || !rootId) return [];
    const sync = syncDocumentAssets(renderer, document, assetUrls);
    void sync.settled?.then((changed) => changed && setAssetEpoch((n) => n + 1));
    return widthKey.split(",").map(Number).map((width) => {
      try {
        const copy = widthViewDocument(document, pageId, rootId, width);
        if (!copy) throw new Error(rootId);
        const authored = copy.manifest.pages[0]!.nodes[0]!.geometry.height;
        let height = Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(authored)));
        const boxes = (tall: number) =>
          renderer.projectFrame
            ? renderer.projectFrame(copy, width, tall, { profile: "shapes", raster: false })
            : renderer.projectShapes(copy, width, tall);
        let scene = boxes(height);
        // A hug-height screen grows when it gets narrower and may be shorter than authored: show exactly it.
        const box = scene.nodes.find((n) => n.id === rootId);
        const needed = Math.min(MAX_VIEW_EDGE, Math.max(1, Math.ceil(box?.height ?? height)));
        if (needed !== height) {
          height = needed;
          scene = boxes(height);
        }
        const leftOut = layersLeftOut(copy, scene).map((layer) => layer.name);
        return { width, height, document: copy, scene: { nodes: scene.nodes }, leftOut };
      } catch (error) {
        return { width, height: 1, document: null, scene: { nodes: [] }, error: error instanceof Error ? error.message : String(error) };
      }
    });
  }, [renderer, rootId, document, pageId, widthKey, assetUrls]);

  // The views share the row, so how large each one is shown depends on the window and the panels.
  const row = React.useRef<HTMLDivElement>(null);
  const [shown, setShown] = React.useState("");
  React.useLayoutEffect(() => {
    const read = () => {
      const frames = Array.from(row.current?.querySelectorAll<HTMLElement>(".lh-width-views-frame") ?? []);
      setShown(JSON.stringify([window.devicePixelRatio, Object.fromEntries(frames.map((el) => [el.dataset.width, el.getBoundingClientRect().width]))]));
    };
    read();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(read);
    if (row.current) observer?.observe(row.current);
    return () => observer?.disconnect();
  }, [views]);

  const pictures = React.useMemo((): { src: string; error?: string }[] => {
    if (!renderer || !shown) return [];
    const [, sizes] = JSON.parse(shown) as [number, Record<string, number>];
    return views.map((view) => {
      try {
        return { src: drawView(renderer, view, sizes[view.width]) };
      } catch (error) {
        return { src: "", error: error instanceof Error ? error.message : String(error) };
      }
    });
    // assetEpoch: a decoded image must be drawn.
  }, [renderer, views, shown, assetEpoch]);

  const names = new Map(page?.nodes.map((n) => [n.id.value, n.name]));
  const selectedNames = selection.map((id) => layerWord(names.get(id) ?? id)).join(", ");

  const pick = (event: React.MouseEvent<HTMLDivElement>, view: View) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / (rect.width || view.width)) * view.width;
    const y = ((event.clientY - rect.top) / (rect.height || view.height)) * view.height;
    const hit = view.scene.nodes
      .filter((n) => n.painted !== false && sceneBoxContains(n, page?.nodes.find((node) => node.id.value === n.id), x, y))
      .at(-1)?.id ?? rootId;
    if (!hit) return;
    if (!event.shiftKey) onSelectionChange([hit]);
    else onSelectionChange(selection.includes(hit) ? selection.filter((id) => id !== hit) : [...selection, hit]);
  };

  const percent = (value: number, of: number) => `${(value / of) * 100}%`;

  return (
    <div
      ref={ref}
      tabIndex={-1}
      className="lh-width-views"
      role="region"
      aria-label={title}
      data-testid="width-views"
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="lh-width-views-bar">
        <strong>{title}</strong>
        <span>{t("widthViews.screen", { name: rootName })}</span>
        <button type="button" className="lh-inspector-button" data-testid="width-views-close" onClick={onClose}>
          {t("widthViews.close")}
        </button>
      </div>
      <p className="lh-inspector-hint">{t("widthViews.hint")}</p>
      <p className="lh-sr-only" role="status">
        {selectedNames ? t("widthViews.selected", { names: selectedNames }) : t("widthViews.noSelection")}
      </p>
      {failed ? <p role="alert">{t("widthViews.failed", { message: failed })}</p> : null}
      {!failed && !renderer ? <p role="status">{t("widthViews.loading")}</p> : null}
      <div ref={row} className="lh-width-views-row">
        {views.map((view, index) => (
          <figure key={view.width} data-testid={`width-view-${view.width}`} style={{ flex: `${view.width} 1 0`, maxWidth: view.width }}>
            <figcaption>{t("widthViews.width", { width: String(view.width) })}</figcaption>
            {view.error || pictures[index]?.error ? (
              <p role="alert">{t("widthViews.failed", { message: (view.error ?? pictures[index]?.error)! })}</p>
            ) : (
              <div
                className="lh-width-views-frame"
                data-testid={`width-view-frame-${view.width}`}
                data-width={view.width}
                style={{ aspectRatio: `${view.width} / ${view.height}` }}
                onClick={(event) => pick(event, view)}
              >
                {pictures[index]?.src ? <img src={pictures[index].src} alt={t("widthViews.alt", { name: rootName, width: String(view.width) })} /> : null}
                {view.scene.nodes
                  .filter((n) => selection.includes(n.id))
                  .map((n) => (
                    <span
                      key={n.id}
                      className="lh-width-views-selection"
                      data-testid={`width-view-${view.width}-selected-${n.id}`}
                      data-box={`${n.x},${n.y},${n.width},${n.height}`}
                      style={{
                        left: percent(n.x, view.width),
                        top: percent(n.y, view.height),
                        width: percent(n.width, view.width),
                        height: percent(n.height, view.height),
                        transform: n.rotation ? `rotate(${n.rotation}deg)` : undefined,
                      }}
                    />
                  ))}
              </div>
            )}
            <LeftOutNote names={view.leftOut} />
          </figure>
        ))}
      </div>
    </div>
  );
};
