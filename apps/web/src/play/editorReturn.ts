// The editor view (page, camera, selection) at the moment the prototype preview was opened, so that
// leaving Play puts it back. Device-local, one tab, used once: never part of the document.
import type { Document } from "@layouthero/core";
import type { Camera } from "../canvas/types.ts";

export interface EditorReturnView {
  pageId: string;
  /** `?node=` of the editor URL at that moment; the view only applies to the same URL. */
  requestedNodeId: string | null;
  /** Absent when the canvas was not measured yet. */
  camera?: Camera;
  selection: string[];
}

const key = (projectId: string) => `layouthero:play-return:${projectId}`;

export function saveEditorReturn(projectId: string, view: EditorReturnView): void {
  try {
    window.sessionStorage.setItem(key(projectId), JSON.stringify(view));
  } catch {
    // Storage blocked or full: the editor falls back to the last context (lastContext.ts).
  }
}

export function readEditorReturn(projectId: string): EditorReturnView | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(key(projectId)) ?? "null") as Partial<EditorReturnView> | null;
    if (!value || typeof value.pageId !== "string" || !Array.isArray(value.selection)) return null;
    const camera = value.camera;
    const validCamera =
      camera && [camera.x, camera.y, camera.zoom].every((part) => Number.isFinite(part)) && camera.zoom > 0;
    return {
      pageId: value.pageId,
      requestedNodeId: typeof value.requestedNodeId === "string" ? value.requestedNodeId : null,
      ...(validCamera ? { camera: { x: camera.x, y: camera.y, zoom: camera.zoom } } : {}),
      selection: value.selection.filter((id): id is string => typeof id === "string"),
    };
  } catch {
    return null;
  }
}

export function clearEditorReturn(projectId: string): void {
  try {
    window.sessionStorage.removeItem(key(projectId));
  } catch {
    // Nothing to clear when storage is blocked.
  }
}

/** Selected ids that still exist on the page; the others are dropped. */
export function existingSelection(document: Document, pageId: string, selection: readonly string[]): string[] {
  const page = document.manifest.pages.find((entry) => entry.id.value === pageId);
  const known = new Set(page?.nodes.map((node) => node.id.value));
  return selection.filter((id) => known.has(id));
}
