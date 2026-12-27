// V5-F05: under a field that a token fills: which token, the value that is seen, and when the field could
// not take the value as it is.

import type { Document, Node, TokenBindingProperty } from "@layouthero/core";
import { boundState, type BoundState } from "./boundValues.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useI18n } from "../i18n/index.ts";

export interface BoundNoteProps {
  document: Document;
  node: Node;
  properties: readonly TokenBindingProperty[];
  /** With the name of the field in front; off where the field stands right above. */
  named?: boolean;
}

export function BoundNote({ document, node, properties, named = true }: BoundNoteProps) {
  const { t, locale } = useI18n();
  const said = (value: BoundState["used"]): string => {
    if (typeof value === "number") return formatLocaleNumber(value, locale);
    if (typeof value === "boolean") return t(value ? "tokens.value.on" : "tokens.value.off");
    return `“${value.length > 60 ? `${value.slice(0, 60)}…` : value}”`;
  };
  return (
    <>
      {properties.map((property) => {
        const state = boundState(document, node, property);
        if (!state) return null;
        const about = { token: state.token, value: said(state.used) };
        return (
          <p className="lh-inspector-hint" data-bound={property} key={property}>
            {named ? t("inspector.variables.from", { field: t(`inspector.variables.field.${property}`), ...about }) : t("inspector.variables.value", about)}
            {state.raw !== state.used ? ` ${t("inspector.variables.adjusted", { raw: said(state.raw), value: said(state.used) })}` : ""}
          </p>
        );
      })}
    </>
  );
}
