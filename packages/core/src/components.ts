// Reusable component definitions, variant axes/combinations, controlled overrides,
// instance resolution, propagation diagnostics, and dependency graphs (M2-04 / C2-03).
// Framework-independent: no DOM, React, SDK, or network imports.

import { instanceRootOverrides, instanceSizeMode, instanceSizeRel, ownsSide } from "./ownSize";
import { itemTokenIds } from "./surfaceTokens";
import { detachedStylePatch, type StyleField } from "./styles";
import { pointToCopies, validateSurfaceRaw } from "./surface";
import {
  findProperty,
  parseTarget,
  propertyDefinitionsIssue,
  propertyKey,
  propertyTargets,
  propertyValueIssue,
  tokenValueId,
} from "./componentProperties";
import { canonicalJson } from "./index";
import { componentWordsIssue } from "./componentDescription";
import { isRestingValue, ownRuleChoices, siblingsOf } from "./componentSets";
import { componentsInUse, documentInUse, setsForValues } from "./library";
import { contentBySlot, hasSlotIds, slotAddIssue, slotDefinitionIssue, slotIndexOf, slotMarks, slotPlacement, type SlotMarks } from "./slots";
import {
  MAX_COORDINATE,
  MAX_GRID_COLUMNS,
  PINNED_FONT_ID,
  cutId,
  isValidId,
  ValidationError,
  type Alignment,
  type Component,
  type Document,
  type Geometry,
  type Id,
  type Layout,
  type Node,
  type Page,
  type NodeKind,
  type Padding,
  type Paint,
  type TextBody,
  type Token,
} from "./index";
import {
  effectiveArtworkTheme,
  bindingAccepts,
  boundTokenId,
  bindingKindsText,
  isTokenBindingProperty,
  TOKEN_BINDING_PROPERTIES,
  TEXT_BINDING_PROPERTIES,
  parseColorValue,
  parseNonNegativeScalar,
  parseTypographyValue,
  resolveNodeLayout,
  resolveNodePaint,
  resolveNodeCorners,
  resolveNodeRadius,
  resolveNodeTypography,
  resolveToken,
  type ArtworkTheme,
  type TokenBindingProperty,
  type TokenBindings,
  type TypographyValue,
  valueTokenRefs,
} from "./tokens";
import { instanceModes, modesAt, standingIn } from "./modes";
import { boundNode, type ResolvedValues } from "./variables";
import { distributionError, distributionField } from "./distribution";
import { gridTrackFields, gridTracksError } from "./gridTracks";
import { alignContentError, alignContentField } from "./layoutSpace";
import { strokesTakeSpaceField } from "./strokeRoom";
import { reverseError, reverseField, stackingError, stackingField } from "./layoutOrder";
import { combinedOpacity, opacityError } from "./opacity";
import { fittedElement, mergedElement } from "./elements";
import { keptAccessibility, mergedAccessibility } from "./reading";
import { instanceSurface } from "./paintFields";
import { applyInstanceIcon, iconDrawingError, iconRefusal, type IconDrawing } from "./icons";
import { textLayoutOf, type TextLayoutKey } from "./textLayout";
import { textAlignError, textAlignOf, textLanguageOf, textLetterSpacingError, textLetterSpacingOf, textLineHeightError, textLineHeightOf } from "./textParagraph";
import { textLanguageError } from "./scriptFonts";
import { layerLinkError, normalizedLayerLink, type LayerLink } from "./links";
import { interFace, isInter } from "./textWeight";
import { runsOf, textRunsIssue } from "./textRuns";
import { keepListItems, listItemsOf } from "./textLists";
import { projectFace } from "./projectFonts";

export interface VariantAxis {
  name: string;
  values: string[];
  default_value?: string | null;
  /** On an axis of two values: the one that means yes. The instance then shows a switch. */
  switch_on?: string;
}

export interface ComponentVariant {
  combination: Record<string, string>;
  properties: Record<string, unknown>;
}

/** Typed component property with a default value (DS05). */
export type ComponentPropertyType = "boolean" | "text" | "select" | "instance";

export interface ComponentProperty {
  /** Key of the values on instances, when it is not the name: a rename then touches none of them. */
  id?: string;
  name: string;
  type: ComponentPropertyType;
  /** What the component draws; for `instance` the id of a component. */
  default: boolean | string;
  /** Allowed values for `select` properties. */
  options?: string[];
  /** The one layer value an older property writes (e.g. `icon.visible`). A property with an id has `targets`. */
  target?: string;
  /** The layer values it drives: `<layer>.text.characters`, `<layer>.visible` or `<layer>.component`. */
  targets?: string[];
  /** Components listed first when swapping. */
  preferred?: string[];
}

/** Named content slot on a component definition (DS06). */
export interface ComponentSlot {
  name: string;
  /** Template node whose template children act as the fallback example content. */
  node_id: Id;
  /** Node kinds allowed in the slot fill. */
  allowed_kinds: NodeKind[];
  /** Optional allow-list of component ids for kind `instance` fills. */
  allowed_components?: Id[];
  min?: number;
  max?: number;
  /** Marks a slot of release 0.3.5 and is the key of its content; see `slots.ts`. */
  id?: string;
  /** Text for whoever uses the component. */
  description?: string;
  /** Components listed first when adding. */
  preferred?: Id[];
}

export type ComponentDiagnosticCode =
  | "missing_source"
  | "invalid_variant"
  | "invalid_override"
  | "duplicate_variant_combination"
  | "missing_variant_combination"
  | "invalid_slot_fill"
  | "orphaned_override"
  | "component_cycle";

export interface ComponentDiagnostic {
  code: ComponentDiagnosticCode;
  component_id?: Id;
  node_id?: Id;
  key?: string;
  message: string;
}

export interface ComponentUsage {
  component_id: string;
  instance_ids: Id[];
  count_by_page: Record<string, number>;
}

export interface DocumentDependencyGraph {
  components: Record<string, string[]>;
  tokens_to_components: Record<string, string[]>;
  tokens_to_instances: Record<string, string[]>;
}

export interface ResolvedInstanceNode {
  template_node_id: Id;
  node: Node;
  effective_paint: Paint;
  effective_layout: Layout;
  effective_typography: TypographyValue | null;
  effective_radius: number | null;
  overridden_keys: string[];
  variant_applied_keys: string[];
}

export interface ResolvedInstance {
  instance_id: Id;
  component_id: Id | null;
  variant: Record<string, string>;
  /** Effective typed property values (defaults merged with instance overrides). */
  property_values: Record<string, unknown>;
  resolved_nodes: ResolvedInstanceNode[];
  diagnostics: ComponentDiagnostic[];
  overridden_keys: string[];
  inherited_keys: string[];
  token_dependencies: Id[];
}

const VALID_SLOT_KINDS = new Set<string>([
  "frame",
  "group",
  "rect",
  "ellipse",
  "text",
  "image",
  "instance",
]);


/** Validate one typed component property value against its declaration. */
export function validateComponentPropertyValue(
  prop: ComponentProperty,
  value: unknown,
  tokens?: readonly Token[]
): { ok: true } | { ok: false; error: string } {
  const issue = propertyValueIssue(prop, value, tokens);
  return issue ? { ok: false, error: issue } : { ok: true };
}

/** A property by the key of its values: its id, or its name where it has none. */
export function findComponentProperty(
  component: Component,
  key: string
): ComponentProperty | undefined {
  return findProperty(component, key);
}

/** Defaults of the properties, by key. */
export function defaultPropertyValues(component: Component): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const prop of component.properties ?? []) {
    out[propertyKey(prop)] = deepClone(prop.default);
  }
  return out;
}

const ROOT_PROPERTY_NAMES = new Set([
  "paint",
  "visible",
  "name",
  "layout",
  "geometry",
  "typography",
  "radius",
  "opacity",
  "text",
  "text.characters",
  "text.font_size",
  "text.font_id",
  "text.align",
  "text.line_height",
  "text.letter_spacing",
  "text.language",
  ...TOKEN_BINDING_PROPERTIES.map((property) => `token_bindings.${property}`),
  "icon",
  // Own look on an instance (0.3.6): a whole surface list, one blur, a picture or a saved style.
  "surface.fills",
  "surface.strokes",
  "surface.shadows",
  "surface.blur",
  "surface.more_blur",
  "asset_ref",
  "style",
  "effect_style",
  "link",
]);

/** The new keys of 0.3.6, and the existing key each one follows in the allow list. */
const NEW_LOOK_KEYS: ReadonlySet<string> = new Set([
  "surface.fills",
  "surface.strokes",
  "surface.shadows",
  "surface.blur",
  "surface.more_blur",
  "asset_ref",
  "style",
  "effect_style",
]);

/** The existing allow-list key a new key follows, or null when the key is not a new one.
 * The look keys and a saved style are paints, so they follow `paint`; nothing new follows `text.characters`
 * (the text style is `token_bindings.typography`, which exists). */
export function followedByKey(key: string, propName: string): string | null {
  if (!NEW_LOOK_KEYS.has(propName)) return null;
  const prefix = key === propName ? "" : `${key.slice(0, key.length - propName.length - 1)}.`;
  return `${prefix}paint`;
}

/** Whether `key` is in the allow list, directly or through the key a new key follows. */
export function overrideKeyAllowed(component: Component, key: string, propName: string): boolean {
  if (component.overrides_whitelist.includes(key)) return true;
  const followed = followedByKey(key, propName);
  return followed !== null && component.overrides_whitelist.includes(followed);
}

/** The styles a layer may name, as far as validation needs to know them. */
type StyleLike = { id: { value: string }; kind: string };

/** Why a new look key's value does not fit its layer; null when it does. */
function newKeyValueIssue(component: Component, parsed: { targetNodeId: Id; propName: string }, value: unknown, styles?: readonly StyleLike[]): string | null {
  const target = component.nodes.find((n) => n.id.value === parsed.targetNodeId.value);
  if (parsed.propName === "asset_ref") {
    if (value !== null && (typeof value !== "string" || value.length === 0)) return "asset_ref must be a picture id or null";
    if (target && target.kind !== "image") return `asset_ref is for image layers; layer '${target.name}' is not one`;
    return null;
  }
  if (parsed.propName === "style" || parsed.propName === "effect_style") {
    if (value === null) return null;
    if (typeof value !== "string" || value.length === 0) return `${parsed.propName} must be a style id or null`;
    if (styles && !styles.some((style) => style.id.value === value && style.kind === (parsed.propName === "style" ? "appearance" : "effects"))) {
      return `${parsed.propName} names the unknown ${parsed.propName === "style" ? "appearance" : "effect"} style '${value}'`;
    }
    return null;
  }
  return null;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function parsePropertyPath(
  component: Component,
  rawKey: string
): { ok: true; targetNodeId: Id; propName: string } | { ok: false; error: string } {
  const key = rawKey.trim();
  if (key.length === 0) {
    return { ok: false, error: "property key must be non-empty" };
  }
  // layout.out-of-flow.1: anchors are inherited from the component node, never overridden per instance.
  if (key === "placement" || key.endsWith(".placement")) {
    return {
      ok: false,
      error: `placement cannot be overridden on an instance ('${key}'): instances inherit it from the component node`,
    };
  }
  // layout.grid-span.1, layout.grid-place.1: spans and cells are inherited from the component node,
  // never overridden per instance.
  const inherited = ["grid_span", "grid_cell"].find((field) => key === field || key.endsWith(`.${field}`));
  if (inherited) {
    return {
      ok: false,
      error: `${inherited} cannot be overridden on an instance ('${key}'): instances inherit it from the component node`,
    };
  }
  // layout.order.1: drawing order is inherited from the component node, never overridden per instance.
  if (key === "stack_order" || key.endsWith(".stack_order")) {
    return {
      ok: false,
      error: `stack_order cannot be overridden on an instance ('${key}'): instances inherit it from the component node`,
    };
  }
  // layout.item.1: an item's own alignment, room and relative size are inherited from the component node, never overridden per instance.
  if (key === "align_self" || key.endsWith(".align_self") || key === "margin" || key.endsWith(".margin") || key === "keeps_space" || key.endsWith(".keeps_space") || key === "size_rel" || key.endsWith(".size_rel")) {
    const field = key === "margin" || key.endsWith(".margin") ? "margin" : key === "keeps_space" || key.endsWith(".keeps_space") ? "keeps_space" : key === "size_rel" || key.endsWith(".size_rel") ? "size_rel" : "align_self";
    return {
      ok: false,
      error: `${field} cannot be overridden on an instance ('${key}'): instances inherit it from the component node`,
    };
  }
  // layout.width-overrides.1: per-width values come from the component node, never from an instance.
  if (key === "width_overrides" || key.endsWith(".width_overrides")) {
    return {
      ok: false,
      error: `width_overrides cannot be overridden on an instance ('${key}'): instances inherit them from the component node`,
    };
  }
  if (ROOT_PROPERTY_NAMES.has(key)) {
    return { ok: true, targetNodeId: { value: component.root_node_id.value }, propName: key };
  }
  const dotIdx = key.indexOf(".");
  if (dotIdx <= 0) {
    return { ok: false, error: `unsupported property key '${key}'` };
  }
  const prefix = key.slice(0, dotIdx);
  const rest = key.slice(dotIdx + 1);
  if (!ROOT_PROPERTY_NAMES.has(rest)) {
    return { ok: false, error: `unsupported property suffix '${rest}' in '${key}'` };
  }
  const target = component.nodes.find((n) => n.id.value === prefix);
  if (!target) {
    return {
      ok: false,
      error: `property key '${key}' references unknown template node '${prefix}' in component ${component.id.value}`,
    };
  }
  return { ok: true, targetNodeId: { value: target.id.value }, propName: rest };
}

function parsePaintValue(value: unknown): { ok: true; value: Paint } | { ok: false; error: string } {
  if (value === "none") return { ok: true, value: { kind: "none" } };
  if (!isPlainObject(value)) {
    return {
      ok: false,
      error: 'paint must be "none", {solid: {r,g,b,a}}, or {kind: "solid"|"none"}',
    };
  }
  if (value.kind === "none") return { ok: true, value: { kind: "none" } };
  if (value.kind === "solid") {
    const color = parseColorValue({ r: value.r, g: value.g, b: value.b, a: value.a });
    if (!color.ok) return color;
    return {
      ok: true,
      value: {
        kind: "solid",
        r: color.value.r,
        g: color.value.g,
        b: color.value.b,
        a: color.value.a,
      },
    };
  }
  if (isPlainObject(value.solid)) {
    const color = parseColorValue(value.solid);
    if (!color.ok) return color;
    return {
      ok: true,
      value: {
        kind: "solid",
        r: color.value.r,
        g: color.value.g,
        b: color.value.b,
        a: color.value.a,
      },
    };
  }
  return { ok: false, error: "unsupported paint value" };
}

function parseAlignment(raw: unknown): Alignment | null {
  if (raw === "start" || raw === "center" || raw === "end" || raw === "justify") {
    return raw;
  }
  return null;
}

function parsePaddingValue(
  value: unknown
): { ok: true; value: Padding } | { ok: false; error: string } {
  if (!isPlainObject(value)) {
    return { ok: false, error: "padding must be an object" };
  }
  const top = parseNonNegativeScalar(value.top, "padding.top");
  if (!top.ok) return top;
  const right = parseNonNegativeScalar(value.right, "padding.right");
  if (!right.ok) return right;
  const bottom = parseNonNegativeScalar(value.bottom, "padding.bottom");
  if (!bottom.ok) return bottom;
  const left = parseNonNegativeScalar(value.left, "padding.left");
  if (!left.ok) return left;
  return {
    ok: true,
    value: { top: top.value, right: right.value, bottom: bottom.value, left: left.value },
  };
}

function parseColumnsValue(
  value: unknown
): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    return { ok: false, error: "layout.columns must be an integer" };
  }
  if (value < 1 || value > MAX_GRID_COLUMNS) {
    return { ok: false, error: `layout.columns must be 1..=${MAX_GRID_COLUMNS}` };
  }
  return { ok: true, value };
}

/** A gap below zero down to -1000 (`layout.space.1`); a grid refuses it. */
function parseGapScalar(
  value: unknown,
  label: string,
  isGrid: boolean,
): { ok: true; value: number } | { ok: false; error: string } {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return { ok: false, error: `${label} must be a finite number` };
  }
  if (isGrid && value < 0) return { ok: false, error: `${label} cannot be negative in a grid` };
  if (value < -1000) return { ok: false, error: `${label} cannot be below -1000` };
  if (value > MAX_COORDINATE) return { ok: false, error: `${label} exceeds coordinate bound` };
  return { ok: true, value };
}

