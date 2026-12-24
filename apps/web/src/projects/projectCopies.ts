/** The copies the project list can hand out, for the storage warning: it is drawn by the shell, the list by the page. */
import * as React from "react";

export interface ProjectCopies {
  projects: ReadonlyArray<{ id: string; title: string }>;
  download: (id: string) => void;
}

let offered: ProjectCopies | null = null;
const listeners = new Set<() => void>();

/** Offers the copies while the list is open; the returned function takes the offer back. */
export function offerProjectCopies(copies: ProjectCopies): () => void {
  offered = copies;
  listeners.forEach((listener) => listener());
  return () => {
    if (offered !== copies) return;
    offered = null;
    listeners.forEach((listener) => listener());
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const current = () => offered;

export const useProjectCopies = (): ProjectCopies | null => React.useSyncExternalStore(subscribe, current, current);
