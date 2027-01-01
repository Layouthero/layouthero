// One overlay of the prototype preview: a rendered frame in a dialog above the current screen, drawn
// to the same scale as that screen (and shrunk to fit when it is larger).
import * as React from "react";
import type { ControlStateFlags, Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import type { FrameRaster, FrameRasterResult } from "./framePreview.ts";
import { HotspotOverlay } from "./HotspotOverlay.tsx";
import { LayerLinkOverlay } from "./LayerLinkOverlay.tsx";
import { TextLinkOverlay } from "./TextLinkOverlay.tsx";
import { hotspotsForFrame, variantsOfFrame, type PlayHotspot } from "./hotspots.ts";
import { controlKey, controlsOfFrame, layerOrderOf, paintOrderOf, type PlayControl } from "./controls.ts";
import type { PlayOverlay, PlayVariants } from "./playNavigation.ts";
import { useFrameRaster } from "./useFrameRaster.ts";
import { useSharpPicture, type DrawExact } from "./useSharpPicture.ts";
import { useLookRegion, type DrawLook } from "./useLookRegion.ts";
import { grownControls, LookLayer, underLook } from "./LookLayer.tsx";
import { MotionPicture, type MotionOptions } from "./MotionPicture.tsx";
import { LeftOutNote } from "../components/LeftOutNote.tsx";

export interface OverlayLayerProps {
  document: Document;
  overlay: PlayOverlay;
  /** Position in the stack, 0 = directly above the screen. */
  depth: number;
  frameName: string;
  /** The screen below, once drawn: it gives the scale. */
  base: FrameRaster | null;
  /** Shown pixels per frame pixel of the screen below, and the visible window; null before the first layout. */
  view: { scale: number; width: number; height: number } | null;
  draw: (frameId: string) => Promise<FrameRasterResult>;
  /** Draws the frame for the pixels it takes on the screen; null where only `draw` is known. */
  drawSharp?: DrawExact | null;
  /** Draws the part of a frame a set of looks changes, at the shown scale. */
  drawRegion?: DrawLook | null;
  /** Variant values of the session, for the hotspots. */
  variants: PlayVariants;
  motion?: MotionOptions | null;
  /** A control of this overlay changed flags: the caller draws its look. */
  onControlFlags?: (control: PlayControl, flags: ControlStateFlags) => void;
  /** The looks this overlay's controls draw, by control key; a rest look is no key. */
  looks?: Readonly<Record<string, string>>;
  /** Changes with the document: its pictures are cached by the key and forgotten when it changes. */
  documentKey?: number;
  /** Called after the overlay's image changed. */
  onDrawn: () => void;
  /** A modal overlay above this one makes it inert. */
  inert: boolean;
  top: boolean;
  errorText: (error: string) => string;
  onActivate: (hotspot: PlayHotspot, element: HTMLElement) => void;
  onClose: () => void;
  onFollowSiteLink?: (link: { destination?: import("./linkDestination.ts").LinkDestination }, frameId: string, element: HTMLElement) => void;
}

/** From this part of the screen in both directions an overlay leaves nothing of it to be seen. */
const COVERS = 0.95;

/** Width of the overlay in percent of the screen's width. */
export function overlayWidthPercent(overlay: { width: number; height: number }, base: { width: number; height: number }): number {
  const scale = Math.min(1, base.width / overlay.width, base.height / overlay.height);
  return ((overlay.width * scale) / base.width) * 100;
}

/** Width of the overlay in shown px: to the scale of the screen, and never larger than the visible window. */
export function overlayWidthPx(
  overlay: { width: number; height: number },
  base: { width: number; height: number },
  view: { scale: number; width: number; height: number },
): number {
  const wide = (overlayWidthPercent(overlay, base) / 100) * base.width * view.scale;
  return Math.min(wide, view.width, (view.height * overlay.width) / overlay.height);
}

export const OverlayLayer: React.FC<OverlayLayerProps> = (props) => {
  const { document, overlay, depth, frameName, base, view, draw, drawSharp = null, drawRegion = null, variants, onControlFlags, looks = {}, documentKey = 0, onDrawn, inert, top, errorText, onActivate, onClose, onFollowSiteLink } = props;
  const { t } = useI18n();
  const variantsHere = variantsOfFrame(document, overlay.frameId, variants);
  const { result: shown, pending } = useFrameRaster(overlay.frameId, draw, `${documentKey}|${overlay.frameId}|${JSON.stringify(variantsHere)}`);
  React.useLayoutEffect(onDrawn);
  const raster = shown?.ok ? shown.raster : null;
  const controlsHere = React.useMemo(
    () => controlsOfFrame(document, overlay.frameId, variants),
    // `document` is a fresh object on every render; its revision is the word for a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [documentKey, overlay.frameId, JSON.stringify(variants)],
  );
  const layerOrder = React.useMemo(() => layerOrderOf(document, overlay.frameId), [document, overlay.frameId]);
  const paintOrder = React.useMemo(() => paintOrderOf(document, overlay.frameId), [document, overlay.frameId]);
  const shownWidth = raster && base && view ? Math.floor(overlayWidthPx(raster, base, view)) : null;
  const sharp = useSharpPicture(raster, shownWidth, drawSharp, pending);
  const lookRegion = useLookRegion({
    drawRegion,
    frameId: overlay.frameId,
    looks,
    variants: variantsHere,
    shownWidth: pending || shownWidth === null ? null : Math.round(shownWidth * (window.devicePixelRatio || 1)),
    documentKey,
  });
  // A look can make the frame another size: it is then shown that much larger or smaller, at the same scale.
  const grown = lookRegion?.grown;
  const [wider, taller] = grown && raster ? [grown.width / raster.width, grown.height / raster.height] : [1, 1];
  const style: React.CSSProperties | undefined = sharp
    ? { width: `${sharp.width * wider}px`, height: `${sharp.height * taller}px` }
    : raster
    ? {
        aspectRatio: `${raster.width * wider} / ${raster.height * taller}`,
        width: shownWidth !== null ? `${shownWidth * wider}px` : base ? `${overlayWidthPercent(raster, base) * wider}%` : `min(100%, ${raster.width * wider}px)`,
      }
    : undefined;
  return (
    <div className="lh-play-overlay-slot">
      <div
        className="lh-play-overlay-layer"
        data-position={overlay.position}
        data-modal={overlay.modal ? "true" : "false"}
        data-testid="play-overlay-layer"
        inert={inert}
        onClick={(event) => {
          // Only a modal layer receives clicks of its own (its backdrop).
          if (top && overlay.close_on_outside_click && event.target === event.currentTarget) onClose();
        }}
      >
        <div
          className="lh-play-overlay"
          role="dialog"
          aria-modal={overlay.modal}
          aria-label={t("play.overlay.aria", { frame: frameName })}
          tabIndex={-1}
          style={style}
          data-overlay-depth={depth}
          data-covers={(raster && base && raster.width >= base.width * COVERS && raster.height >= base.height * COVERS) || undefined}
          data-testid="play-overlay"
          data-frame-id={overlay.frameId}
        >
          {raster ? (
            <>
              <div className="lh-play-frame-wrap" data-pending={pending || undefined} data-grown={grown ? "" : undefined}>
                <MotionPicture
                  motion={props.motion}
                  frameId={overlay.frameId}
                  scale={lookRegion?.grown ? lookRegion.pictureWidth / grown!.width : sharp?.scale ?? raster.scale}
                  variants={variantsHere}
                  looks={lookRegion ? looks : undefined}
                  version={documentKey}
                  pending={pending}
                >
                  <img
                    className="lh-play-frame"
                    src={sharp?.src ?? raster.src}
                    alt={t("play.stageAria", { frame: frameName })}
                    data-testid="play-overlay-img"
                    data-frame-id={raster.frameId}
                    data-sharp={sharp ? "" : undefined}
                    style={underLook(lookRegion)}
                  />
                  <LookLayer picture={lookRegion} />
                </MotionPicture>
                <div className="lh-play-areas">
                  <LayerLinkOverlay links={grown?.layerLinks ?? raster.layerLinks ?? []} frameWidth={grown?.width ?? raster.width} frameHeight={grown?.height ?? raster.height} frameId={overlay.frameId} paintOrderOf={(nodeId) => paintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER} onFollow={(link, _from, element) => onFollowSiteLink?.(link, overlay.frameId, element)} />
                  <HotspotOverlay
                    frameId={overlay.frameId}
                    hotspots={hotspotsForFrame(document, overlay.frameId, grown?.nodeRects ?? raster.nodeRects ?? {}, variants)}
                    frameWidth={grown?.width ?? raster.width}
                    frameHeight={grown?.height ?? raster.height}
                    grown={Boolean(grown)}
                    onActivate={onActivate}
                    canClose
                    testId="play-overlay-hotspots"
                    controls={grownControls(
                      controlsHere
                        .filter((control) => (raster.controlRects ?? {})[controlKey(control)])
                        .map((control) => ({ control, rect: (raster.controlRects ?? {})[controlKey(control)]! })),
                      grown,
                    )}
                    orderOf={(nodeId) => layerOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER}
                    paintOrderOf={(nodeId) => paintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER}
                    onControlFlags={onControlFlags}
                  />
                  <TextLinkOverlay links={grown?.textLinks ?? raster.textLinks ?? []} frameWidth={grown?.width ?? raster.width} frameHeight={grown?.height ?? raster.height} frameId={overlay.frameId} paintOrderOf={(nodeId) => paintOrder.get(nodeId) ?? Number.MAX_SAFE_INTEGER} onFollow={(link, _from, element) => onFollowSiteLink?.(link, overlay.frameId, element)} />
                </div>
              </div>
              {/* The frame under an overlay says its own; this one is about the overlay. */}
              <LeftOutNote names={raster.leftOut} />
            </>
          ) : shown && !shown.ok ? (
            <p className="lh-brief-error" role="alert">
              {t("play.renderFailed", { frame: frameName, message: errorText(shown.error) })}
            </p>
          ) : (
            <p className="lh-hint" role="status" data-pending>
              {t("play.rendering")}
            </p>
          )}
          <button type="button" className="lh-play-overlay-close" onClick={onClose} data-testid="play-overlay-close">
            {t("play.overlay.close")}
          </button>
        </div>
      </div>
    </div>
  );
};
