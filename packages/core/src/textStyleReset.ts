// 0.4.10 (C096): reset to text style. What stands over the `typography` variable of a layer —
// fields of its parts, the five text variables bound on the layer and the text sizes of its width
// ranges (layout.width-text.1) — and one batch that takes it away, leaving color, underline, links, case, alignment and lists as they are.
import { type Batch, type Document, type Node } from "./index";
import { modesAt } from "./modes";
import { boundTokenId, effectiveArtworkTheme, resolveToken, type TokenBindingProperty, type TypographyValue } from "./tokens";
import { runsOf, tidyRuns, type StyledRange } from "./textRuns";
import { textValuesOf } from "./widthOverrides";

export type TextStyleDeviationField = "font_family" | "font_weight" | "italic" | "font_size" | "line_height" | "letter_spacing";

export interface TextStyleDeviation {
  field: TextStyleDeviationField;
  /** A part of the text (`run`, with its range), a variable bound on the layer (`binding`), or a width range (`range`). */
  source: "run" | "binding" | "range";
  /** The width ranges that say the value. */
  rangeIds?: string[];
  range?: [number, number];
  /** The value seen, over the style. */
  seen: unknown;
  /** The value of the typography style itself. */
  style: unknown;
  /** The part or the variable says the same value as the style; it only hides later changes of the style. */
  same?: true;
}

const RUN_FIELDS: readonly TextStyleDeviationField[] = ["font_family", "font_weight", "italic", "font_size"];
const SIZE_FIELDS = ["font_size", "line_height", "letter_spacing"] as const;
const BINDING_FIELDS: readonly TextStyleDeviationField[] = ["font_family", "font_weight", "font_size", "line_height", "letter_spacing"];

/** The typography style a layer names, or null when it has no `typography` variable. */
function typographyStyle(document: Document, node: Node): TypographyValue | null {
  const tid = boundTokenId(node, "typography");
  if (!tid) return null;
  const resolved = resolveToken(document.tokens, tid, effectiveArtworkTheme(document), modesAt(document, node));
  return resolved.ok && resolved.value.typed.kind === "typography" ? resolved.value.typed.value : null;
}

const styleValueOf = (style: TypographyValue, field: TextStyleDeviationField): unknown =>
  field === "italic" ? false : style[field] ?? null;

/** The value a binding of the layer gives for one of the five text variables. */
function bindingValue(document: Document, node: Node, field: TextStyleDeviationField): { bound: boolean; seen: unknown } {
  const tid = boundTokenId(node, field as TokenBindingProperty);
  if (!tid) return { bound: false, seen: undefined };
  const resolved = resolveToken(document.tokens, tid, effectiveArtworkTheme(document), modesAt(document, node));
  if (!resolved.ok) return { bound: true, seen: undefined };
  const typed = resolved.value.typed;
  return { bound: true, seen: typed.kind === "number" || typed.kind === "spacing" || typed.kind === "radius" || typed.kind === "font_weight" || typed.kind === "text" || typed.kind === "font_family" ? typed.value : undefined };
}

const deviation = (entry: Omit<TextStyleDeviation, "same">): TextStyleDeviation =>
  Object.is(entry.seen, entry.style) ? { ...entry, same: true } : entry;

/** What stands over the typography style of a layer; empty when the layer has none, or nothing stands over it. */
export function textStyleDeviations(document: Document, node: Node): TextStyleDeviation[] {
  const style = typographyStyle(document, node);
  if (!style) return [];
  const out: TextStyleDeviation[] = [];
  for (const run of runsOf(node.text)) {
    for (const field of RUN_FIELDS) {
      const seen = (run as unknown as Record<string, unknown>)[field];
      if (seen !== undefined) out.push(deviation({ field, source: "run", range: [run.start, run.end], seen, style: styleValueOf(style, field) }));
    }
  }
  for (const field of BINDING_FIELDS) {
    const { bound, seen } = bindingValue(document, node, field);
    if (bound) out.push(deviation({ field, source: "binding", seen, style: styleValueOf(style, field) }));
  }
  for (const entry of node.width_overrides ?? []) {
    const values = textValuesOf(entry.set.text);
    for (const field of SIZE_FIELDS) {
      const seen = values?.[field];
      if (seen !== undefined) out.push(deviation({ field, source: "range", rangeIds: entry.range_ids.map((id) => id.value), seen, style: styleValueOf(style, field) }));
    }
  }
  return out;
}

export type ResetToTextStyleResult = { ok: true; batch: Batch };

/**
 * One batch that takes the deviations away; `fields` limits which of them. A layer of a component
 * itself takes the same batch: `SetTextRuns` and `BindToken` address component layers, as pages'.
 * A layer drawn inside an instance has no node of its own, so it never arrives here.
 */
export function resetToTextStyle(document: Document, node: Node, fields?: readonly TextStyleDeviationField[]): ResetToTextStyleResult {
  const wanted = fields ? new Set(fields) : null;
  const deviations = textStyleDeviations(document, node).filter((item) => !wanted || wanted.has(item.field));
  const operations: Batch["operations"] = [];
  const runFields = new Set(deviations.filter((item) => item.source === "run").map((item) => item.field));
  if (runFields.size > 0) {
    const stripped = runsOf(node.text).map((run) => {
      const next: Record<string, unknown> = { ...run };
      for (const field of runFields) delete next[field];
      return next as unknown as StyledRange;
    });
    // As `SetTextRuns` settles them: a run left saying nothing disappears, and neighbours
    // left saying the same merge, in their order and with the rest of their fields.
    operations.push({ kind: "SetTextRuns", id: node.id, runs: tidyRuns(node.text?.characters ?? "", stripped) });
  }
  for (const field of BINDING_FIELDS) {
    if (deviations.some((item) => item.source === "binding" && item.field === field)) {
      operations.push({ kind: "BindToken", node_id: node.id, property: field as TokenBindingProperty, token_id: null });
    }
  }
  for (const entry of node.width_overrides ?? []) {
    const ids = entry.range_ids.map((id) => id.value).join(" ");
    const gone = deviations.filter((item) => item.source === "range" && item.rangeIds!.join(" ") === ids);
    if (gone.length === 0) continue;
    operations.push({ kind: "SetWidthOverride", id: node.id, range_ids: entry.range_ids, set: { text: Object.fromEntries(gone.map((item) => [item.field, null])) } });
  }
  return { ok: true, batch: { expected_revision: document.manifest.revision, operations } };
}
