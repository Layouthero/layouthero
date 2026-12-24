// Alignment and own line height of a text layer (`text.paragraph.1`).
//
// Storage is the optional `TextBody.align` and `TextBody.line_height`. `format_version` stays 1 and
// a document that uses one declares the feature (see migrations.ts). Older files may carry a value
// nobody checked: it stays in the file without an effect, and commands refuse to write one.
// Rules: docs/production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md. Mirrors `text_paragraph.rs`.
import type { Operation } from "./commands";
import { MAX_COORDINATE, type Component, type Document, type Node, type TextBody } from "./index";

export const TEXT_PARAGRAPH_FEATURE = "text.paragraph.1";
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];
/** Smallest own line height in CSS px. Keeps out CSS multiples such as `1.4`. */
export const MIN_LINE_HEIGHT = 4;

type RawText = { align?: unknown; line_height?: unknown };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Null when `value` may be a `text.align`; `null` is the absent value. */
export function textAlignError(value: unknown): string | null {
  return value === null || TEXT_ALIGNS.includes(value as TextAlign)
    ? null
    : "text.align must be left, center or right";
}

/** Null when `value` may be a `text.line_height`; `null` is the absent value. */
export function textLineHeightError(value: unknown): string | null {
  return value === null || (typeof value === "number" && value >= MIN_LINE_HEIGHT && value <= MAX_COORDINATE)
    ? null
    : `text.line_height must be a number of px from ${MIN_LINE_HEIGHT} to ${MAX_COORDINATE}`;
}

const PARAGRAPH_KEYS = [
  ["align", textAlignError],
  ["line_height", textLineHeightError],
] as const;

/** The alignment the layer is drawn with; undefined: where its text starts. */
export function textAlignOf(body: RawText | null | undefined): TextAlign | undefined {
  const value = body?.align;
  return value != null && textAlignError(value) === null ? (value as TextAlign) : undefined;
}

/** The layer's own line height in px; undefined: the font's own. A text style replaces it. */
export function textLineHeightOf(body: RawText | null | undefined): number | undefined {
  const value = body?.line_height;
  return value != null && textLineHeightError(value) === null ? (value as number) : undefined;
}

/** A copy of `body` with only usable values: no `null` and nothing outside the limits. */
export function usableTextBody<T extends TextBody | null | undefined>(body: T): T {
  if (!isRecord(body)) return body;
  const next = { ...body } as TextBody;
  if (textAlignOf(next) === undefined) delete next.align;
  if (textLineHeightOf(next) === undefined) delete next.line_height;
  return next as T;
}

function usableProperties(properties: Record<string, unknown>): Record<string, unknown> {
  if (propertiesIssue(properties) === null) return properties;
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [
      key,
      isTextKey(key) ? usableTextBody(value as TextBody) : value,
    ]),
  );
}

/** `node` ready to be created again (a copy, a paste): only usable values are left. */
export function withUsableText(node: Node): Node {
  return { ...node, ...(node.text ? { text: usableTextBody(node.text) } : {}), overrides: usableProperties(node.overrides) };
}

/** `component` ready to be created again: only usable values are left. */
export function componentWithUsableText(component: Component): Component {
  return {
    ...component,
    nodes: component.nodes.map(withUsableText),
    ...(component.variants
      ? { variants: component.variants.map((v) => ({ ...v, properties: usableProperties(v.properties) })) }
      : {}),
  };
}

/** Remove `null` (the absent value) in place, so that it is not written to the file. */
export function dropAbsentTextValues(node: Pick<Node, "text">): void {
  if (node.text?.align === null) delete node.text.align;
  if (node.text?.line_height === null) delete node.text.line_height;
}

/** Why `next` must not be written. A value the layer already had is left alone. */
function textIssue(next: unknown, before?: unknown): string | null {
  if (!isRecord(next)) return null;
  for (const [key, check] of PARAGRAPH_KEYS) {
    const value = next[key];
    if (value === undefined || (isRecord(before) && before[key] === value)) continue;
    const issue = check(value);
    if (issue) return issue;
  }
  return null;
}

/** Whether an override or variant key names the whole text body of a layer. */
const isTextKey = (key: string) => /(^|[./])text$/.test(key);
const isParagraphKey = (key: unknown) => typeof key === "string" && /(^|[./])text\.(align|line_height)$/.test(key);

