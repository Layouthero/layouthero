// Alignment, own line height (`text.paragraph.1`) and letter spacing (`text.spacing.1`) of a text layer.
//
// Storage is the optional `TextBody.align`, `line_height` and `letter_spacing`. `format_version` stays 1
// and a document that uses one declares the feature (see migrations.ts and addedFeatures.ts). Older files may carry a value
// nobody checked: it stays in the file without an effect, and commands refuse to write one.
// Rules: docs/production-plan/proposals/TEXT-ALIGN-AND-LINE-HEIGHT.md. Mirrors `text_paragraph.rs`.
import type { Operation } from "./commands";
import { MAX_COORDINATE, type Component, type Document, type Node, type TextBody } from "./index";
import { TEXT_LAYOUT_KEYS, holdsTextLayout, holdsTextLists, textLayoutValueError } from "./textLayout";
import { listItemsError, listItemsOf } from "./textLists";
import { isChineseLanguage, textLanguageError, type TextLanguage } from "./scriptFonts";

export const TEXT_PARAGRAPH_FEATURE = "text.paragraph.1";
export const TEXT_SPACING_FEATURE = "text.spacing.1";
export const TEXT_ALIGNS = ["left", "center", "right"] as const;
export type TextAlign = (typeof TEXT_ALIGNS)[number];
/** Smallest own line height in CSS px. Keeps out CSS multiples such as `1.4`. */
export const MIN_LINE_HEIGHT = 4;

type RawText = { align?: unknown; line_height?: unknown; letter_spacing?: unknown; language?: unknown };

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

/** Null when `value` may be a `text.letter_spacing`; `null` is the absent value. The limits of a text style. */
export function textLetterSpacingError(value: unknown): string | null {
  return value === null || (typeof value === "number" && Math.abs(value) <= MAX_COORDINATE)
    ? null
    : `text.letter_spacing must be a number of px from -${MAX_COORDINATE} to ${MAX_COORDINATE}`;
}

