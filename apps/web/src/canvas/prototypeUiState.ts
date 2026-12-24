// Whether the "Prototype" tab of the inspector is on screen. The canvas overlay (prototypeOverlay.tsx)
// draws hotspot outlines and link arrows only while it is. UI state only: never stored.
import * as React from "react";

let open = false;
const listeners = new Set<() => void>();

export function setPrototypeSectionOpen(next: boolean): void {
  if (open === next) return;
  open = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function usePrototypeSectionOpen(): boolean {
  return React.useSyncExternalStore(subscribe, () => open, () => false);
}