function layoutFromKind(
  kind: string,
  body: Record<string, unknown>
): { ok: true; value: Layout } | { ok: false; error: string } {
  if (kind === "none") return { ok: true, value: { kind: "none" } };
  if (kind === "row" || kind === "column" || kind === "wrap" || kind === "grid") {
    const gap = parseGapScalar(body.gap, "layout.gap", kind === "grid");
    if (!gap.ok) return gap;
    const padding = parsePaddingValue(body.padding);
    if (!padding.ok) return padding;
    const align = parseAlignment(body.align);
    if (!align) return { ok: false, error: `invalid layout alignment '${String(body.align)}'` };
    const distributionErr = distributionError({ kind, distribute: body.distribute }, "layout");
    if (distributionErr) return { ok: false, error: distributionErr };
    const alignContentErr = alignContentError({ kind, align_content: body.align_content }, "layout");
    if (alignContentErr) return { ok: false, error: alignContentErr };
    const reverseErr = reverseError({ kind, reverse: body.reverse }, "layout");
    if (reverseErr) return { ok: false, error: reverseErr };
    const stackingErr = stackingError({ kind, stacking: body.stacking }, "layout");
    if (stackingErr) return { ok: false, error: stackingErr };
    const baseline = body.baseline === true ? { baseline: true as const } : {};
    const space = strokesTakeSpaceField(body);
    if (kind === "wrap") {
      const rowGap = parseGapScalar(body.row_gap, "layout.row_gap", false);
      if (!rowGap.ok) return rowGap;
      return {
        ok: true,
        value: { kind: "wrap", gap: gap.value, row_gap: rowGap.value, padding: padding.value, align, ...distributionField(body), ...alignContentField(body), ...reverseField(body), ...stackingField(body), ...baseline, ...space },
      };
    }
    if (kind === "grid") {
      const columns = parseColumnsValue(body.columns);
      if (!columns.ok) return columns;
      const rowGap = parseGapScalar(body.row_gap, "layout.row_gap", true);
      if (!rowGap.ok) return rowGap;
      const tracksErr = gridTracksError({ ...body, kind }, "layout");
      if (tracksErr) return { ok: false, error: tracksErr };
      return {
        ok: true,
        value: {
          kind: "grid",
          columns: columns.value,
          gap: gap.value,
          row_gap: rowGap.value,
          padding: padding.value,
          align,
          ...gridTrackFields(body),
          ...stackingField(body),
          ...baseline,
          ...space,
        },
      };
    }
    return { ok: true, value: { kind, gap: gap.value, padding: padding.value, align, ...distributionField(body), ...reverseField(body), ...stackingField(body), ...baseline, ...space } };
  }
  return { ok: false, error: `unsupported layout kind '${kind}'` };
}

function parseLayoutValue(value: unknown): { ok: true; value: Layout } | { ok: false; error: string } {
  if (value === "none") return { ok: true, value: { kind: "none" } };
  if (!isPlainObject(value)) {
    return { ok: false, error: 'layout must be "none" or an object' };
  }
  if (typeof value.kind === "string") {
    return layoutFromKind(value.kind, value);
  }
  for (const kind of ["row", "column", "wrap", "grid"] as const) {
    if (isPlainObject(value[kind])) {
      return layoutFromKind(kind, value[kind] as Record<string, unknown>);
    }
  }
  return { ok: false, error: "unsupported layout representation" };
}

function parseGeometryValue(
  value: unknown
): { ok: true; value: Geometry } | { ok: false; error: string } {
  if (!isPlainObject(value)) return { ok: false, error: "geometry must be an object" };
  const keys = ["x", "y", "width", "height", "rotation"] as const;
  for (const k of keys) {
    const v = value[k];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      return { ok: false, error: `geometry.${k} must be a finite number` };
    }
    if ((k === "width" || k === "height") && v < 0) {
      return { ok: false, error: `geometry.${k} cannot be negative` };
    }
    if (Math.abs(v) > MAX_COORDINATE) {
      return { ok: false, error: `geometry.${k} exceeds coordinate bound` };
    }
  }
  return {
    ok: true,
    value: {
      x: value.x as number,
      y: value.y as number,
      width: value.width as number,
      height: value.height as number,
      rotation: value.rotation as number,
    },
  };
}

/**
 * An alignment or line height that is not valid is ignored: older files may carry one. Commands
 * refuse to write it (`textOverrideIssue`).
 */
function parseTextBodyOverride(
  value: unknown
): { ok: true; value: TextBody } | { ok: false; error: string } {
  if (!isPlainObject(value)) return { ok: false, error: "text override must be an object" };
  if (typeof value.characters !== "string") {
    return { ok: false, error: "text.characters must be a string" };
  }
  if (
    typeof value.font_size !== "number" ||
    !Number.isFinite(value.font_size) ||
    value.font_size <= 0 ||
    value.font_size > MAX_COORDINATE
  ) {
    return { ok: false, error: "text.font_size must be finite and positive" };
  }
  if (typeof value.font_id !== "string" || value.font_id.trim().length === 0) {
    return { ok: false, error: "text.font_id must be a non-empty string" };
  }
  const runsIssue = textRunsIssue(value);
  if (runsIssue) return { ok: false, error: runsIssue };
  const runs = runsOf(value);
  const items = listItemsOf(value);
  return {
    ok: true,
    value: {
      characters: value.characters,
      font_size: value.font_size,
      font_id: value.font_id,
      ...paragraphOf(value),
      ...(items.length > 0 ? { list_items: structuredClone(items) } : {}),
      ...(runs.length > 0 ? { runs: structuredClone(runs) } : {}),
    },
  };
}

type ParagraphKey = "align" | "line_height" | "letter_spacing" | "language" | TextLayoutKey;
const PARAGRAPH_ERRORS = {
  "text.align": textAlignError,
  "text.line_height": textLineHeightError,
  "text.letter_spacing": textLetterSpacingError,
  "text.language": textLanguageError,
} as const;

/** The usable paragraph values of a text body. */
function paragraphOf(body: Record<string, unknown> | null | undefined): Pick<TextBody, ParagraphKey> {
  const align = textAlignOf(body);
  const lineHeight = textLineHeightOf(body);
  const spacing = textLetterSpacingOf(body);
  const language = textLanguageOf(body);
  return {
    ...(align !== undefined ? { align } : {}),
    ...(lineHeight !== undefined ? { line_height: lineHeight } : {}),
    ...(spacing !== undefined ? { letter_spacing: spacing } : {}),
    ...(language !== undefined ? { language } : {}),
    ...textLayoutOf(body),
  };
}

function setParagraphValue(node: Node, key: ParagraphKey, value: unknown): void {
  const body: TextBody = node.text ?? { characters: "", font_size: 16, font_id: PINNED_FONT_ID };
  if (value === null) delete body[key];
  else body[key] = value as never;
  node.text = body;
}

function parseBindingSlot(prop: string): TokenBindingProperty | null {
  const property = prop.startsWith("token_bindings.") ? prop.slice("token_bindings.".length) : "";
  return isTokenBindingProperty(property) ? property : null;
}

function parseTokenBindingOverride(
  prop: string,
  value: unknown,
  tokens: readonly Token[],
  checkTokens: boolean
): { ok: true; tokenId: Id | null } | { ok: false; error: string } {
  if (value === null) return { ok: true, tokenId: null };
  const slot = parseBindingSlot(prop);
  if (!slot) return { ok: false, error: `invalid binding slot '${prop}'` };
  if (!isPlainObject(value) || typeof value.token_id !== "string" || !isValidId(value.token_id)) {
    return { ok: false, error: `${prop} override must be {"token_id": "<id>"} or null` };
  }
  const tokenId: Id = { value: value.token_id };
  if (checkTokens) {
    const token = tokens.find((t) => t.id.value === tokenId.value);
    if (!token) {
      return { ok: false, error: `${prop} references unknown token '${tokenId.value}'` };
    }
    if (!bindingAccepts(slot, token.kind.kind)) {
      return {
        ok: false,
        error: `${prop} requires a ${bindingKindsText(slot)}, got ${token.kind.kind}`,
      };
    }
  }
  return { ok: true, tokenId };
}

/**
 * The variables an override of a value takes over from the component: the layer then has the value of the
 * override. Colour, corner radius and text style overrides already win in their resolvers.
 */
function bindingsReplacedBy(prop: string, value: unknown): TokenBindingProperty[] {
  switch (prop) {
    case "visible":
      return ["visible"];
    case "geometry":
      return ["width", "height"];
    case "text": {
      const given = isPlainObject(value) ? value : {};
      const paragraph = (["line_height", "letter_spacing", "paragraph_spacing", "paragraph_indent"] as const).filter(
        (key) => key in given
      );
      return ["characters", "font_size", "font_family", "font_weight", ...paragraph];
    }
    case "text.characters":
      return ["characters"];
    case "text.font_size":
      return ["font_size"];
    case "text.font_id":
      return ["font_family", "font_weight"];
    case "text.line_height":
      return ["line_height"];
    case "text.letter_spacing":
      return ["letter_spacing"];
    default:
      return [];
  }
}

function dropBindings(node: Node, properties: Iterable<TokenBindingProperty>): void {
  if (!node.token_bindings) return;
  const bindings: TokenBindings = { ...node.token_bindings };
  for (const property of properties) {
    delete bindings[property];
    delete node.overrides[`token_bindings.${property}`];
  }
  // The factor belongs to the color of the variable.
  if (node.token_bindings.fill && !bindings.fill) delete node.fill_color_opacity;
  if (Object.values(bindings).some(Boolean)) node.token_bindings = bindings;
  else delete node.token_bindings;
}

/**
 * What only the list of an instance can say, a color over a variable, a text style and a radius, written into the layer
 * itself, before the list goes: the color and the style stand there already, and the variable they cover goes.
 */
function keepOwnLook(document: Document, node: Node, theme: ArtworkTheme): void {
  const covered: TokenBindingProperty[] = [];
  if (node.overrides.paint !== undefined) covered.push("fill");
  if (node.overrides.typography !== undefined) covered.push("typography");
  if (node.overrides.radius !== undefined) {
    covered.push("radius");
    const corners = resolveNodeCorners(document, node, theme);
    if (corners) node.surface = { ...node.surface, corners };
  }
  if (covered.length > 0) dropBindings(node, covered);
}

const STYLE_COVERS = ["paint", "radius", "surface.fills", "surface.strokes", "surface.shadows", "surface.blur", "surface.more_blur", "surface.corners"];
const EFFECT_STYLE_COVERS = ["surface.shadows", "surface.blur", "surface.more_blur"];

/**
 * An own value is seen. On a field that a saved style of the layer covers, the layer stops naming the style, keeps its
 * present values for the other fields, and shows the own value. A color takes the place of the fills, its own or the
 * style's, which would be drawn over it.
 */
function ownValuesOverStyles(document: Document, layer: Node, own: readonly { propName: string; value: unknown }[]): void {
  const fields: StyleField[] = [];
  if (layer.style && own.some((item) => STYLE_COVERS.includes(item.propName))) fields.push("style");
  if (layer.effect_style && own.some((item) => EFFECT_STYLE_COVERS.includes(item.propName))) fields.push("effect_style");
  if (fields.length > 0) detachForOwnValues(document, layer, own, fields);
  if (own.some((item) => item.propName === "paint") && !own.some((item) => item.propName === "surface.fills") && layer.surface?.fills) {
    delete layer.surface.fills;
    dropEmptySurface(layer);
  }
}

function detachForOwnValues(document: Document, layer: Node, own: readonly { propName: string; value: unknown }[], fields: StyleField[]): void {
  const patch = detachedStylePatch(document, layer, fields);
  if (patch.style === null) delete layer.style;
  if (patch.effect_style === null) delete layer.effect_style;
  if (patch.paint !== undefined) layer.paint = patch.paint;
  if (patch.surface !== undefined) {
    if (patch.surface === null) delete layer.surface;
    else layer.surface = patch.surface;
  }
  if (patch.token_bindings !== undefined) layer.token_bindings = patch.token_bindings;
  if (patch.fill_color_opacity !== undefined) {
    if (patch.fill_color_opacity === null) delete layer.fill_color_opacity;
    else layer.fill_color_opacity = patch.fill_color_opacity;
  }
  for (const item of own) {
    const covered = (fields.includes("style") && STYLE_COVERS.includes(item.propName))
      || (fields.includes("effect_style") && EFFECT_STYLE_COVERS.includes(item.propName));
    if (covered) applyPropertyToNode(layer, item.propName, item.value);
  }
}

const isCopyColor = (layer: Node, propName: string): boolean => layer.kind === "instance" && (propName === "paint" || propName === "token_bindings.fill");

/**
 * Writes values an instance holds as its own into the layer of the component, so that the component then shows what the
 * instance showed: a value wins over the variable of its field and over the saved style that covers it. Says for each
 * value whether the layer took it: a layer of a component has no field for a `radius` or a `typography`, they live only
 * in the list of an instance. The layer's own list of values stays as it was.
 */
export function writeOwnValues(document: Document, layer: Node, values: readonly { propName: string; value: unknown }[]): boolean[] {
  const target = layer as unknown as Record<string, unknown>;
  let next = deepClone(layer);
  const taken = values.map(({ propName, value }) => {
    if (propName === "radius" || propName === "typography") return false;
    // The color of a copy that stands inside is a value it holds: its layer draws nothing of its own.
    if (isCopyColor(layer, propName)) return validatePropertyValue(propName, value, document.tokens).ok;
    const tried = deepClone(next);
    if (!applyPropertyToNode(tried, propName, deepClone(value)).ok) return false;
    next = tried;
    return true;
  });
  const own = values.filter(({ propName }, index) => taken[index] && !isCopyColor(layer, propName));
  for (const [index, { propName, value }] of values.entries()) {
    if (taken[index] && isCopyColor(layer, propName)) layer.overrides = { ...layer.overrides, [propName]: deepClone(value) };
  }
  dropBindings(next, own.flatMap(({ propName, value }): TokenBindingProperty[] => (propName === "paint" ? ["fill"] : bindingsReplacedBy(propName, value))));
  ownValuesOverStyles(document, next, own.filter(({ propName }) => propName !== "style" && propName !== "effect_style"));
  const written = next as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(layer), ...Object.keys(next)])) {
    if (key === "overrides") continue;
    if (written[key] === undefined) delete target[key];
    else target[key] = written[key];
  }
  return taken;
}

/** A text variable on a layer that is not a text has nothing to set. */
function textBindingIssue(component: Component, targetNodeId: Id, prop: string, value: unknown): string | null {
  const property = parseBindingSlot(prop);
  if (value === null || !property || !TEXT_BINDING_PROPERTIES.includes(property)) return null;
  const target = component.nodes.find((n) => n.id.value === targetNodeId.value);
  if (!target || target.kind === "text" || target.kind === "instance") return null;
  return `${prop} is for text layers; layer '${target.name}' is not one`;
}

