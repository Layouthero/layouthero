// A proposal in words: what an operation does, to which layer, and the new value when it is short.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Document, type Guide, type Id, type Operation } from "@layouthero/core";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type I18n, type MessageKey } from "../i18n/index.ts";

type Translate = ReturnType<typeof useI18n>["t"];

/** Document fields of a layer that have a name for people. */
const FIELDS = {
  asset_ref: "ai.field.asset_ref",
  baseline_grid: "ai.field.baseline_grid",
  children: "ai.field.children",
  clip_content: "ai.field.clip_content",
  component_ref: "ai.field.component_ref",
  geometry: "ai.field.geometry",
  grid_span: "ai.field.grid_span",
  grid_cell: "ai.field.grid_cell",
  layout: "ai.field.layout",
  layout_grids: "ai.field.layout_grids",
  locked: "ai.field.locked",
  max: "ai.field.max",
  min: "ai.field.min",
  name: "ai.field.name",
  overrides: "ai.field.overrides",
  paint: "ai.field.paint",
  parent_id: "ai.field.parent_id",
  placement: "ai.field.placement",
  semantic_role: "ai.field.semantic_role",
  size_mode: "ai.field.size_mode",
  surface: "ai.field.surface",
  text: "ai.field.text",
  token_bindings: "ai.field.token_bindings",
  variant: "ai.field.variant",
  visible: "ai.field.visible",
  width_overrides: "ai.field.width_overrides",
} as const satisfies Record<string, MessageKey>;

/** A field without a name keeps its own: it is never left out. */
export const fieldNames = (t: Translate, fields: readonly string[]): string =>
  fields.map((field) => (field in FIELDS ? t(FIELDS[field as keyof typeof FIELDS]) : field)).join(", ");

interface Named {
  id?: { value: string };
  name?: string;
  value?: string;
}

/** What the operation is about: the thing it makes, or the thing it points at. */
function subjectOf(operation: Operation, names: ReadonlyMap<string, string>): string {
  const name = (id: string) => names.get(id)?.trim() || id;
  const part = operation as unknown as Record<string, Named | undefined>;
  const made = part.node ?? part.token ?? part.component ?? part.breakpoint ?? part.style;
  if (made?.id) return made.name?.trim() || name(made.id.value);
  const id = part.id?.value ?? part.instance_id?.value ?? part.node_id?.value;
  return id ? name(id) : "";
}

const MAX_TEXT = 60;
const isColor = (value: unknown): value is ColorValue => typeof value === "object" && value !== null && ["r", "g", "b", "a"].every((channel) => typeof (value as Record<string, unknown>)[channel] === "number");

function detailOf(t: Translate, operation: Operation): { text: string; color?: string } | null {
  const solid = (value: ColorValue) => {
    const text = colorValueToHex(value).toUpperCase();
    return { text, color: text };
  };
  switch (operation.kind) {
    case "SetStyle":
      return operation.paint.kind === "solid" ? solid(operation.paint) : null;
    case "CreateToken":
      return isColor(operation.token.value) ? solid(operation.token.value) : null;
    case "DefineBreakpoint":
    case "UpdateBreakpoint": {
      const { min_width: min, max_width: max } = operation.breakpoint;
      return { text: `${min}–${max ?? "∞"} px` };
    }
    case "UpdateNode": {
      const { patch } = operation;
      const characters = patch.text?.characters;
      if (characters !== undefined) return { text: t("ai.op.quoted", { text: characters.length > MAX_TEXT ? `${characters.slice(0, MAX_TEXT)}…` : characters }) };
      if (patch.paint?.kind === "solid") return solid(patch.paint);
      return { text: fieldNames(t, Object.keys(patch)) };
    }
    case "SetWidthOverride":
      return { text: fieldNames(t, Object.keys(operation.set)) };
    default:
      return null;
  }
}

