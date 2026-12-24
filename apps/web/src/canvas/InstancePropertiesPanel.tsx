import * as React from "react";
import type { Component, Node, ResolvedInstance } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { OverrideRow } from "./OverrideRow.tsx";

export interface InstancePropertiesPanelProps {
  component: Component;
  node: Node;
  resolved: ResolvedInstance;
  disabled: boolean;
  onSet: (name: string, value: boolean | string) => void;
  onReset: (name: string) => void;
}

/** DS05: typed component properties (boolean / text / select) with override + reset. */
export const InstancePropertiesPanel: React.FC<InstancePropertiesPanelProps> = ({
  component,
  node,
  resolved,
  disabled,
  onSet,
  onReset,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const properties = component.properties ?? [];
  if (properties.length === 0) return null;
  return (
    <div className="lh-inspector-rows" data-testid="instance-properties" role="group" aria-label={t("instProps.title")}>
      {properties.map((prop) => {
        const overridden = Object.prototype.hasOwnProperty.call(node.overrides, prop.name);
        const value = resolved.property_values[prop.name] ?? prop.default;
        const inputId = `${idPrefix}-prop-${prop.name}`;
        return (
          <OverrideRow
            key={prop.name}
            data-property-name={prop.name}
            htmlFor={inputId}
            name={prop.name}
            state={overridden ? t("instProps.overridden") : t("instProps.default")}
            reset={overridden ? { label: t("instProps.reset", { name: prop.name }), disabled, onReset: () => onReset(prop.name) } : null}
          >
            {prop.type === "boolean" && (
              <input
                id={inputId}
                type="checkbox"
                checked={value === true}
                disabled={disabled}
                onChange={(e) => onSet(prop.name, e.currentTarget.checked)}
              />
            )}
            {prop.type === "text" && (
              <input
                id={inputId}
                className="lh-inspector-input"
                value={typeof value === "string" ? value : ""}
                disabled={disabled}
                onChange={(e) => onSet(prop.name, e.currentTarget.value)}
              />
            )}
            {prop.type === "select" && (
              <select
                id={inputId}
                className="lh-inspector-input"
                value={typeof value === "string" ? value : ""}
                disabled={disabled}
                onChange={(e) => onSet(prop.name, e.currentTarget.value)}
              >
                {(prop.options ?? []).map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            )}
          </OverrideRow>
        );
      })}
    </div>
  );
};
