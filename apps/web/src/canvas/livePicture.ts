import * as React from "react";
import { effectiveArtworkTheme, resolveNodeLayout, type Document, type Geometry, type Layout } from "@layouthero/core";
import { shownGeometry } from "./shownGeometry.ts";
import type { SceneBox } from "./types.ts";

/**
 * The document that the canvas shows while a drag, a turn or a held field lasts. It is not stored; the inspector reads
 * its numbers from here, so they follow the pointer without a new render of the panel.
 */
export interface LivePicture {
  read: () => Document | null;
  /** Where the engine put the layers of that document; null when it did not say. */
  boxes: () => readonly SceneBox[] | null;
  show: (document: Document | null, boxes?: readonly SceneBox[] | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createLivePicture(): LivePicture {
  let shown: Document | null = null;
  let places: readonly SceneBox[] | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => shown,
    boxes: () => places,
    show: (document, boxes = null) => {
      if (document === shown && boxes === places) return;
      shown = document;
      places = boxes;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Outside the editor nothing is ever shown that is not stored. */
export const LivePictureContext = React.createContext<LivePicture>(createLivePicture());

/**
 * The number of the layers in the picture: undefined while it is the stored one of each, null while they differ.
 * `resting` is the number that one layer shows at rest: a side that follows the content or the parent is read from the
 * boxes of the engine, as it is then, because the document keeps only what was typed last.
 */
export function useLiveGeometry(pageId: string | null, ids: readonly string[], field: keyof Geometry, stored: readonly number[], resting?: number): number | null | undefined {
  const picture = React.useContext(LivePictureContext);
  const read = () => {
    const page = picture.read()?.manifest.pages.find((item) => item.id.value === pageId);
    if (!page || ids.length === 0) return undefined;
    const boxes = picture.boxes();
    const only = resting === undefined || boxes === null ? undefined : page.nodes.find((node) => node.id.value === ids[0]);
    if (only) {
      const drawn = shownGeometry(page, only, boxes)[field];
      return drawn === resting ? undefined : drawn;
    }
    const now = ids.map((id) => page.nodes.find((node) => node.id.value === id)?.geometry[field]);
    if (now.every((value, index) => value === stored[index]) || now.includes(undefined)) return undefined;
    return now.every((value) => value === now[0]) ? now[0] : null;
  };
  return React.useSyncExternalStore(picture.subscribe, read, read);
}

type AutoLayout = Exclude<Layout, { kind: "none" }>;

/** A gap or a padding of the layer in the picture: undefined while it is the one that the layer shows at rest. */
export function useLiveSpacing(pageId: string | null, id: string, of: (layout: AutoLayout) => number, resting: number): number | undefined {
  const picture = React.useContext(LivePictureContext);
  const read = () => {
    const document = picture.read();
    const node = document?.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((item) => item.id.value === id);
    if (!document || !node) return undefined;
    const layout = resolveNodeLayout(document, node, effectiveArtworkTheme(document));
    const now = layout.kind === "none" ? resting : of(layout);
    return now === resting ? undefined : now;
  };
  return React.useSyncExternalStore(picture.subscribe, read, read);
}
