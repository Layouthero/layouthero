// Explore: the value of one changed field, as a person reads it: a color with its swatch, a text, a size.
// What has no short form gives null, and the place around it says "changed" or shows a picture.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Document, type Layout, type Node, type NodeSurface, type Paint, type Placement, type TextBody, type Token, type TokenShadow, type TypographyValue } from "@layouthero/core";
import { pl, type MessageKey } from "../i18n/pl.ts";
import { useI18n } from "../i18n/index.ts";

type Translate = ReturnType<typeof useI18n>["t"];

export interface ReadableValue {
  text: string;
  color?: string;
}

const MAX_TEXT = 60;
const isColor = (value: unknown): value is ColorValue =>
  typeof value === "object" && value !== null && ["r", "g", "b", "a"].every((channel) => typeof (value as Record<string, unknown>)[channel] === "number");

/** Written as in the inspector. */
const color = (value: ColorValue): ReadableValue => ({ text: colorValueToHex(value).toUpperCase(), color: colorValueToHex(value) });

function findNode(document: Document, id: string): Node | undefined {
  for (const { nodes } of [...document.manifest.pages, ...document.components]) {
    const node = nodes.find((entry) => entry.id.value === id);
    if (node) return node;
  }
  return undefined;
}

function tokenValue(t: Translate, document: Document, token: Token | undefined): ReadableValue | null {
  let entry = token;
  for (let step = 0; entry?.alias && step < 8; step += 1) entry = document.tokens.find((other) => other.id.value === entry!.alias!.value);
  if (!entry) return null;
  return readableTokenValue(t, entry.kind.kind, entry.value);
}

const ENUM_PREFIX: Readonly<Record<string, string>> = {
  align_self: "layoutItem.align",
  align: "inspector.align",
  text_align: "inspector.textAlign",
  vertical_align: "inspector.textVertical",
  language: "inspector.textLanguage",
  wrap: "inspector.wrap",
  direction: "surface.text.direction",
  layout_kind: "inspector.layout",
  artwork_theme: "projects.theme",
  blend: "surface.blend",
  scale_mode: "surface.fill.scaleMode",
  stroke_align: "surface.stroke.align",
  cap: "surface.stroke.cap",
  join: "surface.stroke.join",
  text_case: "textStyle.case",
  token_kind: "tokens.kind",
  shadow_kind: "surface.shadow",
};

const ENUM_KEYS: Readonly<Record<string, Readonly<Record<string, MessageKey>>>> = {
  stacking: { first_on_top: "inspector.firstOnTop" },
  trim: { cap: "inspector.textTrim" },
  anchor: { start: "placement.kind.start.x", end: "placement.kind.end.x", center: "placement.kind.center", stretch: "placement.kind.stretch" },
  size_rel_of: { parent: "sizeRel.percentParent", main_frame: "sizeRel.percentMain" },
  distribute: { start: "inspector.align.start", center: "inspector.align.center", end: "inspector.align.end",
    between: "inspector.distribute.between", around: "inspector.distribute.around", evenly: "inspector.distribute.evenly" },
};

function enumText(t: Translate, field: string, value: string): string | undefined {
  const name = field === "align_content" ? "distribute" : field;
  const key = ENUM_KEYS[name]?.[value] ?? `${ENUM_PREFIX[name]}.${value}`;
  return Object.hasOwn(pl, key) ? t(key as MessageKey) : undefined;
}