export function validatePropertyValue(
  prop: string,
  value: unknown,
  tokens: readonly Token[],
  checkTokens = true
): { ok: true } | { ok: false; error: string } {
  switch (prop) {
    case "paint": {
      const res = parsePaintValue(value);
      return res.ok ? { ok: true } : res;
    }
    case "visible":
      return typeof value === "boolean"
        ? { ok: true }
        : { ok: false, error: "visible must be a boolean" };
    case "name":
      return typeof value === "string"
        ? { ok: true }
        : { ok: false, error: "name must be a string" };
    case "layout": {
      const res = parseLayoutValue(value);
      return res.ok ? { ok: true } : res;
    }
    case "geometry": {
      const res = parseGeometryValue(value);
      return res.ok ? { ok: true } : res;
    }
    case "typography": {
      const res = parseTypographyValue(value);
      return res.ok ? { ok: true } : res;
    }
    case "radius": {
      const res = parseNonNegativeScalar(value, "radius");
      return res.ok ? { ok: true } : res;
    }
    case "opacity": {
      const issue = opacityError(value);
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "text": {
      const res = parseTextBodyOverride(value);
      return res.ok ? { ok: true } : res;
    }
    case "link": {
      if (value === null) return { ok: true };
      const issue = layerLinkError(value, "link");
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "text.characters":
      return typeof value === "string"
        ? { ok: true }
        : { ok: false, error: "text.characters must be a string" };
    case "icon": {
      const issue = iconDrawingError(value);
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "surface.fills":
    case "surface.strokes":
    case "surface.shadows": {
      const field = prop.slice("surface.".length);
      const issue = value === null ? null : validateSurfaceRaw({ [field]: value }, "override");
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "surface.blur": {
      const issue = value === null ? null : validateSurfaceRaw({ blur: value }, "override");
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "surface.more_blur": {
      // A first blur is not part of this value; a dummy one lets the surface check do the rest.
      const issue = validateSurfaceRaw({ blur: { kind: "layer", radius: 0 }, more_blur: value }, "override");
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    case "asset_ref":
      return value === null || (typeof value === "string" && value.length > 0)
        ? { ok: true }
        : { ok: false, error: "asset_ref must be a picture id or null" };
    case "style":
    case "effect_style":
      return value === null || (typeof value === "string" && value.length > 0)
        ? { ok: true }
        : { ok: false, error: `${prop} must be a style id or null` };
    case "text.font_size":
      return typeof value === "number" &&
        Number.isFinite(value) &&
        value > 0 &&
        value <= MAX_COORDINATE
        ? { ok: true }
        : { ok: false, error: "text.font_size must be finite and positive" };
    case "text.font_id":
      return typeof value === "string" && value.trim().length > 0
        ? { ok: true }
        : { ok: false, error: "text.font_id must be a non-empty string" };
    case "text.align":
    case "text.line_height":
    case "text.letter_spacing":
    case "text.language": {
      const issue = PARAGRAPH_ERRORS[prop](value);
      return issue ? { ok: false, error: issue } : { ok: true };
    }
    default:
      if (prop.startsWith("token_bindings.")) {
        const res = parseTokenBindingOverride(prop, value, tokens, checkTokens);
        return res.ok ? { ok: true } : res;
      }
      return { ok: false, error: `unsupported property '${prop}'` };
  }
}

/** No surface left: the layer is as it was without one. */
function dropEmptySurface(node: Node): void {
  if (node.surface && Object.keys(node.surface).length === 0) delete node.surface;
}

/** An own look on a text or a picture is drawn only when the layer is marked, as `styled` marks it:
 * a text takes fills, strokes, shadows or a blur; a picture takes fills where it had none under it.
 * An empty list marks nothing. */
function markOnContent(node: Node, prop: string, present: boolean, hadFills: number): void {
  if (!present || !node.surface) return;
  if (node.kind === "text" || (node.kind === "image" && prop === "surface.fills" && hadFills === 0)) {
    node.surface.on_content = true;
  }
}

export function applyPropertyToNode(
  node: Node,
  prop: string,
  value: unknown
): { ok: true } | { ok: false; error: string } {
  switch (prop) {
    case "paint": {
      const res = parsePaintValue(value);
      if (!res.ok) return res;
      node.paint = res.value;
      node.overrides.paint = deepClone(value);
      return { ok: true };
    }
    case "visible": {
      if (typeof value !== "boolean") return { ok: false, error: "visible must be a boolean" };
      node.visible = value;
      return { ok: true };
    }
    case "name": {
      if (typeof value !== "string") return { ok: false, error: "name must be a string" };
      node.name = value;
      return { ok: true };
    }
    case "layout": {
      const res = parseLayoutValue(value);
      if (!res.ok) return res;
      node.layout = res.value;
      return { ok: true };
    }
    case "geometry": {
      const res = parseGeometryValue(value);
      if (!res.ok) return res;
      node.geometry = res.value;
      return { ok: true };
    }
    case "typography": {
      const res = parseTypographyValue(value);
      if (!res.ok) return res;
      node.overrides.typography = deepClone(value);
      return { ok: true };
    }
    case "opacity": {
      const issue = opacityError(value);
      if (issue) return { ok: false, error: issue };
      if (value === null) delete node.opacity;
      else node.opacity = value as number;
      return { ok: true };
    }
    case "radius": {
      const res = parseNonNegativeScalar(value, "radius");
      if (!res.ok) return res;
      node.overrides.radius = value;
      return { ok: true };
    }
    case "text": {
      const res = parseTextBodyOverride(value);
      if (!res.ok) return res;
      // Characters, size and font are replaced; what the value does not say about the paragraph
      // stays as in the component, and `null` clears it.
      const given = value as Record<string, unknown>;
      const inherited = paragraphOf(node.text);
      for (const key of Object.keys(inherited) as ParagraphKey[]) {
        if (given[key] === null) delete inherited[key];
      }
      // The ranges of the component fit the same characters only. An override may bring its own.
      const kept = given.runs === undefined && node.text?.characters === res.value.characters ? node.text.runs : undefined;
      // A list stays a list with other words; the override may bring its own items or take them away.
      const before = node.text;
      const clears = given.list_items === null || (Array.isArray(given.list_items) && given.list_items.length === 0);
      node.text = { ...inherited, ...res.value, ...(kept !== undefined ? { runs: kept } : {}) };
      if (!clears && node.text.list_items === undefined) keepListItems(before, node.text);
      return { ok: true };
    }
    case "link": {
      if (value === null) {
        delete node.link;
        return { ok: true };
      }
      const issue = layerLinkError(value, "link");
      if (issue) return { ok: false, error: issue };
      const link = normalizedLayerLink(value as LayerLink);
      if (link) node.link = link;
      else delete node.link;
      return { ok: true };
    }
    case "icon": {
      const issue = iconRefusal(node) ?? iconDrawingError(value);
      if (issue) return { ok: false, error: issue };
      applyInstanceIcon(node, value as IconDrawing);
      return { ok: true };
    }
    case "surface.fills":
    case "surface.strokes":
    case "surface.shadows": {
      const hadFills = node.surface?.fills?.length ?? 0;
      const surface = (node.surface ??= {});
      const field = prop.slice("surface.".length) as "fills" | "strokes" | "shadows";
      if (value === null) {
        delete surface[field];
        dropEmptySurface(node);
      } else {
        surface[field] = deepClone(value) as never;
        markOnContent(node, prop, Array.isArray(value) && value.length > 0, hadFills);
      }
      return { ok: true };
    }
    case "surface.blur": {
      const surface = (node.surface ??= {});
      if (value === null) {
        delete surface.blur;
        delete surface.more_blur;
        dropEmptySurface(node);
      } else {
        surface.blur = deepClone(value) as never;
        markOnContent(node, prop, true, 0);
      }
      return { ok: true };
    }
    case "surface.more_blur": {
      const surface = (node.surface ??= {});
      if (value === null || surface.blur == null) {
        delete surface.more_blur;
        dropEmptySurface(node);
      } else {
        surface.more_blur = deepClone(value) as never;
        markOnContent(node, prop, Array.isArray(value) && value.length > 0, 0);
      }
      return { ok: true };
    }
    case "asset_ref": {
      node.asset_ref = value as string | null;
      return { ok: true };
    }
    case "style":
    case "effect_style": {
      if (value !== null) {
        const surface = (node.surface ??= {});
        // What the style covers stops counting here; the style draws it from now on.
        if (prop === "style") {
          delete surface.fills;
          delete surface.strokes;
        }
        delete surface.shadows;
        delete surface.blur;
        delete surface.more_blur;
        dropEmptySurface(node);
        node[prop] = value as string;
      } else delete node[prop];
      return { ok: true };
    }
    case "text.align":
    case "text.line_height":
    case "text.letter_spacing":
    case "text.language": {
      const issue = PARAGRAPH_ERRORS[prop](value);
      if (issue) return { ok: false, error: issue };
      setParagraphValue(node, prop.slice("text.".length) as ParagraphKey, value);
      return { ok: true };
    }
    case "text.characters": {
      if (typeof value !== "string") return { ok: false, error: "text.characters must be a string" };
      node.text = node.text ?? {
        characters: "",
        font_size: 16,
        font_id: PINNED_FONT_ID,
      };
      // Other characters: the ranges of the component may not fit them. Its list stays.
      const before = { ...node.text };
      if (node.text.characters !== value) delete node.text.runs;
      node.text.characters = value;
      delete node.text.list_items;
      keepListItems(before, node.text);
      return { ok: true };
    }
    case "text.font_size": {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        value <= 0 ||
        value > MAX_COORDINATE
      ) {
        return { ok: false, error: "text.font_size must be finite and positive" };
      }
      node.text = node.text ?? {
        characters: "",
        font_size: value,
        font_id: PINNED_FONT_ID,
      };
      node.text.font_size = value;
      return { ok: true };
    }
    case "text.font_id": {
      if (typeof value !== "string" || value.trim().length === 0) {
        return { ok: false, error: "text.font_id must be a non-empty string" };
      }
      node.text = node.text ?? {
        characters: "",
        font_size: 16,
        font_id: value,
      };
      node.text.font_id = value;
      return { ok: true };
    }
    default: {
      if (prop.startsWith("token_bindings.")) {
        const slot = parseBindingSlot(prop);
        if (!slot) return { ok: false, error: `invalid binding slot '${prop}'` };
        const parsed = parseTokenBindingOverride(prop, value, [], false);
        if (!parsed.ok) return parsed;
        const bindings: TokenBindings = { ...(node.token_bindings ?? {}) };
        if (parsed.tokenId === null) {
          delete bindings[slot];
        } else {
          bindings[slot] = parsed.tokenId;
        }
        if (!Object.values(bindings).some(Boolean)) {
          delete node.token_bindings;
        } else {
          node.token_bindings = bindings;
        }
        if (value === null) {
          delete node.overrides[prop];
        } else {
          node.overrides[prop] = deepClone(value);
        }
        return { ok: true };
      }
      return { ok: false, error: `unsupported property '${prop}'` };
    }
  }
}

/** The entries in the order the engine takes them, by key; later ones win where two set the same thing. */
function byKey(values: Record<string, unknown>): Array<[string, unknown]> {
  return Object.entries(values).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

export function canonicalCombinationKey(combo: Record<string, string>): string {
  const keys = Object.keys(combo).sort();
  return JSON.stringify(keys.map((k) => [k, combo[k]]));
}

export function validateComponentDefinition(
  component: Component,
  tokens: readonly Token[]
): { ok: true } | { ok: false; message: string } {
  if (component.name.trim().length === 0) {
    return { ok: false, message: `component ${component.id.value} name must be non-empty` };
  }
  if (component.group !== undefined && component.group !== null && component.group.trim().length === 0) {
    return {
      ok: false,
      message: `component ${component.id.value} group cannot be blank when provided`,
    };
  }
  const words = componentWordsIssue(component);
  if (words) return { ok: false, message: `component ${component.id.value} ${words}` };
  for (const key of component.overrides_whitelist) {
    const p = parsePropertyPath(component, key);
    if (!p.ok) return { ok: false, message: `whitelist: ${p.error}` };
  }
  for (const key of component.locked_overrides ?? []) {
    const p = parsePropertyPath(component, key);
    if (!p.ok) return { ok: false, message: `locked_overrides: ${p.error}` };
  }

  if (component.slots != null) {
    const seenSlots = new Set<string>();
    for (let si = 0; si < component.slots.length; si += 1) {
      const slot = component.slots[si]!;
      if (typeof slot.name !== "string" || slot.name.trim().length === 0) {
        return {
          ok: false,
          message: `component ${component.id.value} slots[${si}] name must be non-empty`,
        };
      }
      if (seenSlots.has(slot.name)) {
        return {
          ok: false,
          message: `component ${component.id.value} has duplicate slot '${slot.name}'`,
        };
      }
      seenSlots.add(slot.name);
      if (!component.nodes.some((n) => n.id.value === slot.node_id?.value)) {
        return {
          ok: false,
          message: `component ${component.id.value} slot '${slot.name}' references unknown host node '${String(slot.node_id?.value)}'`,
        };
      }
      if (!Array.isArray(slot.allowed_kinds) || slot.allowed_kinds.length === 0) {
        return {
          ok: false,
          message: `component ${component.id.value} slot '${slot.name}' must allow at least one node kind`,
        };
      }
      for (const kind of slot.allowed_kinds) {
        if (!VALID_SLOT_KINDS.has(kind)) {
          return {
            ok: false,
            message: `component ${component.id.value} slot '${slot.name}' has invalid kind '${String(kind)}'`,
          };
        }
      }
      if (slot.allowed_components !== undefined) {
        for (const cid of slot.allowed_components) {
          if (!cid || typeof cid.value !== "string" || !isValidId(cid.value)) {
            return {
              ok: false,
              message: `component ${component.id.value} slot '${slot.name}' has invalid allowed_components id`,
            };
          }
        }
      }
      for (const bound of ["min", "max"] as const) {
        const v = slot[bound];
        if (v !== undefined && (!Number.isInteger(v) || v < 0)) {
          return {
            ok: false,
            message: `component ${component.id.value} slot '${slot.name}' ${bound} must be a non-negative integer`,
          };
        }
      }
      if (slot.min !== undefined && slot.max !== undefined && slot.min > slot.max) {
        return {
          ok: false,
          message: `component ${component.id.value} slot '${slot.name}' min cannot exceed max`,
        };
      }
    }
    const slotIssue = slotDefinitionIssue(component);
    if (slotIssue) return { ok: false, message: slotIssue };
  }

  const propertyIssue = propertyDefinitionsIssue(component);
  if (propertyIssue) return { ok: false, message: `component ${component.id.value} ${propertyIssue}` };
  for (const prop of component.properties ?? []) {
    if (prop.target === undefined) continue;
    if (typeof prop.target !== "string") {
      return { ok: false, message: `component ${component.id.value} property '${prop.name}' target must be a string` };
    }
    const target = parsePropertyPath(component, prop.target);
    if (!target.ok) {
      return { ok: false, message: `component ${component.id.value} property '${prop.name}' target: ${target.error}` };
    }
  }

  const axisMap = new Map<string, VariantAxis>();
  if (component.variant_axes) {
    for (const axis of component.variant_axes) {
      if (axis.name.trim().length === 0) {
        return {
          ok: false,
          message: `component ${component.id.value} has an empty variant axis name`,
        };
      }
      if (axisMap.has(axis.name)) {
        return {
          ok: false,
          message: `component ${component.id.value} has duplicate variant axis '${axis.name}'`,
        };
      }
      axisMap.set(axis.name, axis);
      if (axis.values.length === 0) {
        return {
          ok: false,
          message: `component ${component.id.value} axis '${axis.name}' must have at least one value`,
        };
      }
      const seenVals = new Set<string>();
      for (const val of axis.values) {
        if (val.trim().length === 0) {
          return {
            ok: false,
            message: `component ${component.id.value} axis '${axis.name}' has blank value`,
          };
        }
        if (seenVals.has(val)) {
          return {
            ok: false,
            message: `component ${component.id.value} axis '${axis.name}' has duplicate value '${val}'`,
          };
        }
        seenVals.add(val);
      }
      if (
        axis.default_value !== undefined &&
        axis.default_value !== null &&
        !seenVals.has(axis.default_value)
      ) {
        return {
          ok: false,
          message: `component ${component.id.value} axis '${axis.name}' default_value '${axis.default_value}' is not in values`,
        };
      }
    }
  }

  if (component.variants) {
    const seenCombos = new Set<string>();
    for (let vi = 0; vi < component.variants.length; vi += 1) {
      const variant = component.variants[vi]!;
      for (const [axisName, axisVal] of Object.entries(variant.combination)) {
        const axis = axisMap.get(axisName);
        if (!axis) {
          return {
            ok: false,
            message: `component ${component.id.value} variants[${vi}] references unknown axis '${axisName}'`,
          };
        }
        if (!axis.values.includes(axisVal)) {
          return {
            ok: false,
            message: `component ${component.id.value} variants[${vi}] has invalid value '${axisVal}' for axis '${axisName}'`,
          };
        }
      }
      const key = canonicalCombinationKey(variant.combination);
      if (seenCombos.has(key)) {
        return {
          ok: false,
          message: `component ${component.id.value} has duplicate variant combination at index ${vi}`,
        };
      }
      seenCombos.add(key);

      for (const [propKey, propVal] of Object.entries(variant.properties)) {
        const parsed = parsePropertyPath(component, propKey);
        if (!parsed.ok) {
          return {
            ok: false,
            message: `component ${component.id.value} variants[${vi}].properties: ${parsed.error}`,
          };
        }
        const validVal = validatePropertyValue(parsed.propName, propVal, tokens, true);
        if (!validVal.ok) {
          return {
            ok: false,
            message: `component ${component.id.value} variants[${vi}].properties['${propKey}']: ${validVal.error}`,
          };
        }
      }
    }
  }

  return { ok: true };
}

export interface ComponentDependencyEdge {
  from: Id;
  to: Id;
  via: "template_instance" | "slot_allowed" | "swap";
  node_id?: Id;
  slot_name?: string;
}

export interface ComponentCycle {
  chain: Id[];
  edges: ComponentDependencyEdge[];
  message: string;
}

/** Direct component-level dependency edges: nested template instances and slot allow-lists. */
export function componentDependencyEdges(
  components: readonly Component[]
): ComponentDependencyEdge[] {
  const componentIds = new Set(components.map((c) => c.id.value));
  const edges: ComponentDependencyEdge[] = [];
  for (const component of components) {
    for (const node of component.nodes) {
      if (node.kind === "instance" && node.component_ref) {
        if (componentIds.has(node.component_ref.value)) {
          edges.push({
            from: { value: component.id.value },
            to: { value: node.component_ref.value },
            via: "template_instance",
            node_id: { value: node.id.value },
          });
        }
      }
    }
    // A value on a layer of the component puts another component inside it.
    for (const node of component.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      for (const { componentId } of swapValues(node.component_ref.value, node.overrides, components)) {
        if (componentIds.has(componentId)) {
          edges.push({ from: { value: component.id.value }, to: { value: componentId }, via: "swap", node_id: { value: node.id.value } });
        }
      }
    }
    for (const slot of component.slots ?? []) {
      for (const allowed of slot.allowed_components ?? []) {
        if (componentIds.has(allowed.value)) {
          edges.push({
            from: { value: component.id.value },
            to: { value: allowed.value },
            via: "slot_allowed",
            slot_name: slot.name,
          });
        }
      }
    }
  }
  return edges;
}

function describeEdge(edge: ComponentDependencyEdge): string {
  if (edge.via === "slot_allowed") {
    return `${edge.from.value} -[slot '${edge.slot_name ?? ""}' allowed_components]-> ${edge.to.value}`;
  }
  const how = edge.via === "swap" ? "swapped into" : "nested instance";
  return `${edge.from.value} -[${how} ${edge.node_id?.value ?? ""}]-> ${edge.to.value}`;
}

/** Find all dependency cycles between components (including cycles through slots). */
export function detectComponentCycles(components: readonly Component[]): ComponentCycle[] {
  const edges = componentDependencyEdges(components);
  const adjacency = new Map<string, ComponentDependencyEdge[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.from.value) ?? [];
    list.push(edge);
    adjacency.set(edge.from.value, list);
  }
  const cycles: ComponentCycle[] = [];
  const seenCycleKeys = new Set<string>();
  const state = new Map<string, "visiting" | "done">();

  const dfs = (
    nodeId: string,
    pathNodes: string[],
    pathEdges: ComponentDependencyEdge[]
  ): void => {
    state.set(nodeId, "visiting");
    pathNodes.push(nodeId);
    for (const edge of adjacency.get(nodeId) ?? []) {
      const next = edge.to.value;
      const nextState = state.get(next);
      if (nextState === "visiting") {
        const startIdx = pathNodes.indexOf(next);
        const cycleNodes = pathNodes.slice(startIdx);
        const cycleEdges = [...pathEdges.slice(startIdx), edge];
        const rotated = [...cycleNodes, next];
        const key = [...new Set(cycleNodes)].sort().join("|") + `:${cycleEdges.map(describeEdge).join(";")}`;
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          const message = `component cycle: ${rotated.join(" -> ")} (edges: ${cycleEdges
            .map(describeEdge)
            .join("; ")})`;
          cycles.push({
            chain: rotated.map((id) => ({ value: id })),
            edges: cycleEdges,
            message,
          });
        }
      } else if (nextState === undefined) {
        pathEdges.push(edge);
        dfs(next, pathNodes, pathEdges);
        pathEdges.pop();
      }
    }
    pathNodes.pop();
    state.set(nodeId, "done");
  };

  for (const component of components) {
    if (state.get(component.id.value) === undefined) {
      dfs(component.id.value, [], []);
    }
  }
  return cycles;
}

export function validateComponents(
  components: readonly Component[],
  tokens: readonly Token[]
): { ok: true } | { ok: false; message: string; cycle?: ComponentCycle } {
  for (const component of components) {
    const res = validateComponentDefinition(component, tokens);
    if (!res.ok) return res;
  }
  const cycles = detectComponentCycles(components);
  if (cycles.length > 0) {
    return { ok: false, message: cycles[0]!.message, cycle: cycles[0] };
  }
  return { ok: true };
}

export const componentById = (components: readonly Component[], id: string | undefined): Component | undefined =>
  components.find((c) => c.id.value === id);

/** The property of `owner` that swaps the nested layer `layerId`. */
export function swapPropertyOf(owner: Component, layerId: string): ComponentProperty | undefined {
  return (owner.properties ?? []).find(
    (prop) => prop.type === "instance" && propertyTargets(prop).includes(`${layerId}.component`)
  );
}

/** The component a nested layer of `owner` is, given the values of the instance around it. */
export function chosenComponentId(
  owner: Component,
  layer: Node,
  values: Record<string, unknown>,
  components: readonly Component[]
): string | undefined {
  const swap = swapPropertyOf(owner, layer.id.value);
  const given = swap ? values[propertyKey(swap)] : undefined;
  return typeof given === "string" && componentById(components, given) ? given : layer.component_ref?.value;
}

/** The values a nested layer has: its own, with those the instance around it gives it by path on top. */
export function levelValues(layer: Node, values: Record<string, unknown>): Record<string, unknown> {
  const out = { ...layer.overrides };
  const prefix = `${layer.id.value}/`;
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith(prefix)) out[key.slice(prefix.length)] = value;
  }
  return out;
}

/** Every swap value among `values`, those for nested layers included, with the components on the way to it. */
export function swapValues(
  componentId: string,
  values: Record<string, unknown>,
  components: readonly Component[]
): Array<{ componentId: string; chain: string[]; key: string }> {
  const out: Array<{ componentId: string; chain: string[]; key: string }> = [];
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string") continue;
    let owner = componentById(components, componentId);
    const segments = key.split("/");
    const chain = [componentId];
    let level = values;
    for (const segment of segments.slice(0, -1)) {
      const layer = owner?.nodes.find((n) => n.id.value === segment);
      if (!owner || !layer) break;
      const next = chosenComponentId(owner, layer, level, components);
      level = levelValues(layer, level);
      owner = componentById(components, next);
      if (next) chain.push(next);
    }
    const last = segments[segments.length - 1]!;
    if (owner && findProperty(owner, last)?.type === "instance") out.push({ componentId: value, chain, key });
  }
  return out;
}

/** The component that stands at the end of a way of nested layers, given the values of the outermost instance. */
export function componentAtPath(
  owner: Component,
  path: readonly string[],
  components: readonly Component[],
  values: Record<string, unknown>
): Component | null {
  let current = owner;
  let level = values;
  for (const segment of path) {
    const node = current.nodes.find((n) => n.id.value === segment);
    if (!node || node.kind !== "instance") return null;
    const next = componentById(components, chosenComponentId(current, node, level, components));
    if (!next) return null;
    level = levelValues(node, level);
    current = next;
  }
  return current;
}

/**
 * A swap value of a page instance may not be a component that already is around the place it goes to, or contains
 * one of those: that would have no end.
 */
export function swapCycleIssue(
  componentId: string,
  values: Record<string, unknown>,
  components: readonly Component[]
): string | null {
  const swaps = swapValues(componentId, values, components);
  if (swaps.length === 0) return null;
  const edges = componentDependencyEdges(components);
  for (const swap of swaps) {
    const seen = new Set<string>();
    const pending: string[][] = [[swap.componentId]];
    while (pending.length > 0) {
      const path = pending.pop()!;
      const at = path[path.length - 1]!;
      if (swap.chain.includes(at)) {
        const name = (id: string) => componentById(components, id)?.name ?? id;
        return `'${swap.key}' would put ${name(swap.componentId)} inside itself: ${[...swap.chain, ...path].map(name).join(" -> ")}`;
      }
      if (seen.has(at)) continue;
      seen.add(at);
      for (const edge of edges) if (edge.from.value === at) pending.push([...path, edge.to.value]);
    }
  }
  return null;
}

type Follow = Partial<Pick<Node, "geometry" | "size_mode" | "min" | "max">>;

function pair<T>(own: readonly [T, T], before: readonly [T, T], after: readonly [T, T]): [T, T] | null {
  const next: [T, T] = [own[0] === before[0] ? after[0] : own[0], own[1] === before[1] ? after[1] : own[1]];
  return next[0] === own[0] && next[1] === own[1] ? null : next;
}

/** What a layer that was as large as the root `before` takes from the root `after`. */
export function followed(layer: Node, before: Node, after: Node): Follow {
  // A side that is the instance's own keeps its size and its mode; its limits are still the component's.
  const kept = <T,>(next: [T, T] | null, own: readonly [T, T]): [T, T] | null => {
    if (!next) return null;
    const out: [T, T] = [ownsSide(layer, 0) ? own[0] : next[0], ownsSide(layer, 1) ? own[1] : next[1]];
    return out[0] === own[0] && out[1] === own[1] ? null : out;
  };
  const ownGeometry = [layer.geometry.width, layer.geometry.height] as const;
  const size = kept(
    pair(ownGeometry, [before.geometry.width, before.geometry.height], [after.geometry.width, after.geometry.height]),
    ownGeometry
  );
  const mode = kept(pair(layer.size_mode, before.size_mode, after.size_mode), layer.size_mode);
  const min = pair(layer.min, before.min, after.min);
  const max = pair(layer.max, before.max, after.max);
  return {
    ...(size ? { geometry: { ...layer.geometry, width: size[0], height: size[1] } } : {}),
    ...(mode ? { size_mode: mode } : {}),
    ...(min ? { min } : {}),
    ...(max ? { max } : {}),
  };
}

/** Makes the nested layer `layer` one of `next`: the size of the component it was, and the choices that fit. */
export function swapLayer(layer: Node, next: Component, components: readonly Component[]): void {
  const before = componentById(components, layer.component_ref?.value);
  const rootOf = (component: Component | undefined) => component?.nodes.find((n) => n.id.value === component.root_node_id.value);
  const [oldRoot, newRoot] = [rootOf(before), rootOf(next)];
  if (oldRoot && newRoot) Object.assign(layer, deepClone(followed(layer, oldRoot, newRoot)));
  layer.component_ref = { value: next.id.value };
  if (layer.variant) {
    const axes = next.variant_axes ?? [];
    const kept = Object.fromEntries(
      Object.entries(layer.variant).filter(([name, value]) => axes.some((axis) => axis.name === name && axis.values.includes(value)))
    );
    const valid = validateVariantSelection(next, kept);
    if (valid.ok && Object.keys(kept).length > 0) layer.variant = kept;
    else delete layer.variant;
  }
}

/**
 * The values a nested layer of `owner` has on the component chosen for it: those of the layer, with those the outer
 * instance gives by path on top (`accepted` of them). On another component than the layer's own, a value stays
 * where it fits, one of a property with the same name and kind moves to that property, and the rest waits.
 */
export function nestedValues(
  owner: Component,
  templateId: string,
  chosen: string | undefined,
  outer: Record<string, unknown>,
  accepted: readonly string[],
  tokens: readonly Token[],
  components: readonly Component[],
  placed?: Node
): Record<string, unknown> {
  const layer = owner.nodes.find((n) => n.id.value === templateId);
  const values = deepClone(layer?.overrides ?? {});
  const swappable = swapPropertyOf(owner, templateId) !== undefined;
  const prefix = `${templateId}/`;
  const shown = componentById(components, chosen ?? layer?.component_ref?.value);
  // The main layer has two spellings, and a value given later must not lose to the other one.
  const set = (key: string, value: unknown) => {
    const root = `${shown?.root_node_id.value}.`;
    const bare = key.startsWith(root) ? key.slice(root.length) : key;
    if (bare === "paint" || bare === "token_bindings.fill") {
      delete values[bare];
      delete values[root + bare];
    }
    values[key] = deepClone(value);
  };
  // A color the outer copy gives the nested copy itself is the color of its main layer, where its component lets a
  // copy say one. A color stored on the layer and never changed stays without effect, as it always was.
  if (placed && layer && shown) {
    const give = (key: string, value: unknown) => {
      if (validateOverrideEntry(shown, key, value, tokens, components, values).ok) set(key, value);
    };
    const said = (suffix: string) => accepted.includes(`${templateId}.${suffix}`) && outer[`${templateId}.${suffix}`] !== undefined;
    if (placed.paint.kind !== "none" && (said("paint") || canonicalJson(placed.paint) !== canonicalJson(layer.paint))) give("paint", placed.paint);
    const fill = placed.token_bindings?.fill?.value;
    if (fill && (said("token_bindings.fill") || fill !== layer.token_bindings?.fill?.value)) give("token_bindings.fill", fill);
  }
  for (const [key, value] of Object.entries(outer)) {
    if (key.startsWith(prefix) && (swappable || accepted.includes(key))) set(key.slice(prefix.length), value);
  }
  const own = componentById(components, layer?.component_ref?.value);
  const other = componentById(components, chosen);
  if (!swappable || !other) return values;
  const fits = (key: string, value: unknown) => validateOverrideEntry(other, key, value, tokens, components, values).ok;
  const out: Record<string, unknown> = {};
  const moved: Array<[string, unknown]> = [];
  for (const [key, value] of Object.entries(values)) {
    if (fits(key, value)) {
      out[key] = value;
      continue;
    }
    const from = own && findProperty(own, key);
    const to = from && (other.properties ?? []).find((prop) => prop.name === from.name && prop.type === from.type);
    if (to) moved.push([propertyKey(to), value]);
  }
  for (const [key, value] of moved) if (!(key in out) && fits(key, value)) out[key] = value;
  return out;
}

export type NestedOverridePathResolution =
  | {
      ok: true;
      chain: Id[];
      targetComponent: Component;
      finalKey: string;
    }
  | { ok: false; orphaned: boolean; error: string; chain: Id[]; resting?: boolean };

/**
 * Resolve a nested override key such as `card-btn-2/label` or
 * `outer/inner/btn-label.text.characters` using stable template node IDs only. `values` are those of the instance:
 * they say which component a swapped layer is. A key that fits another choice of such a layer is `resting`.
 */
export function resolveNestedOverridePath(
  component: Component,
  key: string,
  components: readonly Component[],
  values: Record<string, unknown> = {}
): NestedOverridePathResolution {
  const segments = key.split("/");
  if (segments.some((s) => s.trim().length === 0)) {
    return {
      ok: false,
      orphaned: false,
      error: `nested override '${key}' has an empty path segment`,
      chain: [],
    };
  }
  let current = component;
  let level = values;
  let swappable = false;
  const chain: Id[] = [];
  const failure = (orphaned: boolean, error: string): NestedOverridePathResolution => ({
    ok: false,
    orphaned,
    error,
    chain,
    ...(swappable ? { resting: true } : {}),
  });
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]!;
    const node = current.nodes.find((n) => n.id.value === seg);
    const chainText = [...chain.map((c) => c.value), seg].join(" -> ");
    if (!node) {
      return failure(true, `nested override '${key}' path segment '${seg}' not found in component ${current.id.value} (chain: ${chainText})`);
    }
    if (node.kind !== "instance" || !node.component_ref) {
      return failure(true, `nested override '${key}' path segment '${seg}' is not an instance with a component source in component ${current.id.value} (chain: ${chainText})`);
    }
    swappable ||= swapPropertyOf(current, seg) !== undefined;
    const chosen = chosenComponentId(current, node, level, components);
    const next = componentById(components, chosen);
    if (!next) {
      return failure(true, `nested override '${key}' path segment '${seg}' references missing component ${chosen} (chain: ${chainText})`);
    }
    level = levelValues(node, level);
    chain.push({ value: node.id.value });
    current = next;
  }
  const finalKey = segments[segments.length - 1]!;
  if (findComponentProperty(current, finalKey)) {
    return { ok: true, chain, targetComponent: current, finalKey };
  }
  const parsed = parsePropertyPath(current, finalKey);
  if (!parsed.ok) return failure(true, `nested override '${key}': ${parsed.error}`);
  if (overrideKeyAllowed(current, finalKey, parsed.propName)) {
    return { ok: true, chain, targetComponent: current, finalKey };
  }
  return failure(
    false,
    `nested override '${key}' final key '${finalKey}' is not in component ${current.name} (${current.id.value}) overrides_whitelist or properties`
  );
}

