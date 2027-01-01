// The links listed beside the frame in Play: the links of its texts and of its layers, once each,
// in reading order. The links over the picture come from the same raster; this only gathers them.
import type { LinkDestination } from "./linkDestination.ts";
import type { PlayLayerLink, PlayTextLink } from "./textLinks.ts";

export interface PlayWebLink {
  nodeId: string;
  url: string;
  name?: string;
  destination: LinkDestination;
  x: number;
  y: number;
  width: number;
  height: number;
}

const inside = (link: PlayWebLink, frameWidth: number, frameHeight: number): boolean =>
  link.x < frameWidth && link.y < frameHeight && link.x + link.width > 0 && link.y + link.height > 0;

export function collectPlayWebLinks(
  textLinks: readonly PlayTextLink[],
  layerLinks: readonly PlayLayerLink[],
  frameWidth: number,
  frameHeight: number,
): PlayWebLink[] {
  const out: PlayWebLink[] = [];
  const seen = new Set<string>();
  const add = (entry: PlayWebLink) => {
    const key = `${entry.nodeId} ${entry.url}`;
    if (seen.has(key) || !inside(entry, frameWidth, frameHeight)) return;
    seen.add(key);
    out.push(entry);
  };
  for (const link of textLinks) {
    add({ nodeId: link.nodeId, url: link.url, ...(link.name ? { name: link.name } : {}), destination: link.destination ?? { kind: "address", url: link.url }, x: link.x, y: link.y, width: link.width, height: link.height });
  }
  for (const link of layerLinks) {
    add({ nodeId: link.nodeId, url: link.url, name: link.name, destination: link.destination, x: link.x, y: link.y, width: link.width, height: link.height });
  }
  return out.sort((a, b) => a.y - b.y || a.x - b.x);
}