/** The inspector's short form for the value of a design token. */
export function readableTokenValue(t: Translate, type: string, value: unknown): ReadableValue | null {
  if (type === "color" && isColor(value)) return color(value);
  if (type === "text_case" && typeof value === "string") {
    const text = enumText(t, "text_case", value);
    return text ? { text } : null;
  }
  if (type === "boolean" && typeof value === "boolean") {
    return { text: t(value ? "explore.value.yes" : "explore.value.no") };
  }
  if (type === "typography" && value && typeof value === "object" && "font_family" in value) {
    const typography = value as TypographyValue;
    return { text: `${typography.font_family}, ${typography.font_size} px · ${t("inspector.fontWeight")} ${typography.font_weight} · ${t("inspector.lineHeight")} ${typography.line_height}` };
  }
  if (type === "shadow" && Array.isArray(value)) {
    if (value.length === 0) return { text: t("explore.value.none") };
    const shadows = value as TokenShadow[];
    return { text: shadows.map((shadow) => [
      enumText(t, "shadow_kind", shadow.kind), color(shadow.color).text,
      `X ${shadow.offset_x} px, Y ${shadow.offset_y} px`,
      `${t("surface.shadow.blurShort")} ${shadow.blur} px`,
      `${t("surface.shadow.spreadShort")} ${shadow.spread} px`,
    ].join(" · ")).join(", ") };
  }
  if (typeof value === "number") return { text: type === "spacing" || type === "radius" ? `${value} px` : String(value) };
  if ((type === "spacing" || type === "radius") && value && typeof value === "object" && "value" in value && "unit" in value &&
    typeof value.value === "number" && (value.unit === "px" || value.unit === "rem")) return { text: `${value.value} ${value.unit}` };
  if ((type === "text" || type === "font_family") && typeof value === "string") return { text: value };
  return null;
}

function layoutText(t: Translate, layout: Layout): string {
  const name = t(`inspector.layout.${layout.kind}`);
  if (layout.kind === "none") return name;
  const { top, right, bottom, left } = layout.padding;
  const padding = top === right && right === bottom && bottom === left ? String(top) : `${top} ${right} ${bottom} ${left}`;
  return [
    name, t("explore.value.gap", { value: layout.gap }), t("explore.value.padding", { value: padding }),
    enumText(t, "align", layout.align),
    "distribute" in layout && layout.distribute ? enumText(t, "distribute", layout.distribute) : undefined,
    layout.kind === "wrap" && layout.align_content ? enumText(t, "align_content", layout.align_content) : undefined,
    "reverse" in layout && layout.reverse ? t("inspector.reverse") : undefined,
    layout.stacking ? enumText(t, "stacking", layout.stacking) : undefined,
    layout.baseline ? t("inspector.baseline") : undefined,
  ].filter(Boolean).join(", ");

}

const pair = ([a, b]: readonly [number, number]) => `${a} × ${b}`;

