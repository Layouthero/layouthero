// A proposal in words: what an operation does, to which layer, and the new value when it is short.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Document, type Guide, type Id, type Node, type Operation } from "@layouthero/core";
import { operationTargetName, subjectName } from "./changeNames.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n, type I18n, type MessageKey } from "../i18n/index.ts";

type Translate = ReturnType<typeof useI18n>["t"];

type PatchOf<K extends Operation["kind"], F extends string> = Extract<Operation, { kind: K }> extends infer O ? (F extends keyof O ? keyof O[F] : never) : never;
/** What an operation names by its field. A field that comes with a later version has to get its name here. */
type ShownField = Exclude<keyof Node, "id"> | PatchOf<"UpdateNode", "patch"> | PatchOf<"SetWidthOverride", "set">;

/** Document fields of a layer that have a name for people. */
const FIELDS = {
  accessibility: "ai.field.accessibility",
  alias: "ai.field.alias",
  align_self: "ai.field.align_self",
  artwork_theme: "ai.field.artwork_theme",
  asset_ref: "ai.field.asset_ref",
  baseline_grid: "ai.field.baseline_grid",
  breakpoints: "ai.field.breakpoints",
  children: "ai.field.children",
  clip_content: "ai.field.clip_content",
  component_ref: "ai.field.component_ref",
  element: "ai.field.element",
  effect_style: "ai.field.effect_style",
  export_settings: "ai.field.export_settings",
  fill_color_opacity: "ai.field.fill_color_opacity",
  geometry: "ai.field.geometry",
  grid_cell: "ai.field.grid_cell",
  grid_span: "ai.field.grid_span",
  guides: "ai.field.guides",
  icon: "ai.field.icon",
  keeps_space: "ai.field.keeps_space",
  kind: "ai.field.kind",
  items: "ai.field.items",
  layout: "ai.field.layout",
  layout_grids: "ai.field.layout_grids",
  locked: "ai.field.locked",
  margin: "ai.field.margin",
  max: "ai.field.max",
  members: "ai.field.members",
  min: "ai.field.min",
  modes: "ai.field.modes",
  name: "ai.field.name",
  opacity: "ai.field.opacity",
  overrides: "ai.field.overrides",
  own_size: "ai.field.own_size",
  paint: "ai.field.paint",
  parent_id: "ai.field.parent_id",
  placement: "ai.field.placement",
  semantic_role: "ai.field.semantic_role",
  shape: "ai.field.shape",
  size: "ai.field.size",
  size_mode: "ai.field.size_mode",
  size_rel: "ai.field.size_rel",
  slot: "ai.field.slot",
  stack_order: "ai.field.stack_order",
  strokes_take_space: "ai.field.strokes_take_space",
  style: "ai.field.style",
  surface: "ai.field.surface",
  text: "ai.field.text",
  token_bindings: "ai.field.token_bindings",
  value: "ai.field.value",
  variant: "ai.field.variant",
  variant_tokens: "ai.field.variant_tokens",
  visible: "ai.field.visible",
  width_overrides: "ai.field.width_overrides",
  link: "ai.field.link",
} as const satisfies Record<ShownField, MessageKey> & Record<string, MessageKey>;

/** The names for people, each once. A field without one is "other settings": it is never left out, and never shown as it is stored. */
export const fieldNames = (t: Translate, fields: readonly string[]): string =>
  [...new Set(fields.map((field) => t(field.startsWith("override:") ? "ai.field.overrides" : field in FIELDS ? FIELDS[field as keyof typeof FIELDS] : "ai.field.other")))].join(", ");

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
      const quoted = (text: string) => ({ text: t("ai.op.quoted", { text: text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT)}…` : text }) });
      const characters = patch.text?.characters;
      if (characters !== undefined) return quoted(characters);
      // The words a screen reader will hear are accepted with the proposal, so they are shown.
      if (patch.accessibility !== undefined) {
        const said = patch.accessibility?.alt || patch.accessibility?.label;
        if (said) return quoted(said);
        if (patch.accessibility?.decorative) return { text: t("ai.value.decorative") };
        if (!patch.accessibility) return { text: t("ai.value.none") };
      }
      if (patch.paint?.kind === "solid") return solid(patch.paint);
      return { text: fieldNames(t, Object.keys(patch)) };
    }
    case "SetLanguage":
      return operation.language === null ? { text: t("ai.value.none") } : { text: operation.language };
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
  if (frame) return subjectName(t, names, frame.value, "frame");
  return t("ai.op.guide.page", { name: subjectName(t, names, page.value, "page") });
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

function siteFileBefore(before: Document | null | undefined, path: string): string | undefined {
  const lower = path.toLowerCase();
  return before?.manifest.site?.files?.find((file) => file.path.toLowerCase() === lower)?.text;
}

export function AiOperationText({ operation, names, before }: {
  operation: Operation;
  names: ReadonlyMap<string, string>;
  /** The document the proposal starts from: says which guide or site file a change is about. */
  before?: Document | null;
}): React.ReactElement {
  const { t, locale } = useI18n();
  const guide = isGuideOperation(operation) ? operation : null;
  const subject = guide ? guideOwner(t, guide.page_id, guide.node_id, names) : operationTargetName(t, operation, names, before);
  const detail = guide ? guideDetail(t, locale, guide, before, names) : detailOf(t, operation);
  const isSiteFile = operation.kind === "PutSiteFile" || operation.kind === "DeleteSiteFile";
  const previousFileText = isSiteFile ? siteFileBefore(before, operation.path) : undefined;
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
      {isSiteFile ? (
        <span className="lh-op-file-diff">
          {" "}
          <span className="lh-op-file-side" data-side="before">
            <strong>{t("ai.op.siteFile.before")}</strong>{" "}
            {previousFileText !== undefined ? <pre className="lh-op-file-text" tabIndex={0}>{previousFileText}</pre> : <span>{t("ai.value.none")}</span>}
          </span>
          {operation.kind === "PutSiteFile" ? (
            <span className="lh-op-file-side" data-side="after">
              {" "}
              <strong>{t("ai.op.siteFile.after")}</strong>{" "}
              <pre className="lh-op-file-text" tabIndex={0}>{operation.text}</pre>
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
