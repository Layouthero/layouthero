// Hotspots over the rendered frame image: one real <button> per click/hover hotspot, positioned in
// percent of the frame so it follows the image at any size. A mouse click on the pixels lands on the
// button, Tab walks the buttons in stored order, Enter/Space activates, and the focus ring is drawn.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { variantValuesText, type PlayHotspot } from "./hotspots.ts";
import "./hotspots.css";

export interface HotspotOverlayProps {
  /** Frame being shown; a new frame restarts the hover grace period. */
  frameId: string;
  hotspots: readonly PlayHotspot[];
  /** Frame size in CSS px: the rects are relative to it. */
  frameWidth: number;
  frameHeight: number;
  onActivate: (hotspot: PlayHotspot, element: HTMLElement) => void;
  /** An overlay is open, so `close_overlay` hotspots have something to close. */
  canClose?: boolean;
  /** The link whose row is under the pointer or has the focus in the list of links: its place is marked. */
  pointed?: string | null;
  testId?: string;
}

/** A pointer that is already inside a hotspot when a frame appears must not fire its hover link. */
export const HOVER_GRACE_MS = 300;
/** The part of the frame that the words about a broken link need under or over its place. */
const LABEL_ROOM = 32;

export const HotspotOverlay: React.FC<HotspotOverlayProps> = ({ frameId, hotspots, frameWidth, frameHeight, onActivate, canClose = false, pointed = null, testId = "play-hotspots" }) => {
  const { t } = useI18n();
  const shownAt = React.useRef(0);
  React.useEffect(() => {
    shownAt.current = Date.now();
  }, [frameId]);
  return (
    <div className="lh-play-hotspots" data-testid={testId}>
      {hotspots.map((hotspot) => {
        if (!hotspot.rect || hotspot.trigger === "after_delay") return null;
        // Only the part inside the frame: the image shows nothing beyond its edges.
        const x = Math.max(0, hotspot.rect.x);
        const y = Math.max(0, hotspot.rect.y);
        const width = Math.min(frameWidth, hotspot.rect.x + hotspot.rect.width) - x;
        const height = Math.min(frameHeight, hotspot.rect.y + hotspot.rect.height) - y;
        if (width <= 0 || height <= 0) return null;
        const variant = hotspot.variant;
        const target = hotspot.targetName ?? "";
        const idle = hotspot.action === "close_overlay" && !canClose;
        const inactive = hotspot.blocked || idle;
        const label = hotspot.problem
          ? t(`proto.variantProblem.${hotspot.problem}`)
          : hotspot.blocked
          ? t("play.hotspot.blocked")
          : idle
            ? t("play.hotspot.nothingToClose")
            : variant
              ? t("play.hotspot.ariaVariant", {
                  instance: variant.instanceName,
                  values: variantValuesText(variant.values),
                  layer: hotspot.nodeName,
                })
            : hotspot.action === "close_overlay"
              ? t("play.hotspot.ariaClose", { layer: hotspot.nodeName })
              : t(hotspot.action === "open_overlay" ? "play.hotspot.ariaOpen" : "play.hotspot.aria", {
                  frame: target,
                  layer: hotspot.nodeName,
                });
        return (
          <button
            key={hotspot.linkId}
            type="button"
            className="lh-play-hotspot"
            style={{
              left: `${(x / frameWidth) * 100}%`,
              top: `${(y / frameHeight) * 100}%`,
              width: `${(width / frameWidth) * 100}%`,
              height: `${(height / frameHeight) * 100}%`,
            }}
            aria-label={label}
            aria-haspopup={hotspot.action === "open_overlay" ? "dialog" : undefined}
            aria-disabled={inactive || undefined}
            data-link-opener={hotspot.linkId}
            data-testid={`play-hotspot-${hotspot.linkId}`}
            data-trigger={hotspot.trigger}
            data-blocked={hotspot.blocked ? "true" : undefined}
            data-pointed={hotspot.linkId === pointed || undefined}
            onClick={(event) => {
              if (!inactive) onActivate(hotspot, event.currentTarget);
            }}
            onPointerEnter={(event) => {
              // A finger comes over what it touches, also to scroll: there the link opens with a tap.
              if (hotspot.trigger === "hover" && event.pointerType !== "touch" && !inactive && Date.now() - shownAt.current >= HOVER_GRACE_MS) {
                onActivate(hotspot, event.currentTarget);
              }
            }}
          >
            {/* What is wrong is said beside the place, so the design under it stays seen: a red edge alone would not say it. */}
            {hotspot.blocked ? (
              <span className="lh-play-broken" data-side={y + height + LABEL_ROOM <= frameHeight ? "below" : y >= LABEL_ROOM ? "above" : "in"} data-end={x + width / 2 > frameWidth / 2 || undefined}>{label}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
};
