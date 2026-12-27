// V5-F10: the control of one property value on a copy, for its own properties and for those of parts inside it.
import * as React from "react";
import { scopeAllows, swapCycleIssue, tokenValueId, validateOverrideEntry, type Component, type ComponentPropertyType, type Document } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { CommitInput } from "./CommitInput.tsx";

export interface PropertyControlProps {
  id: string;
  /** The name of the value, as it is read out. */
  name: string;
  /** A label on the screen already names the field. */
  labelled?: boolean;
  document: Document;
  /** The component of the selected copy, and the key `SetOverride` takes there. */
  component: Component;
  overrideKey: string;
  /** What the copy holds, to check the value against. */
  values: Record<string, unknown>;
  property: { type: ComponentPropertyType; options?: string[]; preferred?: string[]; id?: string };
  value: unknown;
  disabled: boolean;
  describedBy?: string;
  onSet: (value: unknown) => void;
  onReset: () => void;
}

/** The tokens that can give a value of this kind and may be used there; none for a choice, a swap or an older property. */
function fitting(document: Document, property: PropertyControlProps["property"], held: string | null): Document["tokens"] {
  if (property.id === undefined || (property.type !== "text" && property.type !== "boolean")) return [];
  const scope = property.type === "text" ? "content" : null;
  // The one the copy already has stays in the list.
  return document.tokens.filter((token) => token.kind.kind === property.type && (token.id.value === held || scopeAllows(token, scope)));
}

export const PropertyControl: React.FC<PropertyControlProps> = (props) => {
  const { id, name, labelled, document, component, overrideKey, values, property, value, disabled, describedBy, onSet, onReset } = props;
  const { t } = useI18n();
  const named = { id, "aria-label": labelled ? undefined : name, "aria-describedby": describedBy };
  const bound = tokenValueId(value);
  const tokens = fitting(document, property, bound);

  // A token gives the value: it is named in place of the field.
  const tokenList = (controlId: string) => (
    <select
      id={controlId}
      className="lh-inspector-input"
      aria-label={t("compprops.token.of", { name })}
      value={bound ?? ""}
      disabled={disabled}
      onChange={(event) => (event.currentTarget.value ? onSet({ token_id: event.currentTarget.value }) : onReset())}
    >
      <option value="">{t("compprops.token.none")}</option>
      {tokens.map((token) => (
        <option key={token.id.value} value={token.id.value}>
          {token.name}
        </option>
      ))}
    </select>
  );
  if (bound !== null) return tokenList(id);

  let control: React.ReactNode;
  if (property.type === "boolean") {
    // The label around it is what a finger hits.
    control = (
      <label className="lh-check-target">
        <input {...named} type="checkbox" checked={value === true} disabled={disabled} onChange={(event) => onSet(event.currentTarget.checked)} />
      </label>
    );
  } else if (property.type === "text") {
    control = <CommitInput {...named} value={typeof value === "string" ? value : ""} disabled={disabled} onCommit={onSet} />;
  } else if (property.type === "select") {
    control = (
      <select {...named} className="lh-inspector-input" value={typeof value === "string" ? value : ""} disabled={disabled} onChange={(event) => onSet(event.currentTarget.value)}>
        {(property.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  } else {
    // Only what this part can be swapped to: nothing that would put a component inside itself.
    const fits = (id: string) =>
      validateOverrideEntry(component, overrideKey, id, document.tokens, document.components, values).ok &&
      swapCycleIssue(component.id.value, { ...values, [overrideKey]: id }, document.components) === null;
    const possible = document.components.filter((item) => item.id.value === value || fits(item.id.value));
    const preferred = (property.preferred ?? []).flatMap((wanted) => possible.find((item) => item.id.value === wanted) ?? []);
    const others = possible.filter((item) => !preferred.includes(item));
    const option = (item: Component) => (
      <option key={item.id.value} value={item.id.value}>
        {item.name}
      </option>
    );
    control = (
      <select {...named} className="lh-inspector-input" value={typeof value === "string" ? value : ""} disabled={disabled} onChange={(event) => onSet(event.currentTarget.value)}>
        {preferred.length > 0 ? (
          <>
            <optgroup label={t("compprops.swap.preferred")}>{preferred.map(option)}</optgroup>
            <optgroup label={t("compprops.swap.all")}>{others.map(option)}</optgroup>
          </>
        ) : (
          others.map(option)
        )}
      </select>
    );
  }
  if (tokens.length === 0) return <>{control}</>;
  return (
    <span className="lh-property-value">
      {control}
      {tokenList(`${id}-token`)}
    </span>
  );
};