/** A value of a property; a swap also needs a component that is there. */
function declaredValue(
  declared: ComponentProperty,
  value: unknown,
  tokens: readonly Token[],
  components: readonly Component[] | undefined
): { ok: true } | { ok: false; error: string } {
  const valid = validateComponentPropertyValue(declared, value, tokens);
  if (valid.ok && declared.type === "instance" && components && !componentById(components, value as string)) {
    return { ok: false, error: `property '${declared.name}' names component '${String(value)}', which is not there` };
  }
  return valid;
}

export function validateOverrideEntry(
  component: Component,
  key: string,
  value: unknown,
  tokens: readonly Token[],
  components?: readonly Component[],
  values?: Record<string, unknown>,
  styles?: readonly StyleLike[]
): { ok: true } | { ok: false; error: string } {
  if (key.includes("/")) {
    if (!components) {
      return {
        ok: false,
        error: `nested override '${key}' requires document components for validation`,
      };
    }
    const nested = resolveNestedOverridePath(component, key, components, values);
    if (!nested.ok) return { ok: false, error: nested.error };
    const declared = findComponentProperty(nested.targetComponent, nested.finalKey);
    if (declared) return declaredValue(declared, value, tokens, components);
    const parsed = parsePropertyPath(nested.targetComponent, nested.finalKey);
    if (!parsed.ok) return parsed;
    if (!overrideKeyAllowed(nested.targetComponent, nested.finalKey, parsed.propName)) {
      return {
        ok: false,
        error: `override key '${nested.finalKey}' is not in component ${nested.targetComponent.name} (${nested.targetComponent.id.value}) overrides_whitelist`,
      };
    }
    const issue = textBindingIssue(nested.targetComponent, parsed.targetNodeId, parsed.propName, value)
      ?? newKeyValueIssue(nested.targetComponent, parsed, value, styles);
    if (issue) return { ok: false, error: issue };
    return validatePropertyValue(parsed.propName, value, tokens, true);
  }
  // Say why, instead of "not in the whitelist": the key can never be whitelisted.
  if (key === "grid_span" || key.endsWith(".grid_span") || key === "align_self" || key.endsWith(".align_self") || key === "margin" || key.endsWith(".margin") || key === "keeps_space" || key.endsWith(".keeps_space") || key === "size_rel" || key.endsWith(".size_rel") || key === "grid_cell" || key.endsWith(".grid_cell") || key === "stack_order" || key.endsWith(".stack_order") || key === "width_overrides" || key.endsWith(".width_overrides")) {
    const parsed = parsePropertyPath(component, key);
    if (!parsed.ok) return parsed;
  }
  const declared = findComponentProperty(component, key);
  if (declared) return declaredValue(declared, value, tokens, components);
  const parsed = parsePropertyPath(component, key);
  if (!parsed.ok) return parsed;
  if (!overrideKeyAllowed(component, key, parsed.propName)) {
    return {
      ok: false,
      error: `override key '${key}' is not in component ${component.name} (${component.id.value}) overrides_whitelist`,
    };
  }
  if (parsed.propName === "icon") {
    const target = component.nodes.find((node) => node.id.value === parsed.targetNodeId.value);
    const refused = target ? iconRefusal(target) : "the layer is not an icon";
    if (refused) return { ok: false, error: refused };
  }
  const issue = textBindingIssue(component, parsed.targetNodeId, parsed.propName, value)
    ?? newKeyValueIssue(component, parsed, value, styles);
  if (issue) return { ok: false, error: issue };
  return validatePropertyValue(parsed.propName, value, tokens, true);
}

