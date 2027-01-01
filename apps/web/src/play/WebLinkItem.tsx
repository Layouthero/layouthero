// One link in the list beside the frame in Play: the same words, target and behaviour as the link
// over the picture. An address opens in a new tab; a page or a layer is followed inside Play; a
// broken link says so and does nothing.
import * as React from "react";
import { getLocaleSnapshot, translate, useI18n, type MessageKey } from "../i18n/index.ts";
import type { LinkDestination } from "./linkDestination.ts";

export function webLinkLabel(name: string | undefined, destination: LinkDestination): string {
  const locale = getLocaleSnapshot();
  switch (destination.kind) {
    case "address":
      return translate(locale, name ? "play.webLink.ariaAddress" : "play.textLink", name ? { layer: name, url: destination.url } : { url: destination.url });
    case "frame":
      return translate(locale, destination.targetNodeId ? "play.webLink.ariaLayer" : "play.webLink.ariaPage", { layer: name ?? "", target: destination.targetName });
    case "none":
      return translate(locale, "play.webLink.broken" as MessageKey);
  }
}

export const WebLinkItem: React.FC<{
  name?: string;
  destination: LinkDestination;
  /** The frame that shows the link; passed back when a frame destination is followed. */
  fromFrameId?: string;
  onFollow: (destination: LinkDestination, fromFrameId: string, element: HTMLElement) => void;
}> = ({ name, destination, fromFrameId = "", onFollow }) => {
  const { t } = useI18n();
  const label = webLinkLabel(name, destination);
  if (destination.kind === "address") {
    return (
      <a className="lh-play-weblink" href={destination.url} target="_blank" rel="noopener noreferrer" aria-label={label}>
        {destination.url}
      </a>
    );
  }
  if (destination.kind === "frame") {
    return (
      <button type="button" className="lh-play-weblink lh-play-weblink--button" onClick={(event) => onFollow(destination, fromFrameId, event.currentTarget)}>
        {label}
      </button>
    );
  }
  return (
    <button type="button" className="lh-play-weblink lh-play-weblink--broken" aria-disabled="true" aria-label={t("play.webLink.broken")} onClick={() => undefined}>
      {t("play.webLink.broken")}
    </button>
  );
};
