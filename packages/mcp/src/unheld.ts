// A picture or a font that no file holds cannot be saved into a project: it is refused when it is proposed, not after
// a person has approved it.
import type { Document, Operation } from "@layouthero/core";
import type { Withholding } from "./withhold";

/** Every picture named anywhere in `value`: by a layer, a paint, or the value an instance writes. */
function* pictures(value: unknown): Generator<string> {
  if (typeof value !== "object" || value === null) return;
  const record = value as Record<string, unknown>;
  if (record.kind === "SetOverride" && String(record.key).endsWith(".asset_ref") && typeof record.value === "string") yield record.value;
  for (const [key, item] of Object.entries(record)) {
    if ((key === "asset_ref" || key === "repair_ref" || key.endsWith(".asset_ref")) && typeof item === "string") yield item;
    else yield* pictures(item);
  }
}

/** Why the list needs a file the design does not have, or null. What only withheld layers name does not count. */
export function unheld(operations: readonly Operation[], document: Document, files: readonly string[], withheld: Withholding): string | null {
  const open = <T extends { id: { value: string } }>(nodes: readonly T[]) => nodes.filter((node) => !withheld.has(node.id.value));
  const seen = {
    ...document,
    manifest: { ...document.manifest, pages: document.manifest.pages.map((page) => ({ ...page, nodes: open(page.nodes) })) },
    components: document.components.map((component) => ({ ...component, nodes: open(component.nodes) })),
  };
  const held = new Set([...files, ...pictures(seen)]);
  if ([...pictures(operations)].some((picture) => !held.has(picture))) {
    return "INVALID_OPERATION: the design does not hold this picture; an agent cannot add pictures yet";
  }
  const fonts = new Set([...files, ...(document.fonts ?? []).map((font) => font.sha256)]);
  if (operations.some((operation) => operation.kind === "AddProjectFont" && !fonts.has(operation.font?.sha256))) {
    return "INVALID_OPERATION: the design does not hold this font file; an agent cannot add font files yet";
  }
  return null;
}