export function defaultVariantMap(component: Component): Record<string, string> {
  const out: Record<string, string> = {};
  for (const axis of component.variant_axes ?? []) {
    if (axis.default_value !== undefined && axis.default_value !== null) {
      out[axis.name] = axis.default_value;
    } else if (axis.values.length > 0) {
      out[axis.name] = axis.values[0]!;
    }
  }
  return out;
}

export function validateVariantSelection(
  component: Component,
  selection: Record<string, string>
): { ok: true; value: Record<string, string> } | { ok: false; error: string; code?: "unknown_axis" | "invalid_value" | "combination_undefined"; axis?: string; value?: string } {
  const axes = component.variant_axes ?? [];
  const axisMap = new Map(axes.map((a) => [a.name, a]));

  for (const [axisName, val] of Object.entries(selection)) {
    const axis = axisMap.get(axisName);
    if (!axis) {
      return {
        ok: false,
        error: `unknown variant axis '${axisName}' for component ${component.id.value}`,
        code: "unknown_axis" as const,
        axis: axisName,
      };
    }
    if (!axis.values.includes(val)) {
      return {
        ok: false,
        error: `invalid value '${val}' for variant axis '${axisName}' on component ${component.id.value}`,
        code: "invalid_value" as const,
        axis: axisName,
        value: val,
      };
    }
  }

  const effective = { ...defaultVariantMap(component), ...selection };
  const variants = component.variants ?? [];
  if (variants.length > 0) {
    const targetKey = canonicalCombinationKey(effective);
    const matched = variants.some((v) => canonicalCombinationKey(v.combination) === targetKey);
    if (!matched) {
      return {
        ok: false,
        error: `variant combination ${JSON.stringify(effective)} is not defined on component ${component.id.value}`,
        code: "combination_undefined" as const,
      };
    }
  }

  return { ok: true, value: effective };
}

/** How a value of an on/off variable is written among the values of a variant axis. */
const SWITCH_WORDS: Record<"true" | "false", readonly string[]> = { true: ["true", "on", "yes"], false: ["false", "off", "no"] };

/**
 * The variant of an instance with the values its variables choose. A value the component does not have, or a
 * combination it does not define, leaves the stored variant and is said in `problems`.
 */
export function variantByTokens(
  document: Document,
  instanceNode: Node,
  component: Component,
  stored: Record<string, string>,
  theme: ArtworkTheme,
  siblings: readonly Component[] = [],
): { variant: Record<string, string>; problems: { axis: string; message: string }[] } {
  const picked = { ...stored };
  const problems: { axis: string; message: string }[] = [];
  const choice = { ...modesAt(document, instanceNode), ...instanceNode.modes };
  for (const [axis, tokenId] of Object.entries(instanceNode.variant_tokens ?? {})) {
    const values = component.variant_axes?.find((item) => item.name === axis)?.values;
    if (!values) {
      // A variable on a choice that another variant of the set has rests until that one is chosen.
      if (siblings.some((sibling) => sibling.variant_axes?.some((item) => item.name === axis))) continue;
      problems.push({ axis, message: `component '${component.name}' has no variant '${axis}'` });
      continue;
    }
    const resolved = resolveToken(document.tokens, { value: tokenId }, theme, choice);
    const typed = resolved.ok ? resolved.value.typed : null;
    const value =
      typed?.kind === "text"
        ? values.find((item) => item === typed.value)
        : typed?.kind === "boolean"
          ? values.find((item) => SWITCH_WORDS[typed.value ? "true" : "false"].includes(item.toLowerCase()))
          : undefined;
    if (value === undefined) {
      problems.push({ axis, message: `variant '${axis}' of '${component.name}' has no value ${typed ? `'${String(typed.value)}'` : "for this variable"}` });
      continue;
    }
    picked[axis] = value;
  }
  const checked = validateVariantSelection(component, picked);
  if (checked.ok) return { variant: checked.value, problems };
  problems.push({ axis: Object.keys(instanceNode.variant_tokens ?? {})[0] ?? "", message: checked.error });
  return { variant: stored, problems };
}

/** A variable on a variant axis: on an instance, of a text or an on/off token. */
export function validateVariantTokens(document: Pick<Document, "tokens" | "manifest" | "components">): ValidationError | null {
  const kinds = new Map(document.tokens.map((token) => [token.id.value, token.kind.kind]));
  for (const node of [...document.manifest.pages.flatMap((page) => page.nodes), ...document.components.flatMap((component) => component.nodes)]) {
    if (!node.variant_tokens) continue;
    const id = node.id.value;
    if (node.kind !== "instance") return new ValidationError("INVALID_FORMAT", `Layer '${node.name}': only an instance has variables on its variants`, { id });
    for (const [axis, tokenId] of Object.entries(node.variant_tokens)) {
      const kind = kinds.get(tokenId);
      if (!kind) return new ValidationError("DANGLING_REFERENCE", `Layer '${node.name}': the variant '${axis}' uses the unknown token ${tokenId}`, { id });
      if (kind !== "text" && kind !== "boolean") {
        return new ValidationError("ALIAS_TYPE_MISMATCH", `Layer '${node.name}': the variant '${axis}' needs a text or an on/off token, not a ${kind}`, { id });
      }
    }
  }
  return null;
}

export function missingVariantCombinations(component: Component): Array<Record<string, string>> {
  const axes = component.variant_axes;
  const variants = component.variants;
  if (!axes || !variants || axes.length === 0) return [];

  let combos: Array<Record<string, string>> = [{}];
  for (const axis of axes) {
    const next: Array<Record<string, string>> = [];
    for (const existing of combos) {
      for (const val of axis.values) {
        next.push({ ...existing, [axis.name]: val });
        if (next.length > 256) break;
      }
      if (next.length > 256) break;
    }
    combos = next;
  }

  const definedKeys = new Set(variants.map((v) => canonicalCombinationKey(v.combination)));
  return combos.filter((c) => !definedKeys.has(canonicalCombinationKey(c)));
}

export function componentUsage(document: Document, componentId: Id): ComponentUsage {
  const instance_ids: Id[] = [];
  const count_by_page: Record<string, number> = {};
  for (const page of document.manifest.pages) {
    let pageCount = 0;
    for (const node of page.nodes) {
      if (node.kind === "instance" && node.component_ref?.value === componentId.value) {
        instance_ids.push({ value: node.id.value });
        pageCount += 1;
      }
    }
    if (pageCount > 0) {
      count_by_page[page.id.value] = pageCount;
    }
  }
  return {
    component_id: componentId.value,
    instance_ids,
    count_by_page,
  };
}

function collectTokenIdsFromProps(props: Record<string, unknown>, out: Set<string>): void {
  for (const ref of valueTokenRefs(props)) out.add(ref.tokenId);
}

export function documentDependencyGraph(document: Document): DocumentDependencyGraph {
  const components: Record<string, string[]> = {};
  const tokens_to_components: Record<string, string[]> = {};
  const tokens_to_instances: Record<string, string[]> = {};
  const compTokens = new Map<string, Set<string>>();

  for (const comp of document.components) {
    components[comp.id.value] = [];
    const tset = new Set<string>();
    for (const node of comp.nodes) {
      for (const tid of Object.values(node.token_bindings ?? {})) {
        if (tid) tset.add(tid.value);
      }
      for (const id of itemTokenIds(node.surface)) tset.add(id);
    }
    for (const v of comp.variants ?? []) {
      collectTokenIdsFromProps(v.properties, tset);
    }
    for (const tid of [...tset].sort()) {
      (tokens_to_components[tid] ??= []).push(comp.id.value);
    }
    compTokens.set(comp.id.value, tset);
  }

  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind === "instance" && node.component_ref) {
        (components[node.component_ref.value] ??= []).push(node.id.value);
        const instTokens = new Set(compTokens.get(node.component_ref.value) ?? []);
        collectTokenIdsFromProps(node.overrides, instTokens);
        const tb = node.token_bindings;
        if (tb) {
          for (const tid of [tb.fill, tb.typography, tb.gap, tb.padding, tb.radius]) {
            if (tid) instTokens.add(tid.value);
          }
        }
        for (const tid of [...instTokens].sort()) {
          (tokens_to_instances[tid] ??= []).push(node.id.value);
        }
      }
    }
  }

  return { components, tokens_to_components, tokens_to_instances };
}

export interface ComponentImpactChain {
  component_id: Id;
  chain: Id[];
  edges: ComponentDependencyEdge[];
}

export interface ComponentImpactInstance {
  instance_id: Id;
  component_id: Id | null;
  owner: "page" | "component";
  page_id?: Id;
  owner_component_id?: Id;
  path: Id[];
}

export interface ComponentImpactFrame {
  frame_id: Id;
  page_id: Id;
  instance_id: Id;
  chain: Id[];
}

export interface ComponentImpactReport {
  component_id: Id;
  direct_components: Id[];
  transitive_components: Id[];
  component_chains: ComponentImpactChain[];
  dependent_instances: ComponentImpactInstance[];
  using_frames: ComponentImpactFrame[];
}

function byIdValue(a: Id, b: Id): number {
  if (a.value < b.value) return -1;
  if (a.value > b.value) return 1;
  return 0;
}

/**
 * Direct and transitive dependents of a component (DS09).
 * A change to `componentId` affects every component that nests it or allows it in a slot,
 * plus page instances of those components and the frames that contain them.
 * `transitive_components` is the closure and includes `direct_components`.
 */
export function componentImpactReport(
  document: Document,
  componentId: Id
): ComponentImpactReport {
  const edges = componentDependencyEdges(document.components);
  const reverse = new Map<string, ComponentDependencyEdge[]>();
  for (const edge of edges) {
    const list = reverse.get(edge.to.value) ?? [];
    list.push(edge);
    reverse.set(edge.to.value, list);
  }
  const chains: ComponentImpactChain[] = [];
  const queue: Array<{ id: string; chain: Id[]; edges: ComponentDependencyEdge[] }> = [
    { id: componentId.value, chain: [{ value: componentId.value }], edges: [] },
  ];
  const visited = new Set<string>([componentId.value]);
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const edge of reverse.get(current.id) ?? []) {
      const fromId = edge.from.value;
      if (fromId === current.id || visited.has(fromId)) continue;
      visited.add(fromId);
      const chain = [...current.chain, { value: fromId }];
      const chainEdges = [...current.edges, edge];
      chains.push({ component_id: { value: fromId }, chain, edges: chainEdges });
      queue.push({ id: fromId, chain, edges: chainEdges });
    }
  }
  const directComponents = [
    ...new Set((reverse.get(componentId.value) ?? []).map((edge) => edge.from.value)),
  ]
    .map((value) => ({ value }))
    .sort(byIdValue);
  const transitiveComponents = [...visited]
    .filter((id) => id !== componentId.value)
    .map((value) => ({ value }))
    .sort(byIdValue);
  chains.sort((a, b) => byIdValue(a.component_id, b.component_id));

  const affectedComponentIds = new Set<string>([
    componentId.value,
    ...transitiveComponents.map((component) => component.value),
  ]);
  const dependentInstances: ComponentImpactInstance[] = [];
  const usingFrames: ComponentImpactFrame[] = [];
  const seenFrameKeys = new Set<string>();
  const nodeById = documentNodeIndex(document);
  const ancestorPath = (node: Node, page: Document["manifest"]["pages"][number]): Id[] => {
    const ids: Id[] = [];
    let current: Node | undefined = node;
    const seen = new Set<string>();
    while (current && !seen.has(current.id.value)) {
      seen.add(current.id.value);
      ids.unshift({ value: current.id.value });
      current = current.parent_id
        ? page.nodes.find((candidate) => candidate.id.value === current!.parent_id!.value)
        : undefined;
    }
    return ids;
  };

  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      if (!affectedComponentIds.has(node.component_ref.value)) continue;
      const path = ancestorPath(node, page);
      dependentInstances.push({
        instance_id: { value: node.id.value },
        component_id: { value: node.component_ref.value },
        owner: "page",
        page_id: { value: page.id.value },
        path,
      });
      for (const ancestorId of path) {
        const ancestor = nodeById.get(ancestorId.value);
        if (!ancestor || ancestor.kind !== "frame") continue;
        const chainStart = path.findIndex((step) => step.value === ancestorId.value);
        const key = `${ancestorId.value}|${node.id.value}`;
        if (seenFrameKeys.has(key)) continue;
        seenFrameKeys.add(key);
        usingFrames.push({
          frame_id: { value: ancestorId.value },
          page_id: { value: page.id.value },
          instance_id: { value: node.id.value },
          chain: path.slice(chainStart),
        });
      }
    }
  }
  for (const component of document.components) {
    for (const node of component.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      if (!affectedComponentIds.has(node.component_ref.value)) continue;
      const path: Id[] = [{ value: component.id.value }];
      const seen = new Set<string>();
      let current: Node | undefined = node;
      const chain: Id[] = [];
      while (current && !seen.has(current.id.value)) {
        seen.add(current.id.value);
        chain.unshift({ value: current.id.value });
        current = current.parent_id
          ? component.nodes.find((candidate) => candidate.id.value === current!.parent_id!.value)
          : undefined;
      }
      path.push(...chain);
      dependentInstances.push({
        instance_id: { value: node.id.value },
        component_id: { value: node.component_ref.value },
        owner: "component",
        owner_component_id: { value: component.id.value },
        path,
      });
    }
  }

  dependentInstances.sort((a, b) => byIdValue(a.instance_id, b.instance_id));
  usingFrames.sort((a, b) => byIdValue(a.frame_id, b.frame_id) || byIdValue(a.instance_id, b.instance_id));

  return {
    component_id: { value: componentId.value },
    direct_components: directComponents,
    transitive_components: transitiveComponents,
    component_chains: chains,
    dependent_instances: dependentInstances,
    using_frames: usingFrames,
  };
}

function addTo<K, V>(map: Map<K, Set<V>>, key: K, values: readonly V[]): void {
  if (values.length === 0) return;
  const set = map.get(key) ?? new Set<V>();
  for (const value of values) set.add(value);
  map.set(key, set);
}

