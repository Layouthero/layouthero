// Which layers of a design show an image that a picture cannot contain, and why. A picture with a
// placeholder in it is still written; the report names the layer, so the gap is never silent.
import { hiddenLayers, imagePaints, type Document } from "@layouthero/core";
import { expandInstances } from "@layouthero/export";
import { safeText } from "./changePreview";

export interface ImageNotDrawn {
  page: string;
  frame: string;
  /** The layer, or "instance / layer" inside a component instance. */
  layer: string;
  reason: string;
}

const starts = (bytes: Uint8Array, text: string, at = 0): boolean => [...text].every((char, index) => bytes[at + index] === char.charCodeAt(0));

/** The media type the bytes of a stored image say they are; null when they are none the app stores. */
export function imageType(bytes: Uint8Array): string | null {
  if (starts(bytes, "\x89PNG\r\n\x1a\n")) return "image/png";
  if (starts(bytes, "\xff\xd8\xff")) return "image/jpeg";
  if (starts(bytes, "GIF8")) return "image/gif";
  if (starts(bytes, "RIFF") && starts(bytes, "WEBP", 8)) return "image/webp";
  return /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(new TextDecoder().decode(bytes.subarray(0, 4096)).replace(/^\ufeff/, "")) ? "image/svg+xml" : null;
}

/** Visible layers and image fills whose image has a `problem`, component instances included. */
export function imagesNotDrawn(document: Document, problem: (ref: string) => string | null): ImageNotDrawn[] {
  const { document: expanded, templateLayers } = expandInstances(document);
  const out: ImageNotDrawn[] = [];
  const hidden = hiddenLayers(expanded);
  expanded.manifest.pages.forEach((page, index) => {
    const authored = new Map(document.manifest.pages[index]!.nodes.map((node) => [node.id.value, node]));
    const byId = new Map(page.nodes.map((node) => [node.id.value, node]));
    const visit = (id: string, frame: string): void => {
      const node = byId.get(id);
      if (!node || hidden(node)) return;
      const instance = templateLayers.get(id);
      const holder = instance && authored.get(instance.value);
      const layer = holder && instance.value !== id ? `${holder.name} / ${node.name}` : node.name;
      const refs = new Set<string>();
      if (node.kind === "image" && node.asset_ref) refs.add(node.asset_ref);
      // A text draws its fills and outlines only when they are meant for its letters.
      if (node.kind !== "text" || node.surface?.on_content === true) {
        const fills = (node.surface?.fills ?? []).filter((fill) => fill.visible && fill.opacity > 0);
        const strokes = (node.surface?.strokes ?? []).filter((stroke) => stroke.visible && stroke.thickness > 0);
        for (const paint of imagePaints({ fills, strokes })) refs.add(paint.asset_ref);
      }
      for (const ref of refs) {
        const reason = problem(ref);
        if (reason) out.push({ page: page.name, frame, layer, reason });
      }
      for (const child of node.children) visit(child.value, frame);
    };
    for (const root of page.ordered_root_ids) visit(root.value, byId.get(root.value)?.name ?? "");
  });
  return out;
}

/** The report's lines about them; none when every image is in the pictures. */
export function imagesNotDrawnLines(images: readonly ImageNotDrawn[]): string[] {
  if (images.length === 0) return [];
  const cell = (value: string): string => safeText(value).replaceAll("|", "\\|").replaceAll("<", "&lt;").replaceAll("`", "'");
  return ["", "## Images not in the pictures", "", "| Page | Screen | Layer | Why |", "| --- | --- | --- | --- |",
    ...images.map((image) => `| ${[image.page, image.frame, image.layer, image.reason].map(cell).join(" | ")} |`)];
}
