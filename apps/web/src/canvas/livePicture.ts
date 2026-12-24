import * as React from "react";
import type { Document, Geometry } from "@layouthero/core";

/**
 * The document that the canvas shows while a drag, a turn or a held field lasts. It is not stored; the inspector reads
 * its numbers from here, so they follow the pointer without a new render of the panel.
 */
export interface LivePicture {
  read: () => Document | null;
  show: (document: Document | null) => void;
  subscribe: (listener: () => void) => () => void;
}

export function createLivePicture(): LivePicture {
  let shown: Document | null = null;
  const listeners = new Set<() => void>();
  return {
    read: () => shown,
    show: (document) => {
      if (document === shown) return;
      shown = document;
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

/** The number of the layers in the picture: undefined while it is the stored one of each, null while they differ. */
export function useLiveGeometry(pageId: string | null, ids: readonly string[], field: keyof Geometry, stored: readonly number[]): number | null | undefined {
  const picture = React.useContext(LivePictureContext);
  const read = () => {
    const page = picture.read()?.manifest.pages.find((item) => item.id.value === pageId);
    if (!page || ids.length === 0) return undefined;
    const now = ids.map((id) => page.nodes.find((node) => node.id.value === id)?.geometry[field]);
    if (now.every((value, index) => value === stored[index]) || now.includes(undefined)) return undefined;
    return now.every((value) => value === now[0]) ? now[0] : null;
  };
  return React.useSyncExternalStore(picture.subscribe, read, read);
}
