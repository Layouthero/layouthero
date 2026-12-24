// ED30: the selected part of a vector network, shared by the canvas overlay and the inspector lists.
// View state only: it never enters the document or the undo history.
import * as React from "react";

export interface NetworkPart {
  nodeId: string;
  kind: "vertex" | "edge" | "region";
  id: string;
}

let current: NetworkPart | null = null;
const listeners = new Set<() => void>();

export function getNetworkPart(): NetworkPart | null {
  return current;
}

export function setNetworkPart(part: NetworkPart | null): void {
  if (part === current || (part && current && part.nodeId === current.nodeId && part.kind === current.kind && part.id === current.id)) return;
  current = part;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useNetworkPart(): NetworkPart | null {
  return React.useSyncExternalStore(subscribe, getNetworkPart, getNetworkPart);
}
