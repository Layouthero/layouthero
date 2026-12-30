// While a width range is the editing target, layout edits made with the normal inspector controls
// become `SetWidthOverride` (layout.width-overrides.1), and so do the size, line height and letter
// spacing of text (layout.width-text.1). Everything else still edits the base values.
import {
  documentForRange,
  effectiveArtworkTheme,
  nodeForRange,
  resolveNodeTypography,
  sizeModesForPlacement,
  type Document,
  type Node,
  type Operation,
  type TextBody,
  type WidthOverrideSet,
  type WidthTextSet,
} from "@layouthero/core";
import type { CanvasBatch } from "./types.ts";

const TEXT_SIZES = ["font_size", "line_height", "letter_spacing"] as const;

/** The size, line height and letter spacing a layer is drawn with: what its text style sets, else its own. */
function drawnSizes(document: Document, node: Node): WidthTextSet {
  const style = resolveNodeTypography(document, node, effectiveArtworkTheme(document));
  return Object.fromEntries(
    TEXT_SIZES.flatMap((key) => {
      const value = style?.[key] ?? node.text?.[key];
      return value == null ? [] : [[key, value]];
    }),
  );
}

/**
 * The document the inspector shows while `rangeId` is edited. Text carries the sizes it is drawn with,
 * so that an edit is told from the value a text style keeps hidden under them.
 */
export function inspectedDocument(document: Document, rangeId: string | null): Document {
  if (!rangeId) return document;
  const shown = documentForRange(document, rangeId);
  return {
    ...shown,
    manifest: {
      ...shown.manifest,
      pages: shown.manifest.pages.map((page) => ({
        ...page,
        nodes: page.nodes.map((node) => (node.text ? { ...node, text: { ...node.text, ...drawnSizes(shown, node) } as TextBody } : node)),
      })),
    },
  };
}

/** A text edit of a range: the sizes that changed become values of the range, the base keeps its own. */
function rangeText(document: Document, base: Node, shown: Node, edited: TextBody): { values: WidthTextSet; text: TextBody } {
  const seen = drawnSizes(document, shown);
  const inherited = drawnSizes(document, base);
  const values: WidthTextSet = {};
  const text: TextBody = { ...edited };
  for (const key of TEXT_SIZES) {
    // A value taken away: nothing of the range's own. Spacing of a text style is taken away by a 0.
    if (edited[key] !== seen[key]) values[key] = edited[key] ?? (key === "letter_spacing" && inherited[key] ? 0 : null);
    const kept = base.text?.[key];
    if (kept === undefined) delete text[key];
    else Object.assign(text, { [key]: kept });
  }
  // Setting the size of a layer takes the sizes of single letters away; in a range they stay.
  if (values.font_size !== undefined && edited.characters === base.text?.characters) {
    if (base.text.runs === undefined) delete text.runs;
    else text.runs = base.text.runs;
  }
  return { values, text };
}

function findNode(document: Document, id: string): Node | undefined {
  for (const page of document.manifest.pages) {
    const node = page.nodes.find((n) => n.id.value === id);
    if (node) return node;
  }
  return document.components.flatMap((c) => c.nodes).find((n) => n.id.value === id);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** `batch` rewritten so that its layout values apply to `rangeId` only. */
export function retargetBatch(document: Document, batch: CanvasBatch, rangeId: string | null): CanvasBatch {
  if (!rangeId) return batch;
  const operations: Operation[] = [];
  const sets = new Map<string, WidthOverrideSet>();
  const setFor = (id: string): WidthOverrideSet => {
    let set = sets.get(id);
    if (!set) sets.set(id, (set = {}));
    return set;
  };

  for (const op of batch.operations) {
    if (op.kind !== "UpdateNode" && op.kind !== "SetLayout" && op.kind !== "SetPlacement" && op.kind !== "SetGridSpan" && op.kind !== "SetGridCell" && op.kind !== "SetLayoutItem") {
      operations.push(op);
      continue;
    }
    const base = findNode(document, op.id.value);
    if (!base) {
      operations.push(op);
      continue;
    }
    const shown = nodeForRange(base, rangeId);
    if (op.kind === "SetLayout") {
      setFor(op.id.value).layout = op.layout;
    } else if (op.kind === "SetLayoutItem") {
      Object.assign(setFor(op.id.value), op.set);
    } else if (op.kind === "SetGridSpan") {
      setFor(op.id.value).grid_span = op.grid_span;
    } else if (op.kind === "SetGridCell") {
      setFor(op.id.value).grid_cell = op.grid_cell;
    } else if (op.kind === "SetPlacement") {
      const set = setFor(op.id.value);
      set.placement = op.placement;
      const modes = sizeModesForPlacement(op.placement, shown.size_mode);
      if (!same(modes, shown.size_mode)) set.size_mode = modes;
    } else {
      const { visible, size_mode, min, max, layout, geometry, text, stack_order, ...rest } = op.patch;
      const values: WidthOverrideSet = {
        ...(visible !== undefined ? { visible } : {}),
        ...(size_mode !== undefined ? { size_mode } : {}),
        ...(min !== undefined ? { min } : {}),
        ...(max !== undefined ? { max } : {}),
        ...(layout !== undefined ? { layout } : {}),
        ...(stack_order !== undefined ? { stack_order } : {}),
      };
      // Only what the control changed; if nothing differs, keep what it sent.
      const changed = Object.fromEntries(
        Object.entries(values).filter(([key, value]) => !same(value, shown[key as keyof Node])),
      ) as WidthOverrideSet;
      const size = {
        ...(geometry && geometry.width !== shown.geometry.width ? { width: geometry.width } : {}),
        ...(geometry && geometry.height !== shown.geometry.height ? { height: geometry.height } : {}),
      };
      if (Object.keys(size).length > 0) changed.size = size;
      const target = Object.keys(changed).length > 0 || geometry ? changed : values;
      if (Object.keys(target).length > 0) {
        const set = setFor(op.id.value);
        Object.assign(set, target, target.size ? { size: { ...set.size, ...target.size } } : {});
      }
      // Position, rotation, name, paint, characters and the rest are not per width.
      const patch = { ...rest } as typeof op.patch;
      if (text) {
        const ranged = rangeText(document, base, shown, text);
        patch.text = ranged.text;
        if (Object.keys(ranged.values).length > 0) {
          const set = setFor(op.id.value);
          set.text = { ...set.text, ...ranged.values };
        }
      } else if (text !== undefined) patch.text = text;
      if (geometry) {
        const next = { ...geometry, width: base.geometry.width, height: base.geometry.height };
        if (!same(next, base.geometry)) patch.geometry = next;
      }
      if (Object.keys(patch).length > 0) operations.push({ ...op, patch });
    }
  }
  for (const [id, set] of sets) {
    operations.push({ kind: "SetWidthOverride", id: { value: id }, range_ids: [{ value: rangeId }], set });
  }
  return { ...batch, operations: operations.length > 0 ? operations : batch.operations };
}
