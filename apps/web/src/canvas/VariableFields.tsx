// V5-F05: the "Variables" part of the inspector, for one layer and for many. Each field names the
// variable it takes; "None" detaches it and the layer keeps what it shows.

import * as React from "react";
import type { Document, Node, TokenBindingProperty } from "@layouthero/core";
import { InspectorSection } from "./InspectorSection.tsx";
import { BoundNote } from "./BoundNote.tsx";
import { groupTokens, variableFields, COMMON_VARIABLE_FIELDS, MORE_VARIABLE_FIELDS, type VariableField } from "./variableEdits.ts";
import { useI18n } from "../i18n/index.ts";

/** A choice that no token id can be: the layers differ. */
const MIXED = " mixed";

export interface VariableFieldsProps {
  document: Document;
  nodes: readonly Node[];
  /** Fields that the inspector shows elsewhere. */
  without?: readonly TokenBindingProperty[];
  disabled: boolean;
  idPrefix: string;
  onBind: (property: TokenBindingProperty, tokenId: string | null) => void;
}

export function VariableFields({ document, nodes, without = [], disabled, idPrefix, onBind }: VariableFieldsProps) {
  const { t } = useI18n();
  const shownOf = (list: readonly TokenBindingProperty[]) => variableFields(document, nodes, list.filter((property) => !without.includes(property)));
  const common = shownOf(COMMON_VARIABLE_FIELDS);
  const more = shownOf(MORE_VARIABLE_FIELDS);
  if (common.length + more.length === 0) return null;
  const isSet = (field: VariableField) => field.mixed || field.tokenId !== null;
  const bound = [...common, ...more].filter(isSet);

  const row = (field: VariableField) => {
    const id = `${idPrefix}-variable-${field.property}`;
    return (
      <React.Fragment key={field.property}>
      <div className="lh-inspector-row">
        <label htmlFor={id}>{t("inspector.variables.tokenFor", { field: t(`inspector.variables.field.${field.property}`) })}</label>
        <select
          id={id}
          className="lh-inspector-input"
          data-variable-field={field.property}
          value={field.mixed ? MIXED : (field.tokenId ?? "")}
          disabled={disabled}
          onChange={(event) => onBind(field.property, event.currentTarget.value || null)}
        >
          {field.mixed ? (
            <option value={MIXED} disabled>
              {t("multi.mixed")}
            </option>
          ) : null}
          <option value="">{t("inspector.variables.none")}</option>
          {groupTokens(field.choices).map(({ group, tokens }) => {
            const options = tokens.map((token) => (
              <option key={token.id.value} value={token.id.value}>
                {token.name}
              </option>
            ));
            return group ? (
              <optgroup key={group} label={group}>
                {options}
              </optgroup>
            ) : (
              options
            );
          })}
        </select>
      </div>
      {nodes.length === 1 ? <BoundNote document={document} node={nodes[0]!} properties={[field.property]} named={false} /> : null}
      </React.Fragment>
    );
  };

  return (
    <InspectorSection
      id="variables"
      title={t("inspector.variables.heading")}
      open={bound.length > 0}
      note={bound.map((field) => t(`inspector.variables.field.${field.property}`)).join(", ")}
    >
      {common.map(row)}
      {more.length > 0 ? (
        <InspectorSection id="variables-more" title={t("inspector.variables.more")} open={more.some(isSet)}>
          {more.map(row)}
        </InspectorSection>
      ) : null}
    </InspectorSection>
  );
}
