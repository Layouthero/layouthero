// Links of layers over the frame picture: an address opens in a new tab, a page or place link is
// followed inside Play. Positioned in percent of the frame, like the hotspots.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { touchRect, type PlayLayerLink } from "./textLinks.ts";
import { webLinkLabel } from "./WebLinkItem.tsx";
import { BrokenLinkBadge } from "./BrokenLinkBadge.tsx";
import "./hotspots.css";

export interface LayerLinkOverlayProps {
  links: readonly PlayLayerLink[];
  frameWidth: number;
  frameHeight: number;
  onFollow: (link: PlayLayerLink, frameId: string, element: HTMLElement) => void;
  frameId: string;
  /** Paint order of a page node id: where two links overlap, the one drawn later takes the click. */
  paintOrderOf?: (nodeId: string) => number;
}

export const LayerLinkOverlay: React.FC<LayerLinkOverlayProps> = ({ links, frameWidth, frameHeight, onFollow, frameId, paintOrderOf }) => {
  const { t } = useI18n();
  if (links.length === 0) return null;
  return (
    <div className="lh-play-hotspots" data-testid="play-layer-links">
      {links.map((link, index) => {
        // Only the part inside the frame: the picture shows nothing beyond its edges.
        const x = Math.max(0, link.x);
        const y = Math.max(0, link.y);
        const width = Math.min(frameWidth, link.x + link.width) - x;
        const height = Math.min(frameHeight, link.y + link.height) - y;
        if (width <= 0 || height <= 0) return null;
        const expanded = touchRect({ x, y, width, height }, frameWidth, frameHeight);
        const style: React.CSSProperties = {
          left: `${(expanded.x / frameWidth) * 100}%`,
          top: `${(expanded.y / frameHeight) * 100}%`,
          width: `${(expanded.width / frameWidth) * 100}%`,
          height: `${(expanded.height / frameHeight) * 100}%`,
          ...(link.rotation ? { transform: `rotate(${link.rotation}deg)` } : {}),
          ...(paintOrderOf ? { zIndex: paintOrderOf(link.nodeId) } : {}),
        };
        const key = `${link.nodeId} ${link.layerId} ${link.url} ${index}`;
        if (link.destination.kind === "address") {
          return (
            <a
              key={key}
              className="lh-play-layerlink"
              href={link.destination.url}
              target="_blank"
              rel="noopener noreferrer"
              title={link.destination.url}
              aria-label={webLinkLabel(link.name, link.destination)}
              style={style}
              data-testid={`play-layerlink-${link.nodeId}`}
            />
          );
        }
        if (link.destination.kind === "frame") {
          return (
            <button
              key={key}
              type="button"
              className="lh-play-layerlink"
              style={style}
              data-testid={`play-layerlink-${link.nodeId}`}
              aria-label={webLinkLabel(link.name, link.destination)}
              onClick={(event) => onFollow(link, frameId, event.currentTarget)}
            />
          );
        }
        return (
          <React.Fragment key={key}>
            <button
              type="button"
              className="lh-play-layerlink"
              style={style}
              data-testid={`play-layerlink-${link.nodeId}`}
              aria-disabled="true"
              aria-label={t("play.webLink.broken")}
              onClick={() => undefined}
            />
            <BrokenLinkBadge box={{ x, y, width, height }} frameWidth={frameWidth} frameHeight={frameHeight} zIndex={paintOrderOf?.(link.nodeId)}>
              {t("play.webLink.broken")}
            </BrokenLinkBadge>
          </React.Fragment>
        );
      })}
    </div>
  );
};
