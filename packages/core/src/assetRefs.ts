/**
 * The pictures that a part of a document names anywhere inside it: image layers, fills, strokes and masks, the
 * definitions of components, overrides and releases of a library. Font files are not among them.
 */
export function pictureRefs(part: unknown): Set<string> {
  const refs = new Set<string>();
  const open: unknown[] = [part];
  while (open.length > 0) {
    const value = open.pop();
    if (typeof value !== "object" || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) open.push(item);
      continue;
    }
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === "string") {
        if ((key === "asset_ref" || key.endsWith(".asset_ref")) && child !== "") refs.add(child);
      } else open.push(child);
    }
  }
  return refs;
}