function readable(t: Translate, field: string, value: unknown): ReadableValue | null {
  if (value === null || value === undefined) return { text: t("explore.value.none") };
  if (field === "paint") {
    const paint = value as Paint;
    return paint.kind === "solid" ? color(paint) : { text: t("explore.value.none") };
  }
  if (field === "text") {
    const text = value as TextBody;
    const { characters } = text;
    return { text: [
      t("ai.op.quoted", { text: characters.length > MAX_TEXT ? `${characters.slice(0, MAX_TEXT)}…` : characters }),
      enumText(t, "text_align", text.justify ? "justify" : text.align ?? "auto"),
      enumText(t, "vertical_align", text.vertical_align ?? "top"),
      enumText(t, "wrap", text.wrap ?? "normal"),
      text.language ? enumText(t, "language", text.language) : undefined,
      text.trim ? enumText(t, "trim", text.trim) : undefined,
    ].filter(Boolean).join(", ") };

  }
  if (field === "layout") return { text: layoutText(t, value as Layout) };
  if (typeof value === "boolean") {
    return { text: t(field === "visible" ? value ? "history.did.shown" : "inspector.hidden" : value ? "explore.value.yes" : "explore.value.no") };
  }
  if (field === "surface") {
    const surface = value as NodeSurface;
    const modes = new Set([surface.blend?.mode, ...(surface.fills ?? []).map((fill) => fill.blend)].filter((mode) => mode !== undefined));
    const text = [...modes].map((mode) => enumText(t, "blend", mode) ?? t("explore.value.unrecognized")).join(", ");
    return text ? { text } : null;
  }
  if (field === "placement") {
    const placement = value as Placement;
    const axes = (["x", "y"] as const).map((axis) => {
      const pin = placement[axis];
      const key: MessageKey = pin.kind === "start" || pin.kind === "end" ? `placement.kind.${pin.kind}.${axis}` : `placement.kind.${pin.kind}`;
      const offset = pin.kind === "stretch" ? pair([pin.start, pin.end]) : pin.offset;
      return `${t(key)} ${offset}`;
    });
    return { text: axes.join(", ") };
  }
  if (field === "size_mode") return { text: (value as Node["size_mode"]).map((mode) => t(`inspector.sizeMode.${mode}`)).join(" × ") };
  if (field === "min" || field === "max") return { text: pair(value as [number, number]) };
  if (field === "size" || field === "geometry") {
    const { width, height, x, y } = value as Partial<Node["geometry"]>;
    if (width === undefined || height === undefined) return null;
    return { text: x === undefined || y === undefined ? pair([width, height]) : `${pair([width, height])}, x ${x}, y ${y}` };
  }
  if (field === "opacity" || field === "fill_color_opacity") return { text: `${Math.round((value as number) * 100)}%` };
  if (typeof value === "string") {
    const label = enumText(t, field, value);
    if (label) return { text: label };
    if (field === "blend") return { text: t("explore.value.unrecognized") };
  }
  // Other strings can be identifiers or internal codes.

  return typeof value === "number" || field === "name" ? { text: String(value) } : null;
}

/** The value of `field` of a layer or a token in a document. Null when it has no short form. */
export function valueOf(t: Translate, document: Document, targetId: string, field: string): ReadableValue | null {
  const node = findNode(document, targetId);
  const token = node ? undefined : document.tokens.find((entry) => entry.id.value === targetId);
  if (!node && !token) {
    if (field === "artwork_theme" && document.manifest.document_id.value === targetId) {
      return readable(t, field, document.manifest.artwork_theme ?? "light");
    }
    return { text: t("explore.value.none") };
  }
  if (token) {
    if (["value", "alias", "*create"].includes(field)) return tokenValue(t, document, token);
    return readable(t, field, (token as unknown as Record<string, unknown>)[field]);
  }
  if (field.startsWith("*")) return { text: t("explore.value.present") };
  if (field === "paint" || field === "token_bindings") {
    const bound = (node!.token_bindings as { fill?: { value: string } | null } | null | undefined)?.fill;
    const drawn = bound ? tokenValue(t, document, document.tokens.find((entry) => entry.id.value === bound.value)) : null;
    if (drawn) return drawn;
    if (field === "token_bindings") return null;
  }
  if (field.startsWith("width:")) {
    const last = field.lastIndexOf(":");
    const property = field.slice(last + 1);
    const range = field.slice("width:".length, last);
    const set = (node!.width_overrides ?? []).find((entry) => entry.range_ids.some((id) => id.value === range))?.set as Record<string, unknown> | undefined;
    return set && property in set ? readable(t, property, set[property]) : { text: t("explore.value.inherited") };
  }
  if (field === "strokes_take_space") return readable(t, field, node!.layout.kind !== "none" && node!.layout.strokes_take_space === true);
  return readable(t, field, (node as unknown as Record<string, unknown>)[field]);
}

export function ChangeValue({ value }: { value: ReadableValue }): React.ReactElement {
  return (
    <span className="lh-change-value">
      {value.color ? <span className="lh-op-swatch" aria-hidden="true" style={{ background: value.color }} data-testid="change-swatch" /> : null}
      {/* A code of a color reads from left to right in every language. */}
      {value.color ? <bdi dir="ltr">{value.text}</bdi> : value.text}
    </span>
  );
}