const PARAGRAPH_KEYS = [
  ["align", textAlignError],
  ["line_height", textLineHeightError],
  ["letter_spacing", textLetterSpacingError],
  ["language", textLanguageError],
  ...TEXT_LAYOUT_KEYS.map((key) => [key, (value: unknown) => textLayoutValueError(key, value)] as const),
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

/** The layer's own letter spacing in px; undefined: none. A text style that states one replaces it. */
export function textLetterSpacingOf(body: RawText | null | undefined): number | undefined {
  const value = body?.letter_spacing;
  return value != null && textLetterSpacingError(value) === null ? (value as number) : undefined;
}

/** The language of the layer's Han, kana and Hangul (`text.cjk.1`); undefined: by its letters, else the document's. */
export function textLanguageOf(body: RawText | null | undefined): TextLanguage | undefined {
  const value = body?.language;
  return value != null && textLanguageError(value) === null ? (value as TextLanguage) : undefined;
}

/** A copy of `body` with only usable values: no `null` and nothing outside the limits. */
export function usableTextBody<T extends TextBody | null | undefined>(body: T): T {
  if (!isRecord(body)) return body;
  const next = { ...body } as TextBody;
  if (textAlignOf(next) === undefined) delete next.align;
  if (textLineHeightOf(next) === undefined) delete next.line_height;
  if (textLetterSpacingOf(next) === undefined) delete next.letter_spacing;
  if (textLanguageOf(next) === undefined) delete next.language;
  for (const key of TEXT_LAYOUT_KEYS) {
    if (next[key] !== undefined && (next[key] === null || textLayoutValueError(key, next[key]) !== null)) delete next[key];
  }
  if (next.list_items !== undefined && listItemsOf(next).length === 0) delete next.list_items;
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
  if (node.text?.letter_spacing === null) delete node.text.letter_spacing;
  if (node.text?.language === null) delete node.text.language;
  for (const key of TEXT_LAYOUT_KEYS) {
    if (node.text?.[key] === null) delete node.text[key];
  }
  const items = node.text?.list_items;
  if (items === null || (Array.isArray(items) && items.length === 0)) delete node.text!.list_items;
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
  const items = next.list_items;
  if (items === undefined || items === null || (Array.isArray(items) && items.length === 0)) return null;
  if (isRecord(before) && JSON.stringify(before.list_items) === JSON.stringify(items)) return null;
  return listItemsError(items, typeof next.characters === "string" ? next.characters : "");
}

/** Whether an override or variant key names the whole text body of a layer. */
const isTextKey = (key: string) => /(^|[./])text$/.test(key);
const isParagraphKey = (key: unknown) => typeof key === "string" && /(^|[./])text\.(align|line_height)$/.test(key);
const isSpacingKey = (key: unknown) => typeof key === "string" && /(^|[./])text\.letter_spacing$/.test(key);

const isLanguageKey = (key: unknown) => typeof key === "string" && /(^|[./])text\.language$/.test(key);

/** Why an instance override or a variant must not carry this text or one of its paragraph values. */
export function textOverrideIssue(key: string, value: unknown): string | null {
  if (isTextKey(key)) return textIssue(value);
  const found = PARAGRAPH_KEYS.find(([name]) => key === `text.${name}` || key.endsWith(`.text.${name}`) || key.endsWith(`/text.${name}`));
  return found ? found[1](value) : null;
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

/** Whether a layer's own text or an override on it has a value that `ownKey` or `usable` finds. */
function layerUses(node: Record<string, unknown>, ownKey: (key: unknown) => boolean, usable: (text: RawText) => boolean): boolean {
  const inText = (text: unknown) => isRecord(text) && usable(text);
  return inText(node.text) || propertiesUse(node.overrides, ownKey, inText);
}

function propertiesUse(properties: unknown, ownKey: (key: unknown) => boolean, inText: (text: unknown) => boolean): boolean {
  if (!isRecord(properties)) return false;
  return Object.entries(properties).some(([key, value]) => ownKey(key) || (isTextKey(key) && inText(value)));
}

/** The same for a component apart from its layers: variants, allowed keys and property targets. */
function componentUses(component: Record<string, unknown>, ownKey: (key: unknown) => boolean, usable: (text: RawText) => boolean): boolean {
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const inText = (text: unknown) => isRecord(text) && usable(text);
  return (
    list(component.variants).some((variant) => isRecord(variant) && propertiesUse(variant.properties, ownKey, inText)) ||
    list(component.overrides_whitelist).some(ownKey) ||
    list(component.properties).some((property) => isRecord(property) && ownKey(property.target))
  );
}

const hasParagraph = (text: RawText) => textAlignOf(text) !== undefined || textLineHeightOf(text) !== undefined;
const hasSpacing = (text: RawText) => textLetterSpacingOf(text) !== undefined;

/** Whether a raw layer needs the feature: its own text or an override on it uses the fields. */
export function nodeUsesTextParagraph(node: Record<string, unknown>): boolean {
  return layerUses(node, isParagraphKey, hasParagraph);
}

/** Whether a raw component needs the feature, apart from its layers. */
export function componentUsesTextParagraph(component: Record<string, unknown>): boolean {
  return componentUses(component, isParagraphKey, hasParagraph);
}

/** `nodeUsesTextParagraph` for `text.spacing.1`. */
export function nodeUsesTextSpacing(node: Record<string, unknown>): boolean {
  return layerUses(node, isSpacingKey, hasSpacing);
}

export function componentUsesTextSpacing(component: Record<string, unknown>): boolean {
  return componentUses(component, isSpacingKey, hasSpacing);
}

const hasLanguage = (text: RawText) => textLanguageOf(text) !== undefined;

/** `nodeUsesTextParagraph` for the language of a text (`text.cjk.1`). */
export function nodeUsesTextLanguage(node: Record<string, unknown>): boolean {
  return layerUses(node, isLanguageKey, hasLanguage);
}

export function componentUsesTextLanguage(component: Record<string, unknown>): boolean {
  return componentUses(component, isLanguageKey, hasLanguage);
}

/** Whether a map of overrides or variant values holds a Chinese language, by its key or in a whole text. */
function chineseIn(properties: unknown): boolean {
  if (!isRecord(properties)) return false;
  return Object.entries(properties).some(([key, value]) => (isLanguageKey(key) && isChineseLanguage(value)) || (isTextKey(key) && isRecord(value) && isChineseLanguage(value.language)));
}

const recordsOf = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);

/** Whether a layer needs `text.cjk.2`: its own text or an override on it is Chinese. */
export function nodeUsesChinese(node: Record<string, unknown>): boolean {
  return (isRecord(node.text) && isChineseLanguage(node.text.language)) || chineseIn(node.overrides);
}

/** The same for a component apart from its layers: variants and the default of a property that sets a language. */
export function componentUsesChinese(component: Record<string, unknown>): boolean {
  return (
    recordsOf(component.variants).some((variant) => chineseIn(variant.properties)) ||
    recordsOf(component.properties).some((property) => isLanguageKey(property.target) && isChineseLanguage(property.default))
  );
}

/** A property of an older kind keeps its values on an instance under its own name, not under the language's key. */
export function valuesOfLanguagePropertiesUseChinese(components: Record<string, unknown>[], nodes: Record<string, unknown>[]): boolean {
  const names = components.flatMap((component) => recordsOf(component.properties).filter((property) => isLanguageKey(property.target)).map((property) => String(property.name)));
  return names.length > 0 && nodes.some((node) => isRecord(node.overrides) && names.some((name) => isChineseLanguage((node.overrides as Record<string, unknown>)[name])));
}

/** `nodeUsesTextParagraph` for `text.paragraph.2`. Its fields have no override keys of their own. */
export function nodeUsesTextLayout(node: Record<string, unknown>): boolean {
  return layerUses(node, () => false, holdsTextLayout);
}

export function componentUsesTextLayout(component: Record<string, unknown>): boolean {
  return componentUses(component, () => false, holdsTextLayout);
}

/** `nodeUsesTextParagraph` for `text.lists.1`. Its fields have no override keys of their own. */
export function nodeUsesTextLists(node: Record<string, unknown>): boolean {
  return layerUses(node, () => false, holdsTextLists);
}

export function componentUsesTextLists(component: Record<string, unknown>): boolean {
  return componentUses(component, () => false, holdsTextLists);
}
