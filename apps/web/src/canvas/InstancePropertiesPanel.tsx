import * as React from "react";
import { parseTarget, propertyKey, propertyTargets, type Component, type Document, type Node, type ResolvedInstance } from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";
import { OverrideRow } from "./OverrideRow.tsx";
import { PropertyControl } from "./PropertyControl.tsx";
import "./componentProperties.css";

export interface InstancePropertiesPanelProps {
  document: Document;
  component: Component;
  node: Node;
  resolved: ResolvedInstance;
  disabled: boolean;
  onSet: (key: string, value: unknown) => void;
  onReset: (key: string) => void;
}

/** The properties of the component, by name and in the order of its author. */
export const InstancePropertiesPanel: React.FC<InstancePropertiesPanelProps> = ({ document, component, node, resolved, disabled, onSet, onReset }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const properties = component.properties ?? [];
  if (properties.length === 0) return null;
  return (
    <div className="lh-inspector-rows" data-testid="instance-properties" role="group" aria-label={t("instProps.title")}>
      {properties.map((prop) => {
        const key = propertyKey(prop);
        const overridden = Object.prototype.hasOwnProperty.call(node.overrides, key);
        const value = resolved.property_values[key] ?? prop.default;
        const inputId = `${idPrefix}-prop-${key}`;
        // Said before anything is typed: another text drops the styles inside the sentence.
        const styled = prop.type === "text" && propertyTargets(prop).some((target) => (parseTarget(component, target)?.layer.text?.runs?.length ?? 0) > 0);
        return (
          <React.Fragment key={key}>
            <OverrideRow
              data-property-name={prop.name}
              htmlFor={inputId}
              name={prop.name}
              state={overridden ? t("instProps.overridden") : t("instProps.default")}
              reset={overridden ? { label: t("instProps.reset", { name: prop.name }), disabled, onReset: () => onReset(key) } : null}
            >
              <PropertyControl
                id={inputId}
                name={prop.name}
                labelled
                document={document}
                component={component}
                overrideKey={key}
                values={node.overrides}
                property={prop}
                value={value}
                disabled={disabled}
                describedBy={styled ? `${inputId}-styles` : undefined}
                onSet={(next) => onSet(key, next)}
                onReset={() => onReset(key)}
              />
            </OverrideRow>
            {styled ? (
              <p id={`${inputId}-styles`} className="lh-inspector-hint">
                {t("compprops.stylesLost")}
              </p>
            ) : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};
