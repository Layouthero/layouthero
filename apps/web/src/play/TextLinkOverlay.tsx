// Real links over the letters of the frame picture: a click, Enter and the menu of the browser work as on any link.
import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import type { PlayTextLink } from "./textLinks.ts";
import "./hotspots.css";

export interface TextLinkOverlayProps {
  links: readonly PlayTextLink[];
  /** Frame size in CSS px: the boxes are relative to it. */
  frameWidth: number;
  frameHeight: number;
}

export const TextLinkOverlay: React.FC<TextLinkOverlayProps> = ({ links, frameWidth, frameHeight }) => {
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
        return (
          <a
            key={index}
            className="lh-play-textlink"
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            title={link.url}
            aria-label={t("play.textLink", { url: link.url })}
            tabIndex={more ? -1 : undefined}
            aria-hidden={more || undefined}
            style={{
              left: `${(x / frameWidth) * 100}%`,
              top: `${(y / frameHeight) * 100}%`,
              width: `${(width / frameWidth) * 100}%`,
              height: `${(height / frameHeight) * 100}%`,
              ...(link.rotation ? { transform: `rotate(${link.rotation}deg)` } : {}),
            }}
          />
        );
      })}
    </div>
  );
};
