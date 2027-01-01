// Real links over the letters of the frame picture: an address opens in a new tab, a page or place
// link is followed inside Play. A click, Enter and the menu of the browser work as on any link.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import { touchRect, type PlayTextLink } from "./textLinks.ts";
import { webLinkLabel } from "./WebLinkItem.tsx";
import { BrokenLinkBadge } from "./BrokenLinkBadge.tsx";
import "./hotspots.css";

export interface TextLinkOverlayProps {
  links: readonly PlayTextLink[];
  /** Frame size in CSS px: the boxes are relative to it. */
  frameWidth: number;
  frameHeight: number;
  onFollow?: (link: PlayTextLink, frameId: string, element: HTMLElement) => void;
  frameId?: string;
  /** Paint order of a page node id: where two links overlap, the one drawn later takes the click. */
  paintOrderOf?: (nodeId: string) => number;
}

export const TextLinkOverlay: React.FC<TextLinkOverlayProps> = ({ links, frameWidth, frameHeight, onFollow, frameId = "", paintOrderOf }) => {
  const { t } = useI18n();
  const stops = new Set<string>();
  if (links.length === 0) return null;
  return (
    <div className="lh-play-hotspots" data-testid="play-text-links">
      {links.map((link, index) => {
        // Only the part inside the frame: the picture shows nothing beyond its edges.
        const x = Math.max(0, link.x);
        const y = Math.max(0, link.y);
        const width = Math.min(frameWidth, link.x + link.width) - x;
        const height = Math.min(frameHeight, link.y + link.height) - y;
        if (width <= 0 || height <= 0) return null;
        // A link that goes over two lines is one stop for the keyboard and one link for a screen reader.
        const address = `${link.nodeId} ${link.url}`;
        const more = stops.has(address);
        stops.add(address);
        const destination = link.destination ?? { kind: "address" as const, url: link.url };
        const expanded = touchRect({ x, y, width, height }, frameWidth, frameHeight);
        const style: React.CSSProperties = {
          left: `${(expanded.x / frameWidth) * 100}%`,
          top: `${(expanded.y / frameHeight) * 100}%`,
          width: `${(expanded.width / frameWidth) * 100}%`,
          height: `${(expanded.height / frameHeight) * 100}%`,
          ...(link.rotation ? { transform: `rotate(${link.rotation}deg)` } : {}),
          ...(paintOrderOf ? { zIndex: paintOrderOf(link.nodeId) } : {}),
        };
        const common = {
          key: index,
          className: "lh-play-textlink",
          style,
          tabIndex: more ? -1 : undefined,
          "aria-hidden": more || undefined,
        };
        if (destination.kind === "address") {
          return (
            <a
              {...common}
              href={destination.url}
              target="_blank"
              rel="noopener noreferrer"
              title={destination.url}
              aria-label={webLinkLabel(link.name, destination)}
            />
          );
        }
        if (destination.kind === "frame") {
          return (
            <button
              {...common}
              type="button"
              aria-label={webLinkLabel(link.name ?? link.nodeId, destination)}
              onClick={(event) => onFollow?.(link, frameId, event.currentTarget)}
            />
          );
        }
        return (
          <React.Fragment key={index}>
            <button
              {...common}
              type="button"
              aria-disabled="true"
              aria-label={t("play.webLink.broken")}
              onClick={() => undefined}
            />
            {more ? null : (
              <BrokenLinkBadge box={{ x, y, width, height }} frameWidth={frameWidth} frameHeight={frameHeight} zIndex={paintOrderOf?.(link.nodeId)}>
                {t("play.webLink.broken")}
              </BrokenLinkBadge>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
