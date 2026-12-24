/**
 * The `width`/`height` attributes the canvas element carries for this render. A scene that no
 * longer matches the document is dropped for one render, before the projection effect sets its
 * replacement (`activeScene` is null, `sceneState` is not). The bitmap is kept for the
 * dirty-rectangle update in that case, so the attributes must keep the painted size: assigning
 * either one (even the same value) blanks the canvas and the update would paint only its
 * rectangle on blank pixels.
 */
export function bitmapAttrSize(
  scene: { width: number; height: number } | null,
  sceneKept: boolean,
  painted: { width: number; height: number } | null,
): { width: number; height: number } | null {
  if (scene) return scene;
  return sceneKept ? painted : null;
}