export function resolveInstance(
  document: Document,
  instanceNode: Node,
  theme: ArtworkTheme = effectiveArtworkTheme(document)
): ResolvedInstance {
  const diagnostics: ComponentDiagnostic[] = [];
  if (!instanceNode.component_ref) {
    diagnostics.push({
      code: "missing_source",
      node_id: { value: instanceNode.id.value },
      message: `instance ${instanceNode.id.value} has no component_ref source`,
    });
    return {
      instance_id: { value: instanceNode.id.value },
      component_id: null,
      variant: { ...(instanceNode.variant ?? {}) },
      property_values: {},
      resolved_nodes: [],
      diagnostics,
      overridden_keys: [],
      inherited_keys: [],
      token_dependencies: [],
    };
  }

  const component = document.components.find((c) => c.id.value === instanceNode.component_ref!.value);
  if (!component) {
    diagnostics.push({
      code: "missing_source",
      component_id: { value: instanceNode.component_ref.value },
      node_id: { value: instanceNode.id.value },
      message: `instance ${instanceNode.id.value} references missing component ${instanceNode.component_ref.value}`,
    });
    return {
      instance_id: { value: instanceNode.id.value },
      component_id: { value: instanceNode.component_ref.value },
      variant: { ...(instanceNode.variant ?? {}) },
      property_values: {},
      resolved_nodes: [],
      diagnostics,
      overridden_keys: [],
      inherited_keys: [],
      token_dependencies: [],
    };
  }

  const sets = setsForValues(document);
  // Choices and values kept for another variant of the set are not faults of this one.
  const rawVariant =
    sets.length > 0 && instanceNode.variant
      ? ownRuleChoices(component, siblingsOf(sets, component.id.value, document.components), instanceNode.variant)
      : (instanceNode.variant ?? {});
  const variantRes = validateVariantSelection(component, rawVariant);
  let effectiveVariant: Record<string, string>;
  if (variantRes.ok) {
    effectiveVariant = variantRes.value;
  } else {
    diagnostics.push({
      code: "invalid_variant",
      component_id: { value: component.id.value },
      node_id: { value: instanceNode.id.value },
      message: variantRes.error,
    });
    effectiveVariant = { ...defaultVariantMap(component), ...rawVariant };
  }
  // A variable may choose the value of an axis, by the mode in force where the instance stands.
  if (instanceNode.variant_tokens) {
    const chosen = variantByTokens(document, instanceNode, component, effectiveVariant, theme, siblingsOf(sets, component.id.value, document.components));
    effectiveVariant = chosen.variant;
    for (const { axis, message } of chosen.problems) {
      diagnostics.push({ code: "invalid_variant", component_id: { value: component.id.value }, node_id: { value: instanceNode.id.value }, key: axis, message });
    }
  }

  const clonedNodes = deepClone(component.nodes);
  for (const n of clonedNodes) {
    n.overrides = {};
  }

  const variantAppliedPerNode = new Map<string, string[]>();
  const matchedVariant = (component.variants ?? []).find(
    (v) => canonicalCombinationKey(v.combination) === canonicalCombinationKey(effectiveVariant)
  );
  if (matchedVariant) {
    const replaced = new Map<Node, Set<TokenBindingProperty>>();
    const bound = new Map<Node, Set<TokenBindingProperty>>();
    for (const [rawKey, rawVal] of byKey(matchedVariant.properties)) {
      const parsed = parsePropertyPath(component, rawKey);
      if (!parsed.ok) continue;
      const targetNode = clonedNodes.find((n) => n.id.value === parsed.targetNodeId.value);
      if (!targetNode) continue;
      if (applyPropertyToNode(targetNode, parsed.propName, rawVal).ok) {
        const list = variantAppliedPerNode.get(targetNode.id.value) ?? [];
        list.push(rawKey);
        variantAppliedPerNode.set(targetNode.id.value, list);
        const binding = parseBindingSlot(parsed.propName);
        if (binding) addTo(bound, targetNode, [binding]);
        else addTo(replaced, targetNode, bindingsReplacedBy(parsed.propName, rawVal));
      }
    }
    // A value of the variant wins over the variable of the component, unless the variant binds it itself.
    for (const [node, properties] of replaced) {
      dropBindings(node, [...properties].filter((property) => !bound.get(node)?.has(property)));
    }
  }

  // Dropped after all overrides are in, so that their order does not matter.
  const replacedByInstance = new Map<Node, Set<TokenBindingProperty>>();
  const overriddenKeys: string[] = [];
  const overriddenPerNode = new Map<string, string[]>();
  const propertyValues = defaultPropertyValues(component);
  const report = (code: ComponentDiagnosticCode, key: string, message: string): void => {
    diagnostics.push({
      code,
      component_id: { value: component.id.value },
      node_id: { value: instanceNode.id.value },
      key,
      message,
    });
  };
  // Properties with a key of their own come first, in their order; a value set on the layer itself wins over them.
  const keyed = new Set<string>();
  for (const prop of component.properties ?? []) {
    if (prop.id === undefined) continue;
    keyed.add(prop.id);
    if (!Object.hasOwn(instanceNode.overrides, prop.id)) continue;
    const given = instanceNode.overrides[prop.id];
    const valid = declaredValue(prop, given, document.tokens, document.components);
    if (!valid.ok) {
      report("invalid_override", prop.id, valid.error);
      continue;
    }
    propertyValues[prop.id] = deepClone(given);
    overriddenKeys.push(prop.id);
    const tokenId = tokenValueId(given);
    for (const path of propertyTargets(prop)) {
      const target = parseTarget(component, path);
      const layer = target && clonedNodes.find((n) => n.id.value === target.layer.id.value);
      if (!target || !layer) continue;
      if (target.field === "component") {
        const next = componentById(document.components, given as string);
        if (next && layer.kind === "instance") swapLayer(layer, next, document.components);
        else continue;
      } else {
        const slot = target.field === "visible" ? "visible" : "characters";
        const applied = tokenId
          ? applyPropertyToNode(layer, `token_bindings.${slot}`, given)
          : applyPropertyToNode(layer, target.field, given);
        if (!applied.ok) continue;
        if (!tokenId) dropBindings(layer, [slot]);
      }
      overriddenPerNode.set(layer.id.value, [...(overriddenPerNode.get(layer.id.value) ?? []), prop.id]);
    }
  }
  for (const [rawKey, rawVal] of byKey(instanceNode.overrides)) {
    if (keyed.has(rawKey)) continue;
    if (rawKey.includes("/")) {
      const nestedPath = resolveNestedOverridePath(component, rawKey, document.components, instanceNode.overrides);
      if (!nestedPath.ok) {
        // A value for another choice of a swapped layer waits until that choice is taken again.
        if (nestedPath.resting) continue;
        diagnostics.push({
          code: nestedPath.orphaned ? "orphaned_override" : "invalid_override",
          component_id: { value: component.id.value },
          node_id: { value: instanceNode.id.value },
          key: rawKey,
          message: nestedPath.error,
        });
        continue;
      }
      const nestedValid = validateOverrideEntry(
        component,
        rawKey,
        rawVal,
        document.tokens,
        document.components,
        instanceNode.overrides,
        document.styles
      );
      if (!nestedValid.ok) {
        diagnostics.push({
          code: "invalid_override",
          component_id: { value: component.id.value },
          node_id: { value: instanceNode.id.value },
          key: rawKey,
          message: nestedValid.error,
        });
        continue;
      }
      overriddenKeys.push(rawKey);
      continue;
    }
    const declared = findComponentProperty(component, rawKey);
    if (declared) {
      const valid = validateComponentPropertyValue(declared, rawVal);
      if (!valid.ok) {
        diagnostics.push({
          code: "invalid_override",
          component_id: { value: component.id.value },
          node_id: { value: instanceNode.id.value },
          key: rawKey,
          message: valid.error,
        });
        continue;
      }
      propertyValues[rawKey] = deepClone(rawVal);
      overriddenKeys.push(rawKey);
      if (declared.target) {
        const parsed = parsePropertyPath(component, declared.target);
        if (parsed.ok) {
          const targetNode = clonedNodes.find(
            (n) => n.id.value === parsed.targetNodeId.value
          );
          if (targetNode && applyPropertyToNode(targetNode, parsed.propName, rawVal).ok) {
            addTo(replacedByInstance, targetNode, bindingsReplacedBy(parsed.propName, rawVal));
            const list = overriddenPerNode.get(targetNode.id.value) ?? [];
            list.push(rawKey);
            overriddenPerNode.set(targetNode.id.value, list);
          }
        }
      }
      continue;
    }
    const valid = validateOverrideEntry(
      component,
      rawKey,
      rawVal,
      document.tokens,
      document.components,
      undefined,
      document.styles
    );
    if (!valid.ok) {
      const parsedPath = parsePropertyPath(component, rawKey);
      const orphaned =
        component.overrides_whitelist.includes(rawKey) && !parsedPath.ok;
      diagnostics.push({
        code: orphaned ? "orphaned_override" : "invalid_override",
        component_id: { value: component.id.value },
        node_id: { value: instanceNode.id.value },
        key: rawKey,
        message: valid.error,
      });
      continue;
    }
    const parsed = parsePropertyPath(component, rawKey);
    if (!parsed.ok) continue;
    const targetNode = clonedNodes.find((n) => n.id.value === parsed.targetNodeId.value);
    if (!targetNode) continue;
    const applied = applyPropertyToNode(targetNode, parsed.propName, rawVal);
    if (!applied.ok) {
      diagnostics.push({
        code: "invalid_override",
        component_id: { value: component.id.value },
        node_id: { value: instanceNode.id.value },
        key: rawKey,
        message: applied.error,
      });
      continue;
    }
    addTo(replacedByInstance, targetNode, bindingsReplacedBy(parsed.propName, rawVal));
    overriddenKeys.push(rawKey);
    const list = overriddenPerNode.get(targetNode.id.value) ?? [];
    list.push(rawKey);
    overriddenPerNode.set(targetNode.id.value, list);
  }

  // An own value on a field a style covers is seen: the layer stops naming the style and takes the
  // style's present values for the fields the instance does not set, then the own value. The style is
  // read again at the next resolve, so a style changed afterwards still gives the other fields.
  for (const clone of clonedNodes) {
    const own: { propName: string; value: unknown }[] = [];
    for (const rawKey of overriddenPerNode.get(clone.id.value) ?? []) {
      const parsed = parsePropertyPath(component, rawKey);
      if (parsed.ok && parsed.propName !== "style" && parsed.propName !== "effect_style" && instanceNode.overrides[rawKey] !== undefined) {
        own.push({ propName: parsed.propName, value: instanceNode.overrides[rawKey] });
      }
    }
    ownValuesOverStyles(document, clone, own);
  }

  const inheritedKeys = [
    ...component.overrides_whitelist,
    ...(component.properties ?? []).map(propertyKey),
  ].filter((k) => !overriddenKeys.includes(k));
  const tokenDepSet = new Set<string>(Object.values(instanceNode.variant_tokens ?? {}));
  const resolvedNodes: ResolvedInstanceNode[] = [];

  const root = clonedNodes.find((n) => n.id.value === component.root_node_id.value);
  if (root && instanceNode.token_bindings) {
    const merged: TokenBindings = { ...(root.token_bindings ?? {}) };
    for (const property of TOKEN_BINDING_PROPERTIES) {
      // Whether the instance is shown, how large it is and how much it is faded are of the instance layer
      // itself: the opacity of the layer lies over that of the root, so the root must not take it too.
      if (property === "visible" || property === "width" || property === "height" || property === "opacity") continue;
      const id = instanceNode.token_bindings[property];
      if (!merged[property] && id) merged[property] = { value: id.value };
    }
    if (Object.values(merged).some(Boolean)) root.token_bindings = merged;
  }
  for (const [node, properties] of replacedByInstance) dropBindings(node, properties);
  // A style put on the instance is put on the component's root, which the instance stands for.
  if (root && instanceNode.style) root.style = instanceNode.style;
  if (root && instanceNode.effect_style) root.effect_style = instanceNode.effect_style;

  const values: ResolvedValues = new Map();
  // The modes of the instance's place count inside it; a layer of the component that names one keeps it.
  if (root && instanceNode.modes) root.modes = { ...root.modes, ...instanceNode.modes };
  const choiceOf = instanceModes(document, instanceNode, clonedNodes);
  for (const clone of clonedNodes) {
    const templateId = clone.id.value;
    const { choice, keep } = choiceOf(clone);
    for (const tid of [...Object.values(clone.token_bindings ?? {}), ...itemTokenIds(clone.surface).map((value) => ({ value }))]) {
      if (!tid) continue;
      tokenDepSet.add(tid.value);
      const resolvedTok = resolveToken(document.tokens, tid, theme, choice);
      if (resolvedTok.ok) {
        for (const trailId of resolvedTok.value.alias_trail) {
          tokenDepSet.add(trailId.value);
        }
      }
    }
    const node = boundNode(document, clone, theme, values, choice);
    keep(node);

    resolvedNodes.push({
      template_node_id: { value: templateId },
      node,
      effective_paint: resolveNodePaint(document, node, theme, choice),
      effective_layout: resolveNodeLayout(document, node, theme, choice),
      effective_typography: resolveNodeTypography(document, node, theme, choice),
      effective_radius: resolveNodeRadius(document, node, theme, choice),
      overridden_keys: overriddenPerNode.get(templateId) ?? [],
      variant_applied_keys: variantAppliedPerNode.get(templateId) ?? [],
    });
  }

  return {
    instance_id: { value: instanceNode.id.value },
    component_id: { value: component.id.value },
    variant: effectiveVariant,
    property_values: propertyValues,
    resolved_nodes: resolvedNodes,
    diagnostics: diagnostics.filter(
      ({ key }) => key === undefined || !isRestingValue(document, sets, component, key, instanceNode.overrides[key], instanceNode.overrides),
    ),
    overridden_keys: overriddenKeys,
    inherited_keys: inheritedKeys,
    token_dependencies: [...tokenDepSet].sort().map((value) => ({ value })),
  };
}

/**
 * A layer with the values its variables give in the theme that is shown: what a person sees of it, and not
 * what it happens to store under a variable. A new instance takes its size from the root seen like this, and
 * what is withheld from others is decided by it.
 */
export function seenLayer(document: Document, node: Node, values: ResolvedValues = new Map()): Node {
  return boundNode(document, node, effectiveArtworkTheme(document), values);
}

/** The root of a component as a new instance of it is seen in this layer or on this page, in the modes in force there. */
export function seenInPlace(document: Document, node: Node, place: Node | Page): Node {
  return seenLayer(document, standingIn(document, node, place));
}

/**
 * Whether the main layer of a copy is hidden, by its component, a value of the copy, a variant or a variable. The copy
 * is then not shown, whatever its own layer says. A width range is not asked about: that is `width_overrides`.
 */
export function mainLayerHidden(document: Document, instance: Node, theme: ArtworkTheme = effectiveArtworkTheme(document)): boolean {
  if (instance.kind !== "instance" || !instance.component_ref) return false;
  const used = documentInUse(document);
  const component = used.components.find((item) => item.id.value === instance.component_ref!.value);
  const root = component?.nodes?.find((item) => item.id.value === component.root_node_id.value);
  if (!component || !root) return false;
  // Nothing can hide it: no need to resolve the copy. The layer tree asks this of every copy.
  if (root.kind !== "instance" && root.visible && !root.token_bindings?.visible && !component.variants?.length && !component.properties?.length &&
    !Object.keys(instance.overrides ?? {}).some((key) => key === "visible" || key.endsWith(".visible"))) return false;
  const shown = resolveInstance(used, instance, theme).resolved_nodes.find((item) => item.template_node_id.value === component.root_node_id.value);
  return shown !== undefined && !shown.node.visible;
}

/**
 * The document as those judge it who read `visible` of the layers as they stand: a copy whose main layer is hidden
 * is hidden, always or at the widths where it is. Without such a copy it is the same object. Only for reading.
 */
export function withHiddenCopies(document: Document): Document {
  const used = documentInUse(document);
  const roots = new Map(used.components.map((component) => [component.id.value, component.nodes?.find((node) => node.id.value === component.root_node_id.value)]));
  const theme = effectiveArtworkTheme(document);
  let changed = false;
  const judged = (node: Node): Node => {
    const root = node.kind === "instance" && node.component_ref ? roots.get(node.component_ref.value) : undefined;
    if (!root) return node;
    const ranged = root.width_overrides?.some((entry) => entry.set.visible !== undefined);
    if (mainLayerHidden(document, node, theme) && !ranged) {
      if (!node.visible && !node.width_overrides?.some((entry) => entry.set.visible === true)) return node;
      changed = true;
      return { ...node, visible: false, ...(node.width_overrides ? { width_overrides: node.width_overrides.map((entry) => ({ ...entry, set: withoutShown(entry.set) })) } : {}) };
    }
    if (!ranged) return node;
    const own = root.width_overrides!.flatMap((entry) => (entry.set.visible === undefined ? [] : [{ ...entry, set: { visible: entry.set.visible } }]));
    const visible = !mainLayerHidden(document, node, theme);
    changed = true;
    return { ...node, visible: node.visible && visible, width_overrides: instanceRootOverrides({ width_overrides: own, visible }, node) };
  };
  const pages = document.manifest.pages.map((page) => ({ ...page, nodes: page.nodes.map(judged) }));
  return changed ? { ...document, manifest: { ...document.manifest, pages } } : document;
}

const withoutShown = <T extends { visible?: boolean | null }>(set: T): T => {
  const { visible: _visible, ...rest } = set;
  return rest as T;
};

export function diagnoseDocumentComponents(document: Document): ComponentDiagnostic[] {
  const diagnostics: ComponentDiagnostic[] = [];
  const theme = effectiveArtworkTheme(document);

  for (const comp of document.components) {
    for (const missing of missingVariantCombinations(comp)) {
      diagnostics.push({
        code: "missing_variant_combination",
        component_id: { value: comp.id.value },
        message: `component ${comp.name} (${comp.id.value}) is missing variant combination ${JSON.stringify(missing)}`,
      });
    }
  }

  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind === "instance") {
        diagnostics.push(...resolveInstance(document, node, theme).diagnostics);
      }
    }
  }

  return diagnostics;
}

export function affectedInstanceIds(prev: Document, next: Document): Id[] {
  const prevTheme = effectiveArtworkTheme(prev);
  const nextTheme = effectiveArtworkTheme(next);
  const prevNodes = new Map<string, Node>();
  for (const p of prev.manifest.pages) {
    for (const n of p.nodes) {
      prevNodes.set(n.id.value, n);
    }
  }

  const affected: Id[] = [];
  for (const page of next.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "instance") continue;
      const prevNode = prevNodes.get(node.id.value);
      if (!prevNode || prevNode.kind !== "instance") {
        affected.push({ value: node.id.value });
        continue;
      }
      const prevRes = resolveInstance(prev, prevNode, prevTheme);
      const nextRes = resolveInstance(next, node, nextTheme);
      if (
        JSON.stringify(prevRes) !== JSON.stringify(nextRes) ||
        JSON.stringify(prevNode) !== JSON.stringify(node)
      ) {
        affected.push({ value: node.id.value });
      }
    }
  }
  return affected;
}

export interface InstanceSwapMismatch {
  field: string;
  from_value: unknown;
  reason: string;
  /** Machine-readable kind of the refusal, for a readable sentence in the interface. */
  code?: string;
  /** Names the sentence is written from: axis, value, field, target component name. */
  params?: Record<string, string>;
}

export interface InstanceSwapDropped {
  field: string;
  from_value: unknown;
  reason: string;
  code?: string;
  params?: Record<string, string>;
}

