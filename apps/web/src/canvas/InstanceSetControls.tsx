import * as React from "react";
import { documentInUse, ownsKey, propertyKey, setComponents, type Component, type ComponentSet, type Document, type Node } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { overrideKeyLabel } from "./componentCommand.ts";
import { instanceSetState } from "./variantSetEdits.ts";
import "./variantSets.css";

/** Values that wait for another variant, in words: from the variant that has their layer or property. */
export function restingNames(document: Document, set: ComponentSet, component: Component, keys: readonly string[]): string {
  const others = setComponents(set, documentInUse(document).components);
  const named = (key: string) => {
    const owner = others.find((item) => ownsKey(item, key)) ?? component;
    return owner.properties?.find((property) => propertyKey(property) === key)?.name ?? overrideKeyLabel(owner, key);
  };
  return [...new Set(keys.map(named))].join(", ");
}

/**
 * The variant of an instance in the words of its set: one list or switch for every property of the set. A value that
 * has no variant of exactly this combination says which one stands in, and values that wait are named.
 */
export const InstanceSetControls: React.FC<{
  document: Document;
  node: Node;
  disabled: boolean;
  onChange: (axis: string, value: string) => void;
}> = ({ document, node, disabled, onChange }) => {
  const { t } = useI18n();
  const id = React.useId();
  const state = instanceSetState(document, node);
  if (!state) return null;
  const { set, component, axes, resting } = state;
  const standIn = (values: readonly string[]) => values.join(" / ");

  return (
    <div className="lh-inspector-rows" data-testid="instance-set-controls" role="group" aria-label={t("sets.title", { name: set.name })}>
      <p className="lh-inspector-group-label">{set.name}</p>
      {axes.map((axis) => {
        const off = axis.switchOn === null ? undefined : axis.choices.find((choice) => choice.value !== axis.switchOn);
        const missing = axis.choices.filter((choice) => choice.standsIn !== null);
        return (
          <React.Fragment key={axis.name}>
            <div className="lh-inspector-row">
              <label htmlFor={`${id}-${axis.name}`}>{axis.name}</label>
              {off ? (
                <span className="lh-inspector-token-row">
                  <label className="lh-check-target">
                    <input
                      id={`${id}-${axis.name}`}
                      type="checkbox"
                      checked={axis.value === axis.switchOn}
                      disabled={disabled}
                      aria-describedby={missing.length > 0 ? `${id}-${axis.name}-missing` : undefined}
                      onChange={(event) => onChange(axis.name, event.currentTarget.checked ? axis.switchOn! : off.value)}
                    />
                  </label>
                </span>
              ) : (
                <select
                  id={`${id}-${axis.name}`}
                  className="lh-inspector-input"
                  value={axis.value}
                  disabled={disabled}
                  aria-describedby={missing.length > 0 ? `${id}-${axis.name}-missing` : undefined}
                  onChange={(event) => onChange(axis.name, event.currentTarget.value)}
                >
                  {axis.choices.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.standsIn ? t("sets.choiceMissing", { value: choice.value, variant: standIn(choice.standsIn) }) : choice.value}
                    </option>
                  ))}
                </select>
              )}
            </div>
            {missing.length > 0 ? (
              <p id={`${id}-${axis.name}-missing`} className="lh-inspector-hint">
                {missing.map((choice) => t("sets.missingHint", { value: choice.value, variant: standIn(choice.standsIn!) })).join(" ")}
              </p>
            ) : null}
          </React.Fragment>
        );
      })}
      {resting.length > 0 ? (
        <p className="lh-inspector-hint" data-testid="instance-resting">
          {t("sets.resting", { count: resting.length, names: restingNames(document, set, component, resting) })}
        </p>
      ) : null}
    </div>
  );
};
