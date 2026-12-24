// Explore: the value of one changed field, as a person reads it: a color with its swatch, a text, a size.
// What has no short form gives null, and the place around it says "changed" or shows a picture.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Document, type Layout, type Node, type Paint, type Token } from "@layouthero/core";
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

function tokenValue(document: Document, token: Token | undefined): ReadableValue | null {
  let entry = token;
  for (let step = 0; entry?.alias && step < 8; step += 1) entry = document.tokens.find((other) => other.id.value === entry!.alias!.value);
  if (!entry) return null;
  if (isColor(entry.value)) return color(entry.value);
  return typeof entry.value === "number" || typeof entry.value === "string" ? { text: String(entry.value) } : null;
}

function layoutText(t: Translate, layout: Layout): string {
  const name = t(`inspector.layout.${layout.kind}`);
  if (layout.kind === "none") return name;
  const { top, right, bottom, left } = layout.padding;
  const padding = top === right && right === bottom && bottom === left ? String(top) : `${top} ${right} ${bottom} ${left}`;
  return [name, t("explore.value.gap", { value: layout.gap }), t("explore.value.padding", { value: padding })].join(", ");
}

const pair = ([a, b]: readonly [number, number]) => `${a} × ${b}`;

function readable(t: Translate, field: string, value: unknown): ReadableValue | null {
  if (value === null || value === undefined) return { text: t("explore.value.none") };
  if (field === "paint") {
    const paint = value as Paint;
    return paint.kind === "solid" ? color(paint) : { text: t("explore.value.none") };
  }
  if (field === "text") {
    const { characters } = value as { characters: string };
    return { text: t("ai.op.quoted", { text: characters.length > MAX_TEXT ? `${characters.slice(0, MAX_TEXT)}…` : characters }) };
  }
  if (field === "layout") return { text: layoutText(t, value as Layout) };
  if (field === "visible" || field === "locked") return { text: t(value ? "explore.value.yes" : "explore.value.no") };
  if (field === "size_mode") return { text: (value as Node["size_mode"]).map((mode) => t(`inspector.sizeMode.${mode}`)).join(" × ") };
  if (field === "min" || field === "max") return { text: pair(value as [number, number]) };
  if (field === "size" || field === "geometry") {
    const { width, height, x, y } = value as Partial<Node["geometry"]>;
    if (width === undefined || height === undefined) return null;
    return { text: x === undefined || y === undefined ? pair([width, height]) : `${pair([width, height])}, x ${x}, y ${y}` };
  }
  return typeof value === "string" || typeof value === "number" ? { text: String(value) } : null;
}

/** The value of `field` of a layer or a token in a document. Null when it has no short form. */
export function valueOf(t: Translate, document: Document, targetId: string, field: string): ReadableValue | null {
  const node = findNode(document, targetId);
  const token = node ? undefined : document.tokens.find((entry) => entry.id.value === targetId);
  if (!node && !token) return { text: t("explore.value.none") };
  if (token) {
    if (["value", "alias", "*create"].includes(field)) return tokenValue(document, token);
    return readable(t, field, (token as unknown as Record<string, unknown>)[field]);
  }
  if (field.startsWith("*")) return { text: t("explore.value.present") };
  if (field === "paint" || field === "token_bindings") {
    const bound = (node!.token_bindings as { fill?: { value: string } | null } | null | undefined)?.fill;
    const drawn = bound ? tokenValue(document, document.tokens.find((entry) => entry.id.value === bound.value)) : null;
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