export interface InstanceSwapPlan {
  instance_id: Id;
  from_component_id: Id;
  to_component_id: Id;
  result_variant: Record<string, string>;
  result_overrides: Record<string, unknown>;
  preserved: { variant: Record<string, string>; overrides: Record<string, unknown> };
  dropped: InstanceSwapDropped[];
  mismatches: InstanceSwapMismatch[];
  requires_confirmation: boolean;
  diff: {
    component: { from: Id; to: Id };
    variant: { from: Record<string, string>; to: Record<string, string> };
    overrides: { from: Record<string, unknown>; to: Record<string, unknown> };
  };
}

/**
 * Plan an instance swap to another component (DS08): maps compatible variant values and
 * overrides, lists mismatches, and returns the diff before anything is committed.
 */
export function planInstanceSwap(
  document: Document,
  instanceNode: Node,
  targetComponentId: Id
): { ok: true; value: InstanceSwapPlan } | { ok: false; error: string } {
  if (instanceNode.kind !== "instance" || !instanceNode.component_ref) {
    return { ok: false, error: `node ${instanceNode.id.value} is not a component instance with a source` };
  }
  const fromComponent = document.components.find(
    (c) => c.id.value === instanceNode.component_ref!.value
  );
  if (!fromComponent) {
    return {
      ok: false,
      error: `source component ${instanceNode.component_ref.value} not found`,
    };
  }
  const targetComponent = document.components.find((c) => c.id.value === targetComponentId.value);
  if (!targetComponent) {
    return { ok: false, error: `target component ${targetComponentId.value} not found` };
  }

  const mismatches: InstanceSwapMismatch[] = [];
  const dropped: InstanceSwapDropped[] = [];

  // Variant mapping: keep values for axes that exist with the same value in the target.
  const rawVariant = instanceNode.variant ?? {};
  const sourceVariant = validateVariantSelection(fromComponent, rawVariant);
  const effectiveSourceVariant = sourceVariant.ok ? sourceVariant.value : rawVariant;
  const candidateVariant: Record<string, string> = {};
  for (const [axisName, value] of Object.entries(effectiveSourceVariant)) {
    const targetAxis = (targetComponent.variant_axes ?? []).find((a) => a.name === axisName);
    if (!targetAxis) {
      const reason = `variant axis '${axisName}' is not defined on component ${targetComponent.id.value}`;
      const entry = { field: `variant.${axisName}`, from_value: value, reason, code: "variant_axis_missing", params: { axis: axisName, target: targetComponent.name } };
      mismatches.push(entry);
      dropped.push(entry);
      continue;
    }
    if (!targetAxis.values.includes(value)) {
      const reason = `variant value '${value}' for axis '${axisName}' is not available on component ${targetComponent.id.value}`;
      const entry = { field: `variant.${axisName}`, from_value: value, reason, code: "variant_value_missing", params: { axis: axisName, value, target: targetComponent.name } };
      mismatches.push(entry);
      dropped.push(entry);
      continue;
    }
    candidateVariant[axisName] = value;
  }
  const targetVariantCheck = validateVariantSelection(targetComponent, candidateVariant);
  let resultVariant: Record<string, string>;
  if (targetVariantCheck.ok) {
    resultVariant = targetVariantCheck.value;
  } else {
    const entry = {
      field: "variant",
      from_value: effectiveSourceVariant,
      reason: targetVariantCheck.error,
      code: `variant_${targetVariantCheck.code ?? "combination_undefined"}`,
      params: {
        ...(targetVariantCheck.axis ? { axis: targetVariantCheck.axis } : {}),
        ...(targetVariantCheck.value ? { value: targetVariantCheck.value } : {}),
        target: targetComponent.name,
      },
    };
    mismatches.push(entry);
    dropped.push(entry);
    resultVariant = defaultVariantMap(targetComponent);
  }

  // Override mapping: typed properties by name, whitelisted paths, and nested ID paths.
  const resultOverrides: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(instanceNode.overrides)) {
    const dropWith = (reason: string, code: string): void => {
      const entry = { field: `override.${key}`, from_value: value, reason, code, params: { field: key, target: targetComponent.name } };
      mismatches.push(entry);
      dropped.push(entry);
    };
    if (key.includes("/")) {
      const valid = validateOverrideEntry(
        targetComponent,
        key,
        value,
        document.tokens,
        document.components,
        instanceNode.overrides
      );
      if (valid.ok) {
        resultOverrides[key] = deepClone(value);
      } else {
        dropWith(valid.error, "override_nested_invalid");
      }
      continue;
    }
    const from = findComponentProperty(fromComponent, key);
    const targetProp =
      findComponentProperty(targetComponent, key) ??
      (from && (targetComponent.properties ?? []).find((prop) => prop.name === from.name && prop.type === from.type));
    if (targetProp) {
      const valid = declaredValue(targetProp, value, document.tokens, document.components);
      if (valid.ok) {
        resultOverrides[propertyKey(targetProp)] = deepClone(value);
      } else {
        dropWith(valid.error, "override_value_invalid");
      }
      continue;
    }
    if (targetComponent.overrides_whitelist.includes(key)) {
      const parsed = parsePropertyPath(targetComponent, key);
      if (parsed.ok) {
        const valid = validatePropertyValue(parsed.propName, value, document.tokens, true);
        if (valid.ok) {
          resultOverrides[key] = deepClone(value);
        } else {
          dropWith(valid.error, "override_value_invalid");
        }
      } else {
        dropWith(parsed.error, "override_path_invalid");
      }
      continue;
    }
    dropWith(
      `override key '${key}' is not supported by component ${targetComponent.name} (${targetComponent.id.value}) properties or overrides_whitelist`,
      "override_unsupported"
    );
  }

  const plan: InstanceSwapPlan = {
    instance_id: { value: instanceNode.id.value },
    from_component_id: { value: fromComponent.id.value },
    to_component_id: { value: targetComponent.id.value },
    result_variant: resultVariant,
    result_overrides: resultOverrides,
    preserved: {
      variant: { ...resultVariant },
      overrides: deepClone(resultOverrides),
    },
    dropped,
    mismatches,
    requires_confirmation: mismatches.length > 0,
    diff: {
      component: {
        from: { value: fromComponent.id.value },
        to: { value: targetComponent.id.value },
      },
      variant: {
        from: deepClone(rawVariant),
        to: deepClone(resultVariant),
      },
      overrides: {
        from: deepClone(instanceNode.overrides),
        to: deepClone(resultOverrides),
      },
    },
  };
  return { ok: true, value: plan };
}

export interface ResolvedNestedInstance {
  path: Id[];
  template_node_id: Id;
  instance_id: Id;
  component_id: Id | null;
  variant: Record<string, string>;
  property_values: Record<string, unknown>;
  resolved_nodes: ResolvedInstanceNode[];
  diagnostics: ComponentDiagnostic[];
  overridden_keys: string[];
  nested: ResolvedNestedInstance[];
}

export interface ResolvedNestedTree {
  instance_id: Id;
  component_id: Id | null;
  nested: ResolvedNestedInstance[];
  diagnostics: ComponentDiagnostic[];
}

function collectNestedForComponent(
  document: Document,
  parentComponent: Component,
  parentOverrides: Record<string, unknown>,
  pathPrefix: Id[],
  syntheticPrefix: string,
  theme: ArtworkTheme,
  visitedComponentIds: ReadonlySet<string>,
  /** The layers of the parent as its copy shows them. */
  shownByParent: readonly ResolvedInstanceNode[]
): ResolvedNestedInstance[] {
  const out: ResolvedNestedInstance[] = [];
  for (const node of parentComponent.nodes) {
    if (node.kind !== "instance") continue;
    const chosen = chosenComponentId(parentComponent, node, parentOverrides, document.components);
    const mergedOverrides = nestedValues(
      parentComponent,
      node.id.value,
      chosen,
      parentOverrides,
      Object.keys(parentOverrides),
      document.tokens,
      document.components,
      shownByParent.find((item) => item.template_node_id.value === node.id.value)?.node
    );
    const swapped = deepClone(node);
    const next = componentById(document.components, chosen);
    if (next && chosen !== node.component_ref?.value) swapLayer(swapped, next, document.components);
    const syntheticId = cutId(`${syntheticPrefix}/${node.id.value}`);
    const syntheticNode: Node = {
      ...swapped,
      id: { value: syntheticId },
      parent_id: null,
      children: [],
      overrides: mergedOverrides,
    };
    const resolved = resolveInstance(document, syntheticNode, theme);
    const path = [...pathPrefix, { value: node.id.value }];
    let nested: ResolvedNestedInstance[] = [];
    if (resolved.component_id) {
      const targetComponent = document.components.find(
        (c) => c.id.value === resolved.component_id!.value
      );
      if (targetComponent) {
        const cycleDiag: ComponentDiagnostic[] = [];
        if (visitedComponentIds.has(targetComponent.id.value)) {
          cycleDiag.push({
            code: "component_cycle",
            component_id: { value: targetComponent.id.value },
            node_id: { value: syntheticNode.id.value },
            message: `component cycle through nested instance path ${path.map((p) => p.value).join(" -> ")} (component ${targetComponent.id.value} already in chain)`,
          });
        } else {
          const nextVisited = new Set(visitedComponentIds);
          nextVisited.add(targetComponent.id.value);
          nested = collectNestedForComponent(
            document,
            targetComponent,
            mergedOverrides,
            path,
            syntheticId,
            theme,
            nextVisited,
            resolved.resolved_nodes
          );
        }
        out.push({
          path,
          template_node_id: { value: node.id.value },
          instance_id: { value: syntheticId },
          component_id: resolved.component_id,
          variant: resolved.variant,
          property_values: resolved.property_values,
          resolved_nodes: resolved.resolved_nodes,
          diagnostics: [...resolved.diagnostics, ...cycleDiag],
          overridden_keys: resolved.overridden_keys,
          nested,
        });
        continue;
      }
    }
    out.push({
      path,
      template_node_id: { value: node.id.value },
      instance_id: { value: syntheticId },
      component_id: resolved.component_id,
      variant: resolved.variant,
      property_values: resolved.property_values,
      resolved_nodes: resolved.resolved_nodes,
      diagnostics: resolved.diagnostics,
      overridden_keys: resolved.overridden_keys,
      nested: [],
    });
  }
  return out;
}

/** Resolve nested component instances addressed by stable-ID path overrides (DS07). */
export function resolveNestedInstances(
  document: Document,
  instanceNode: Node,
  theme: ArtworkTheme = effectiveArtworkTheme(document)
): ResolvedNestedTree {
  if (!instanceNode.component_ref) {
    return {
      instance_id: { value: instanceNode.id.value },
      component_id: null,
      nested: [],
      diagnostics: [
        {
          code: "missing_source",
          node_id: { value: instanceNode.id.value },
          message: `instance ${instanceNode.id.value} has no component_ref source`,
        },
      ],
    };
  }
  const component = document.components.find(
    (c) => c.id.value === instanceNode.component_ref!.value
  );
  if (!component) {
    return {
      instance_id: { value: instanceNode.id.value },
      component_id: { value: instanceNode.component_ref.value },
      nested: [],
      diagnostics: [
        {
          code: "missing_source",
          component_id: { value: instanceNode.component_ref.value },
          node_id: { value: instanceNode.id.value },
          message: `instance ${instanceNode.id.value} references missing component ${instanceNode.component_ref.value}`,
        },
      ],
    };
  }
  const nested = collectNestedForComponent(
    document,
    component,
    instanceNode.overrides,
    [],
    instanceNode.id.value,
    theme,
    new Set([component.id.value]),
    resolveInstance(document, instanceNode, theme).resolved_nodes
  );
  return {
    instance_id: { value: instanceNode.id.value },
    component_id: { value: component.id.value },
    nested,
    diagnostics: [],
  };
}

/** One typed property of a nested instance that an outer instance can override by ID path (DS07). */
export interface NestedOverrideField {
  /** Property name inside the nested component. */
  name: string;
  /** Full override key to store on the outer instance, e.g. `card-btn-2/label`. */
  full_key: string;
  /** The key inside the nested component. */
  key: string;
  type: ComponentPropertyType;
  default: boolean | string;
  options?: string[];
  preferred?: string[];
}

export interface NestedOverrideTarget {
  /** Stable template node IDs from the outer component down to the nested instance. */
  path: Id[];
  /** Display names of the same path (names may repeat; the IDs never do). */
  path_names: string[];
  component_id: Id;
  component_name: string;
  /** Overrides the nested instance node itself carries inside its parent template. */
  template_overrides: Record<string, unknown>;
  fields: NestedOverrideField[];
}

/**
 * Enumerate every nested instance reachable from `component` (depth-first, cycle-safe) together
 * with the typed properties an outer instance may override on it by stable-ID path (DS07).
 * `values` are those of the outer instance: they say which component a swapped layer is.
 */
export function listNestedOverrideTargets(
  component: Component,
  components: readonly Component[],
  values: Record<string, unknown> = {},
  maxDepth = 6
): NestedOverrideTarget[] {
  const out: NestedOverrideTarget[] = [];
  const walk = (
    owner: Component,
    level: Record<string, unknown>,
    path: Id[],
    names: string[],
    seen: ReadonlySet<string>,
    depth: number
  ): void => {
    if (depth > maxDepth) return;
    for (const node of owner.nodes) {
      if (node.kind !== "instance" || !node.component_ref) continue;
      const target = componentById(components, chosenComponentId(owner, node, level, components));
      if (!target || seen.has(target.id.value)) continue;
      const nextPath = [...path, { value: node.id.value }];
      const nextNames = [...names, node.name];
      const prefix = `${nextPath.map((p) => p.value).join("/")}/`;
      out.push({
        path: nextPath,
        path_names: nextNames,
        component_id: { value: target.id.value },
        component_name: target.name,
        template_overrides: deepClone(node.overrides ?? {}),
        fields: (target.properties ?? []).map((prop) => ({
          name: prop.name,
          full_key: `${prefix}${propertyKey(prop)}`,
          key: propertyKey(prop),
          type: prop.type,
          default: prop.default,
          ...(prop.options ? { options: [...prop.options] } : {}),
          ...(prop.preferred ? { preferred: [...prop.preferred] } : {}),
        })),
      });
      walk(target, levelValues(node, level), nextPath, nextNames, new Set([...seen, target.id.value]), depth + 1);
    }
  };
  walk(component, values, [], [], new Set([component.id.value]), 1);
  return out;
}

export interface ResolvedSlot {
  name: string;
  /** Only on a slot of release 0.3.5, with what else it says of itself. */
  id?: string;
  description?: string;
  preferred?: Id[];
  /** For a slot with an id: what is not as it asks. */
  marks?: SlotMarks;
  host_node_id: Id;
  fallback_template_node_ids: Id[];
  fill_node_ids: Id[];
  effective_node_ids: Id[];
  using_fallback: boolean;
  diagnostics: ComponentDiagnostic[];
}

export interface ResolvedInstanceSlots {
  instance_id: Id;
  component_id: Id | null;
  slots: ResolvedSlot[];
  diagnostics: ComponentDiagnostic[];
}

function documentNodeIndex(document: Document): Map<string, Node> {
  const index = new Map<string, Node>();
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) index.set(node.id.value, node);
  }
  for (const component of document.components) {
    for (const node of component.nodes) index.set(node.id.value, node);
  }
  return index;
}

/**
 * The component whose slots apply to an instance: the one it is drawn with. Under a pin a slot without an id is
 * still checked against the component as it is, as before.
 */
export function slotComponent(document: Document, componentId: string): Component | undefined {
  const inUse = componentsInUse(document).find((c) => c.id.value === componentId);
  const current = document.components.find((c) => c.id.value === componentId);
  return (inUse && hasSlotIds(inUse)) || !current ? inUse : current;
}

/** The layers of the document by id, made at the first ask and kept. */
function lazyNodeIndex(document: Document): () => Map<string, Node> {
  let index: Map<string, Node> | undefined;
  return () => (index ??= documentNodeIndex(document));
}

function validateSlotFillNodes(
  nodeIndex: () => Map<string, Node>,
  component: Component,
  slot: ComponentSlot,
  instanceNode: Node,
  fillNodes: readonly Node[]
): ComponentDiagnostic[] {
  const diagnostics: ComponentDiagnostic[] = [];
  const push = (message: string): void => {
    diagnostics.push({
      code: "invalid_slot_fill",
      component_id: { value: component.id.value },
      node_id: { value: instanceNode.id.value },
      key: slot.name,
      message,
    });
  };
  if (slot.max !== undefined && fillNodes.length > slot.max) {
    push(
      `slot '${slot.name}' of component ${component.id.value} accepts at most ${slot.max} child node(s), got ${fillNodes.length}`
    );
  }
  for (const node of fillNodes) {
    if (!slot.allowed_kinds.includes(node.kind)) {
      push(
        `slot '${slot.name}' of component ${component.id.value} does not allow kind '${node.kind}' (node ${node.id.value}); allowed: ${slot.allowed_kinds.join(", ")}`
      );
      continue;
    }
    if (node.kind === "instance") {
      if (slot.allowed_components !== undefined) {
        const ref = node.component_ref?.value ?? null;
        if (!ref || !slot.allowed_components.some((id) => id.value === ref)) {
          push(
            `slot '${slot.name}' of component ${component.id.value} does not allow component '${String(ref)}' (node ${node.id.value}); allowed: ${slot.allowed_components.map((id) => id.value).join(", ")}`
          );
        }
      }
    }
    if (!nodeIndex().has(node.id.value)) {
      push(`slot '${slot.name}' fill node ${node.id.value} is not part of the document`);
    }
  }
  return diagnostics;
}

