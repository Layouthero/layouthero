import * as React from "react";
import {
  chosenComponentId,
  listNestedOverrideTargets,
  nestedValues,
  parseTarget,
  propertyKey,
  propertyTargets,
  resolveNestedOverridePath,
  type Component,
  type Document,
  type Node,
  type NestedOverrideTarget,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { OverrideRow } from "./OverrideRow.tsx";
import { PropertyControl } from "./PropertyControl.tsx";

export interface InstanceNestedPanelProps {
  document: Document;
  component: Component;
  node: Node;
  disabled: boolean;
  onSet: (key: string, value: unknown) => void;
  /** Takes back the values of these keys in one step; `named` says in the message which field it was. */
  onReset: (keys: string[], named: string) => void;
  /** Only the parts whose properties the author of the component shows, or only the others. */
  part?: "shown" | "other";
}

/** The parts inside a component that a copy can set, split by whether its author shows them. */
export function nestedParts(document: Document, component: Component, node: Node): { shown: NestedOverrideTarget[]; other: NestedOverrideTarget[]; orphaned: Array<{ key: string; orphaned: boolean }> } {
  const targets = listNestedOverrideTargets(component, document.components, node.overrides);
  const listed = component.nested_properties ?? [];
  const path = (target: NestedOverrideTarget) => target.path.map((item) => item.value).join("/");
  const orphaned = Object.keys(node.overrides)
    .filter((key) => key.includes("/"))
    .flatMap((key) => {
      const resolved = resolveNestedOverridePath(component, key, document.components, node.overrides);
      // A value for another choice of a swapped part waits for it: nothing is wrong with it.
      return resolved.ok || resolved.resting ? [] : [{ key, orphaned: resolved.orphaned }];
    });
  return { shown: targets.filter((target) => listed.includes(path(target))), other: targets.filter((target) => !listed.includes(path(target))), orphaned };
}

/**
 * A field of a part as it is drawn. A part shown in place of another takes values over by the names of properties,
 * so the value of a field can stand in the copy under the key of the component that was there first: `keys` are all
 * the keys of the copy that speak for the field. `styled` says that the text has styles another text would drop.
 */
function drawnField(document: Document, component: Component, node: Node, target: NestedOverrideTarget, field: NestedOverrideTarget["fields"][number]) {
  const byId = (id: string | undefined) => document.components.find((item) => item.id.value === id);
  let owner = component;
  let values = node.overrides;
  let first: Component | undefined;
  for (const { value: id } of target.path) {
    const layer = owner.nodes.find((item) => item.id.value === id)!;
    const chosen = chosenComponentId(owner, layer, values, document.components);
    values = nestedValues(owner, id, chosen, values, Object.keys(values), document.tokens, document.components);
    first = byId(layer.component_ref?.value);
    owner = byId(chosen)!;
  }
  const prefix = field.full_key.slice(0, field.full_key.length - field.key.length);
  const shownAs = owner.properties?.find((item) => propertyKey(item) === field.key);
  const carried = Object.keys(node.overrides).filter((key) => {
    if (first === owner || !key.startsWith(prefix) || key === field.full_key) return false;
    const from = first?.properties?.find((item) => propertyKey(item) === key.slice(prefix.length));
    return from !== undefined && from.name === shownAs?.name && from.type === shownAs.type;
  });
  const set = Object.prototype.hasOwnProperty.call(node.overrides, field.full_key);
  const paths = shownAs ? propertyTargets(shownAs) : [field.key];
  return {
    styled: field.type === "text" && paths.some((path) => (parseTarget(owner, path)?.layer.text?.runs?.length ?? 0) > 0),
    value: values[field.key] ?? field.default,
    overridden: set || carried.some((key) => JSON.stringify(node.overrides[key]) === JSON.stringify(values[field.key])),
    keys: set ? [field.full_key, ...carried] : carried,
  };
}

/**
 * DS07: override properties of component instances nested inside this instance, addressed by the
 * stable template-node ID path (names may repeat). Overrides whose path no longer resolves are listed
 * as orphaned with the reason and can be removed.
 */
export const InstanceNestedPanel: React.FC<InstanceNestedPanelProps> = ({
  document,
  component,
  node,
  disabled,
  onSet,
  onReset,
  part,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const parts = React.useMemo(() => nestedParts(document, component, node), [document, component, node]);
  const shown = part === "shown";
  const targets = shown ? parts.shown : part === "other" ? parts.other : [...parts.shown, ...parts.other];
  const orphaned = shown ? [] : parts.orphaned;
  if (targets.length === 0 && orphaned.length === 0) return null;
  return (
    <div
      className="lh-inspector-field"
      data-testid={shown ? "instance-shown-parts" : "instance-nested"}
      {...(shown ? {} : { role: "group", "aria-label": t("instNested.title") })}
    >
      {shown ? null : (
        <>
          <span className="lh-inspector-group-label">{t("instNested.title")}</span>
          <p className="lh-inspector-hint">{t("instNested.hint")}</p>
        </>
      )}
      {targets.map((target) => {
        const pathId = target.path.map((p) => p.value).join("/");
        const fields = target.fields;
        const partName = target.path_names.join(" › ");
        const drawn = new Map(fields.map((field) => [field.full_key, drawnField(document, component, node, target, field)]));
        const reset = (field: NestedOverrideTarget["fields"][number]) => onReset(drawn.get(field.full_key)!.keys, field.full_key);
        const control = (field: NestedOverrideTarget["fields"][number], inputId: string, name: string, labelled: boolean) => (
          <PropertyControl
            id={inputId}
            name={name}
            labelled={labelled}
            document={document}
            component={component}
            overrideKey={field.full_key}
            values={node.overrides}
            // A key with an id of its own may take a variable; an older one is keyed by its name.
            property={{ type: field.type, options: field.options, preferred: field.preferred, id: field.key === field.name ? undefined : field.key }}
            value={drawn.get(field.full_key)!.value}
            disabled={disabled}
            describedBy={drawn.get(field.full_key)!.styled ? `${inputId}-styles` : undefined}
            onSet={(next) => onSet(field.full_key, next)}
            onReset={() => reset(field)}
          />
        );
        const styles = (field: NestedOverrideTarget["fields"][number], inputId: string) =>
          drawn.get(field.full_key)!.styled ? (
            <p id={`${inputId}-styles`} className="lh-inspector-hint">
              {t("compprops.stylesLost")}
            </p>
          ) : null;
        // A part the author shows reads like the properties above it, under the name of the part.
        if (shown) {
          return (
            <div key={pathId} className="lh-inspector-rows" role="group" aria-label={partName} data-testid="nested-target" data-path={pathId}>
              <span className="lh-inspector-group-label">{partName}</span>
              {fields.map((field) => {
                const overridden = drawn.get(field.full_key)!.overridden;
                const inputId = `${idPrefix}-${field.full_key}`;
                return (
                  <React.Fragment key={field.full_key}>
                    <OverrideRow
                      htmlFor={inputId}
                      name={field.name}
                      state={overridden ? t("instProps.overridden") : t("instProps.default")}
                      reset={overridden ? { label: t("instNested.resetOf", { field: field.name, part: partName }), disabled, onReset: () => reset(field) } : null}
                    >
                      {control(field, inputId, t("instNested.fieldOf", { field: field.name, part: partName }), false)}
                    </OverrideRow>
                    {styles(field, inputId)}
                  </React.Fragment>
                );
              })}
            </div>
          );
        }
        return (
          <fieldset key={pathId} className="lh-override-row" data-testid="nested-target" data-path={pathId}>
            <legend>{`${partName} (${target.component_name})`}</legend>
            <p className="lh-inspector-hint">{t("instNested.path", { path: pathId })}</p>
            {fields.length === 0 && <p className="lh-inspector-hint">{t("instNested.noFields")}</p>}
            {fields.map((field) => {
              const overridden = drawn.get(field.full_key)!.overridden;
              const inputId = `${idPrefix}-${field.full_key}`;
              return (
                <div key={field.full_key} className="lh-override-row" data-nested-key={field.full_key}>
                  <div className="lh-inspector-token-row">
                    <label htmlFor={inputId}>
                      {field.name} {overridden ? t("instProps.overridden") : t("instProps.default")}
                    </label>
                    {overridden && (
                      <button
                        type="button"
                        className="lh-inspector-button"
                        disabled={disabled}
                        aria-label={t("instNested.reset", { field: field.name, path: pathId })}
                        onClick={() => reset(field)}
                      >
                        {t("instNested.resetShort")}
                      </button>
                    )}
                  </div>
                  {control(field, inputId, t("instNested.fieldName", { field: field.name, path: pathId }), false)}
                  {styles(field, inputId)}
                </div>
              );
            })}
          </fieldset>
        );
      })}
      {orphaned.length > 0 && (
        <div data-testid="nested-orphaned" role="group" aria-label={t("instNested.orphanedTitle")}>
          <strong>{t("instNested.orphanedTitle")}</strong>
          <ul className="lh-library-warnings">
            {orphaned.map((entry) => (
              <li key={entry.key} data-orphan-key={entry.key}>
                <code>{entry.key}</code>:{" "}
                {entry.orphaned ? t("instNested.orphanedReason") : t("instNested.invalidReason")}{" "}
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--danger"
                  disabled={disabled}
                  aria-label={t("instNested.remove", { key: entry.key })}
                  onClick={() => onReset([entry.key], entry.key)}
                >
                  {t("instNested.removeShort")}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
};