type GuideOperation = Extract<Operation, { kind: "AddGuide" | "UpdateGuide" | "RemoveGuide" }>;
const isGuideOperation = (operation: Operation): operation is GuideOperation =>
  operation.kind === "AddGuide" || operation.kind === "UpdateGuide" || operation.kind === "RemoveGuide";

/** Whose guide: the frame by its name, or the page. A guide itself has no name. */
function guideOwner(t: Translate, page: Id, frame: Id | null | undefined, names: ReadonlyMap<string, string>): string {
  if (frame) return names.get(frame.value)?.trim() || frame.value;
  return t("ai.op.guide.page", { name: names.get(page.value)?.trim() || page.value });
}

/** The line a change or a removal is about, as it was before the proposal. */
function guideBefore(before: Document | null | undefined, operation: GuideOperation): Guide | undefined {
  if (operation.kind === "AddGuide") return operation.guide;
  const page = before?.manifest.pages.find((item) => item.id.value === operation.page_id.value);
  const owner = operation.node_id ? page?.nodes.find((node) => node.id.value === operation.node_id!.value) : page;
  return owner?.guides?.find((guide) => guide.id.value === operation.id.value);
}

function guideDetail(
  t: Translate,
  locale: I18n["locale"],
  operation: GuideOperation,
  before: Document | null | undefined,
  names: ReadonlyMap<string, string>,
): { text: string; color?: string } {
  const guide = guideBefore(before, operation);
  const line = guide
    ? t(guide.axis === "x" ? "ai.op.guide.vertical" : "ai.op.guide.horizontal", { position: formatLocaleNumber(guide.position, locale) })
    : "";
  const change = operation.kind === "UpdateGuide" ? operation : operation.kind === "AddGuide" ? operation.guide : null;
  const moved = operation.kind === "UpdateGuide" && operation.position !== undefined && operation.position !== guide?.position ? `→ ${formatLocaleNumber(operation.position, locale)}` : "";
  const parts = [[line, moved].filter(Boolean).join(" ")];
  if (operation.kind === "UpdateGuide") {
    if (operation.axis !== undefined) parts.push(t(operation.axis === "x" ? "ai.op.guide.toVertical" : "ai.op.guide.toHorizontal"));
    if (operation.to !== undefined) parts.push(t("ai.op.guide.movedTo", { owner: guideOwner(t, operation.page_id, operation.to, names) }));
  }
  if (change?.locked !== undefined) parts.push(t(change.locked ? "ai.op.guide.locked" : "ai.op.guide.unlocked"));
  const color = change?.color ? colorValueToHex(change.color).toUpperCase() : undefined;
  if (color) parts.push(t("ai.op.guide.color", { color }));
  else if (change?.color === null) parts.push(t("ai.op.guide.defaultColor"));
  return { text: parts.filter(Boolean).join(", "), ...(color ? { color } : {}) };
}

export function AiOperationText({ operation, names, before }: {
  operation: Operation;
  names: ReadonlyMap<string, string>;
  /** The document the proposal starts from: says which guide a change is about. */
  before?: Document | null;
}): React.ReactElement {
  const { t, locale } = useI18n();
  const guide = isGuideOperation(operation) ? operation : null;
  const subject = guide ? guideOwner(t, guide.page_id, guide.node_id, names) : subjectOf(operation, names);
  const detail = guide ? guideDetail(t, locale, guide, before, names) : detailOf(t, operation);
  return (
    <span className="lh-op" data-operation={operation.kind}>
      {t(`history.op.${operation.kind}`)}
      {subject ? (
        <>
          : <strong>{subject}</strong>
        </>
      ) : null}
      {detail ? (
        <>
          {" "}
          <span className="lh-op-detail">
            {detail.color ? <span className="lh-op-swatch" aria-hidden="true" style={{ background: detail.color }} /> : null}
            {detail.text}
          </span>
        </>
      ) : null}
    </span>
  );
}