/** Why an instance override or a variant must not carry this text, alignment or line height. */
export function textOverrideIssue(key: string, value: unknown): string | null {
  if (isTextKey(key)) return textIssue(value);
  if (!isParagraphKey(key)) return null;
  return key.endsWith("align") ? textAlignError(value) : textLineHeightError(value);
}

function propertiesIssue(next: unknown, before?: unknown): string | null {
  if (!isRecord(next)) return null;
  for (const [key, value] of Object.entries(next)) {
    const known = isRecord(before) ? before[key] : undefined;
    if (known !== undefined && JSON.stringify(known) === JSON.stringify(value)) continue;
    const issue = textOverrideIssue(key, value);
    if (issue) return issue;
  }
  return null;
}

/** The text and overrides of a layer or a patch, as they may arrive from outside. */
function nodeIssue(next: unknown, before?: Node): string | null {
  if (!isRecord(next)) return null;
  return textIssue(next.text, before?.text) ?? propertiesIssue(next.overrides, before?.overrides);
}

function variantsIssue(next: unknown, before?: Component): string | null {
  return firstIssue(next, (variant) => {
    if (!isRecord(variant)) return null;
    const same = JSON.stringify(variant.combination);
    const known = before?.variants?.find((old) => JSON.stringify(old.combination) === same);
    return propertiesIssue(variant.properties, known?.properties);
  });
}

function firstIssue(items: unknown, check: (item: unknown) => string | null): string | null {
  for (const item of Array.isArray(items) ? items : []) {
    const issue = check(item);
    if (issue) return issue;
  }
  return null;
}

function findNode(document: Document | null, id: string): Node | undefined {
  for (const owner of document ? [...document.manifest.pages, ...document.components] : []) {
    const node = owner.nodes.find((item) => item.id.value === id);
    if (node) return node;
  }
  return undefined;
}

/**
 * Why `operation` must not be applied: it writes an alignment or line height that is not valid.
 * With the document, a value the layer already has may stay. Without it (a proposal that is not
 * bound to a document yet) every value is checked.
 */
export function textOperationIssue(document: Document | null, operation: Operation): string | null {
  switch (operation.kind) {
    case "CreateNode":
      return nodeIssue(operation.node);
    case "UpdateNode": {
      const { text, overrides } = operation.patch;
      return text || overrides ? nodeIssue(operation.patch, findNode(document, operation.id.value)) : null;
    }
    case "SetOverride":
      return textOverrideIssue(operation.key, operation.value);
    case "CreateComponent":
      return (
        firstIssue(operation.component.nodes, (node) => nodeIssue(node)) ??
        variantsIssue(operation.component.variants)
      );
    case "UpdateComponent": {
      const before = document?.components.find((component) => component.id.value === operation.id.value);
      return (
        firstIssue(operation.patch.node_patches, (item) => {
          if (!isRecord(item)) return null;
          const id = isRecord(item.id) ? item.id.value : undefined;
          return nodeIssue(item.patch, before?.nodes.find((node) => node.id.value === id));
        }) ??
        firstIssue(operation.patch.nodes, (item) =>
          isRecord(item) ? nodeIssue(item, before?.nodes.find((node) => node.id.value === (isRecord(item.id) ? item.id.value : undefined))) : null,
        ) ??
        variantsIssue(operation.patch.variants, before)
      );
    }
    default:
      return null;
  }
}

function usedInProperties(properties: unknown): boolean {
  if (!isRecord(properties)) return false;
  return Object.entries(properties).some(
    ([key, value]) => isParagraphKey(key) || (isTextKey(key) && isRecord(value) && usedInText(value)),
  );
}

function usedInText(text: unknown): boolean {
  return isRecord(text) && (textAlignOf(text) !== undefined || textLineHeightOf(text) !== undefined);
}

/** Whether a raw layer needs the feature: its own text or an override on it uses the fields. */
export function nodeUsesTextParagraph(node: Record<string, unknown>): boolean {
  return usedInText(node.text) || usedInProperties(node.overrides);
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesTextParagraph(component: Record<string, unknown>): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  return (
    list(component.variants).some((variant) => isRecord(variant) && usedInProperties(variant.properties)) ||
    list(component.overrides_whitelist).some(isParagraphKey) ||
    list(component.properties).some((property) => isRecord(property) && isParagraphKey(property.target))
  );
}
