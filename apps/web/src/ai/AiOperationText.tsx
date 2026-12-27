// A proposal in words: what an operation does, to which layer, and the new value when it is short.
import * as React from "react";
import { colorValueToHex, type ColorValue, type Operation } from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";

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

export function AiOperationText({ operation, names }: { operation: Operation; names: ReadonlyMap<string, string> }): React.ReactElement {
  const { t } = useI18n();
  const subject = subjectOf(operation, names);
  const detail = detailOf(t, operation);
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