/** Resolve declared component slots for one instance: fallback template children or fill nodes. */
export function resolveInstanceSlots(
  document: Document,
  instanceNode: Node,
  nodeIndex: () => Map<string, Node> = lazyNodeIndex(document)
): ResolvedInstanceSlots {
  const diagnostics: ComponentDiagnostic[] = [];
  const componentId = instanceNode.component_ref?.value ?? null;
  if (!instanceNode.component_ref) {
    return { instance_id: { value: instanceNode.id.value }, component_id: null, slots: [], diagnostics };
  }
  const component = slotComponent(document, componentId!);
  if (!component) {
    return {
      instance_id: { value: instanceNode.id.value },
      component_id: componentId ? { value: componentId } : null,
      slots: [],
      diagnostics,
    };
  }
  const slots: ResolvedSlot[] = [];
  const content: Node[] = [];
  for (const childId of instanceNode.children) {
    const child = nodeIndex().get(childId.value);
    if (child) content.push(child);
  }
  const bySlot = contentBySlot(component.slots ?? [], content);
  for (const [index, slot] of (component.slots ?? []).entries()) {
    const host = component.nodes.find((n) => n.id.value === slot.node_id.value);
    const fallbackIds = host ? host.children.map((id) => ({ value: id.value })) : [];
    const fillNodes = bySlot[index]!;
    const fillIds = fillNodes.map((n) => ({ value: n.id.value }));
    const effectiveIds = fillIds.length > 0 ? fillIds : fallbackIds;
    // A slot with an id is never an error: its limits are rules for new content, and the rest is marked.
    const slotDiagnostics = slot.id === undefined ? validateSlotFillNodes(nodeIndex, component, slot, instanceNode, fillNodes) : [];
    if (slot.id === undefined && slot.min !== undefined && effectiveIds.length < slot.min) {
      slotDiagnostics.push({
        code: "invalid_slot_fill",
        component_id: { value: component.id.value },
        node_id: { value: instanceNode.id.value },
        key: slot.name,
        message: `slot '${slot.name}' of component ${component.id.value} requires at least ${slot.min} child node(s), got ${effectiveIds.length}`,
      });
    }
    diagnostics.push(...slotDiagnostics);
    slots.push({
      name: slot.name,
      ...(slot.id === undefined ? {} : { id: slot.id, marks: slotMarks(slot, fillNodes, effectiveIds.length) }),
      ...(slot.description === undefined ? {} : { description: slot.description }),
      ...(slot.preferred === undefined ? {} : { preferred: slot.preferred }),
      host_node_id: { value: slot.node_id.value },
      fallback_template_node_ids: fallbackIds,
      fill_node_ids: fillIds,
      effective_node_ids: effectiveIds,
      using_fallback: fillIds.length === 0,
      diagnostics: slotDiagnostics,
    });
  }
  return {
    instance_id: { value: instanceNode.id.value },
    component_id: { value: component.id.value },
    slots,
    diagnostics,
  };
}

/** Check whether `candidateNodes` can be placed in the slot of `instanceNode`. */
export function validateSlotInsertion(
  document: Document,
  instanceNode: Node,
  existingChildren: readonly Node[],
  candidateNodes: readonly Node[]
): { ok: true } | { ok: false; error: string } {
  if (instanceNode.kind !== "instance" || !instanceNode.component_ref) {
    return { ok: true };
  }
  const component = slotComponent(document, instanceNode.component_ref.value);
  if (!component) return { ok: true };
  if (hasSlotIds(component)) {
    const bySlot = contentBySlot(component.slots!, existingChildren);
    for (const candidate of candidateNodes) {
      const index = slotIndexOf(component.slots!, candidate.slot);
      const issue = slotAddIssue(component, component.slots![index]!, bySlot[index]!, candidate, document.components);
      if (issue) return { ok: false, error: issue };
      bySlot[index]!.push(candidate);
    }
    return { ok: true };
  }
  const slot = (component.slots ?? [])[0];
  if (!slot) {
    return {
      ok: false,
      error: `instance ${instanceNode.id.value} uses component ${component.id.value}, which declares no slots`,
    };
  }
  const combined = [...existingChildren, ...candidateNodes];
  const diagnostics = validateSlotFillNodes(lazyNodeIndex(document), component, slot, instanceNode, combined);
  if (slot.max !== undefined && combined.length > slot.max) {
    // validateSlotFillNodes already reports the count; avoid duplicate messages.
    return { ok: false, error: diagnostics[0]!.message };
  }
  if (diagnostics.length > 0) {
    return { ok: false, error: diagnostics[0]!.message };
  }
  return { ok: true };
}

/** Document-level validation of slot definitions and all instance fills. */
export function validateDocumentSlots(
  document: Document
): { ok: true } | { ok: false; message: string } {
  const componentIds = new Set(document.components.map((c) => c.id.value));
  for (const component of document.components) {
    for (const slot of component.slots ?? []) {
      if (slot.allowed_components) {
        for (const cid of slot.allowed_components) {
          if (!componentIds.has(cid.value)) {
            return {
              ok: false,
              message: `component ${component.id.value} slot '${slot.name}' references unknown allowed component '${cid.value}'`,
            };
          }
        }
      }
      const host = component.nodes.find((n) => n.id.value === slot.node_id.value);
      if (!host) {
        return {
          ok: false,
          message: `component ${component.id.value} slot '${slot.name}' host node '${slot.node_id.value}' not found`,
        };
      }
    }
  }
  const nodeIndex = lazyNodeIndex(document);
  for (const page of document.manifest.pages) {
    for (const node of page.nodes) {
      if (node.kind !== "instance") continue;
      const resolved = resolveInstanceSlots(document, node, nodeIndex);
      if (node.children.length > 0) {
        const component = node.component_ref
          ? document.components.find((c) => c.id.value === node.component_ref!.value)
          : undefined;
        const released = node.component_ref && slotComponent(document, node.component_ref.value);
        if (component && (component.slots ?? []).length === 0 && !(released && hasSlotIds(released))) {
          return {
            ok: false,
            message: `instance ${node.id.value} has child nodes but component ${component.id.value} declares no slots`,
          };
        }
      }
      const diag = resolved.diagnostics[0];
      if (diag) return { ok: false, message: diag.message };
    }
  }
  for (const component of document.components) {
    for (const node of component.nodes) {
      if (node.kind !== "instance" || node.children.length === 0) continue;
      const resolved = resolveInstanceSlots(document, node, nodeIndex);
      const diag = resolved.diagnostics[0];
      if (diag) return { ok: false, message: diag.message };
    }
  }
  return { ok: true };
}

const hidesContent = (role: string | null): boolean => role === "private" || role === "confidential";

export function buildDetachedSubtree(
  document: Document,
  instanceNode: Node,
  existingIds: ReadonlySet<string>
):
  | { ok: true; root: Node; children: Node[]; content: Array<{ id: Id; parent: Id }> }
  | { ok: false; error: string } {
  const theme = effectiveArtworkTheme(document);
  const resolved = resolveInstance(document, instanceNode, theme);
  if (!resolved.component_id) {
    return { ok: false, error: `instance ${instanceNode.id.value} has missing source` };
  }
  const component = document.components.find((c) => c.id.value === resolved.component_id!.value);
  if (!component) {
    return { ok: false, error: `component ${resolved.component_id.value} not found` };
  }
  if (resolved.resolved_nodes.length === 0) {
    return { ok: false, error: `component ${component.id.value} has no template nodes` };
  }

  const usedIds = new Set(existingIds);
  const idMap = new Map<string, Id>();
  idMap.set(component.root_node_id.value, { value: instanceNode.id.value });
  const layers = documentNodeIndex(document);
  const placement = slotPlacement(component, instanceNode.children.flatMap((child) => layers.get(child.value) ?? []));
  const fallback = placement.hidden;
  const kept = resolved.resolved_nodes.filter((item) => !fallback.has(item.template_node_id.value));

  for (const item of kept) {
    if (item.template_node_id.value === component.root_node_id.value) continue;
    const base = `${instanceNode.id.value}__detached__${item.template_node_id.value}`;
    let candidate = cutId(base);
    let suffix = 1;
    while (usedIds.has(candidate)) {
      const tag = `_${suffix}`;
      candidate = `${cutId(base, 128 - tag.length)}${tag}`;
      suffix += 1;
    }
    usedIds.add(candidate);
    idMap.set(item.template_node_id.value, { value: candidate });
  }

  let detachedRoot: Node | null = null;
  const detachedChildren: Node[] = [];

  for (const item of kept) {
    const concrete = deepClone(item.node);
    // A layer that shows another picture than the component's takes no description along.
    const template = component.nodes.find((node) => node.id.value === item.template_node_id.value);
    if (template) {
      const kept = keptAccessibility(concrete, template);
      if (kept) concrete.accessibility = kept;
      else delete concrete.accessibility;
    }
    concrete.paint = item.effective_paint;
    concrete.layout = item.effective_layout;
    // A family from a variable is already written on the layer as the face it is drawn with.
    const familyIsBound = boundTokenId(concrete, "font_family") !== null;
    if (item.effective_typography && concrete.text) {
      concrete.text.font_size = item.effective_typography.font_size;
      // A style may have a height that a layer's own value cannot have.
      if (textLineHeightError(item.effective_typography.line_height) === null) {
        concrete.text.line_height = item.effective_typography.line_height;
      }
      // A style that states no letter spacing leaves the layer's own.
      if (item.effective_typography.letter_spacing !== undefined) {
        concrete.text.letter_spacing = item.effective_typography.letter_spacing;
      }
      const { font_family, font_weight } = item.effective_typography;
      if (!familyIsBound) {
        concrete.text.font_id = isInter(font_family)
          ? interFace(font_weight).id
          : (projectFace(document.fonts, font_family, font_weight)?.id ?? font_family);
      }
    }
    // A nested instance stays one: it keeps its component, its variant and its values.
    const nested = concrete.kind === "instance" && item.template_node_id.value !== component.root_node_id.value;
    if (nested) {
      concrete.overrides = nestedValues(
        component,
        item.template_node_id.value,
        concrete.component_ref?.value,
        instanceNode.overrides,
        resolved.overridden_keys,
        document.tokens,
        document.components,
        item.node
      );
    } else {
      keepOwnLook(document, concrete, theme);
      concrete.overrides = {};
      concrete.component_ref = null;
      delete concrete.variant;
      delete concrete.variant_tokens;
    }
    concrete.children = concrete.children
      .map((cid) => idMap.get(cid.value))
      .filter((cid): cid is Id => cid !== undefined);
    // A mask and a boolean shape name other layers of the component: the detached ones.
    pointToCopies(concrete, (id) => idMap.get(id)?.value);

    if (item.template_node_id.value === component.root_node_id.value) {
      concrete.id = { value: instanceNode.id.value };
      if (concrete.kind === "instance") {
        concrete.kind = "frame";
      }
      concrete.name = instanceNode.name;
      // The content of the slot stays in the layer that takes the place of the instance, after its own layers; what
      // is in a slot frame goes into the copy of that frame below.
      const inFrames = new Set([...placement.into.values()].flat());
      concrete.children = [...concrete.children, ...instanceNode.children.filter((child) => !inFrames.has(child.value)).map((child) => ({ value: child.value }))];
      concrete.parent_id = instanceNode.parent_id ? { value: instanceNode.parent_id.value } : null;
      // An instance that is itself content of a slot leaves its place to the layer that replaces it.
      if (instanceNode.slot === undefined) delete concrete.slot;
      else concrete.slot = instanceNode.slot;
      // A hidden main layer hides the copy, so the layer that takes its place is hidden too.
      const mainShown = concrete.visible;
      concrete.visible = instanceNode.visible && mainShown;
      concrete.locked = instanceNode.locked;
      concrete.geometry = deepClone(instanceNode.geometry);
      // As large as it was seen: a side that filled or was its own keeps the instance's mode.
      // A percent size is a size: what the instance says itself stays. Read before its own modes go onto the layer.
      const sizeRel = instanceSizeRel(concrete, instanceNode);
      if (sizeRel) concrete.size_rel = sizeRel;
      else delete concrete.size_rel;
      concrete.size_mode = instanceSizeMode(concrete, instanceNode);
      // Where it stands is the instance's: its pins, its cells and what it says for a range of widths.
      if (instanceNode.placement) concrete.placement = deepClone(instanceNode.placement);
      else delete concrete.placement;
      if (instanceNode.grid_span) concrete.grid_span = deepClone(instanceNode.grid_span);
      else delete concrete.grid_span;
      if (instanceNode.grid_cell) concrete.grid_cell = deepClone(instanceNode.grid_cell);
      else delete concrete.grid_cell;
      const ranged = instanceRootOverrides({ width_overrides: concrete.width_overrides, visible: mainShown }, instanceNode);
      if (ranged) concrete.width_overrides = ranged;
      else delete concrete.width_overrides;
      delete concrete.own_size;
      // What is private stays private, whichever of the two said so.
      if (!hidesContent(concrete.semantic_role)) concrete.semantic_role = instanceNode.semantic_role ?? concrete.semantic_role;
      // Variables set on the instance layer stay on the layer that replaces it.
      for (const property of ["visible", "width", "height"] as const) {
        const id = instanceNode.token_bindings?.[property];
        if (id) concrete.token_bindings = { ...(concrete.token_bindings ?? {}), [property]: { value: id.value } };
        // A side the instance sizes itself is no longer sized by the component's variable.
        else if (property !== "visible" && (instanceNode.geometry[property] > 0 || ownsSide(instanceNode, property === "width" ? 0 : 1)) && concrete.token_bindings?.[property]) {
          const { [property]: _sized, ...rest } = concrete.token_bindings;
          concrete.token_bindings = rest;
        }
      }
      // The instance fades its component: the layer that stays carries both. A variable of the instance stays
      // bound where the component does not fade itself; else the product of the two is written.
      const faded = instanceNode.token_bindings?.opacity;
      const both = faded !== undefined && (concrete.opacity != null || concrete.token_bindings?.opacity !== undefined);
      const opacity = combinedOpacity(both ? boundNode(document, instanceNode, theme) : instanceNode, concrete);
      if (opacity === undefined) delete concrete.opacity;
      else concrete.opacity = opacity;
      if (instanceNode.surface?.on_content) concrete.surface = instanceSurface(instanceNode, concrete);
      if (both) delete concrete.token_bindings?.opacity;
      else if (faded) concrete.token_bindings = { ...(concrete.token_bindings ?? {}), opacity: { value: faded.value } };
      // The instance's own rows count before those of its component.
      if (instanceNode.export_settings?.length) concrete.export_settings = deepClone(instanceNode.export_settings);
      const said = mergedAccessibility(instanceNode.accessibility, concrete.accessibility);
      if (said) concrete.accessibility = said;
      else delete concrete.accessibility;
      // The instance's own link, when it has one, is written into the layer it becomes.
      if (instanceNode.link !== undefined && instanceNode.link !== null) {
        const link = normalizedLayerLink(instanceNode.link);
        if (link) concrete.link = link;
        else delete concrete.link;
      }
      // The instance's tag and role win over the component's; what the layer cannot hold is let go.
      const element = fittedElement(concrete.kind, mergedElement(instanceNode.element, concrete.element));
      if (element) concrete.element = element;
      else delete concrete.element;
      // A variable must not show what is hidden: neither the component's on a copy that is switched off, nor the
      // copy's own where the main layer is hidden for good.
      const variable = concrete.token_bindings?.visible?.value;
      const ofCopy = instanceNode.token_bindings?.visible?.value;
      if (variable && ((!instanceNode.visible && variable !== ofCopy) || (!mainShown && variable === ofCopy))) {
        const { visible: _shown, ...rest } = concrete.token_bindings!;
        concrete.token_bindings = rest;
      }
      detachedRoot = concrete;
    } else {
      const newId = idMap.get(item.template_node_id.value);
      if (!newId) return { ok: false, error: "missing detached child id" };
      concrete.id = newId;
      concrete.parent_id = concrete.parent_id
        ? (idMap.get(concrete.parent_id.value) ?? null)
        : null;
      detachedChildren.push(concrete);
    }
  }

  if (!detachedRoot) return { ok: false, error: "missing detached root node" };
  const content: Array<{ id: Id; parent: Id }> = instanceNode.children.map(({ value }) => ({ id: { value }, parent: { value: instanceNode.id.value } }));
  for (const [frame, ids] of placement.into) {
    const copy = detachedChildren.find((node) => node.id.value === idMap.get(frame)?.value);
    if (!copy) continue;
    copy.children = [...copy.children, ...ids.map((value) => ({ value }))];
    for (const item of content) if (ids.includes(item.id.value)) item.parent = { value: copy.id.value };
  }
  return { ok: true, root: detachedRoot, children: detachedChildren, content };
}
