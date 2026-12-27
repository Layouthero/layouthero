// V5-F10: where the author of a component makes and looks after its properties: on the layers of the source for
// one layer at a time, and as one list at the component.
import * as React from "react";
import { ArrowDown, ArrowUp, Trash2, X } from "lucide-react";
import {
  listNestedOverrideTargets,
  MAX_PROPERTY_NAME,
  propertyKey,
  propertyTargets,
  validateOverrideEntry,
  type Component,
  type ComponentProperty,
  type ComponentPropertyType,
  type Document,
  type Node,
  type Operation,
  type PropertyField,
} from "@layouthero/core";
import { useI18n, type MessageKey } from "../i18n/index.ts";
import { CommitInput } from "./CommitInput.tsx";
import {
  addChoice,
  addProperty,
  attachProperty,
  detachProperty,
  drivenBy,
  fieldsOf,
  kindsFor,
  moveProperty,
  removeChoice,
  removeProperty,
  renameChoice,
  renameProperty,
  setPreferred,
  setSwitch,
  showNested,
} from "./componentPropertyEdits.ts";
import "./componentProperties.css";

export const KIND_LABELS: Record<ComponentPropertyType, MessageKey> = {
  text: "compprops.kind.text",
  boolean: "compprops.kind.boolean",
  select: "compprops.kind.select",
  instance: "compprops.kind.instance",
};

const FIELD_LABELS: Record<PropertyField, MessageKey> = {
  "text.characters": "compprops.field.text",
  visible: "compprops.field.visible",
  component: "compprops.field.component",
};

const NEW_LABELS: Record<ComponentPropertyType, MessageKey> = {
  text: "compprops.new.text",
  boolean: "compprops.new.boolean",
  select: "compprops.new.select",
  instance: "compprops.new.instance",
};

export interface PropertyEditing {
  document: Document;
  component: Component;
  disabled: boolean;
  /** Runs one change; a change that takes something in use away is asked about first. */
  change: (operations: Operation[], done: string) => void;
}

/** The values of one layer of the component, each with the property that drives it. */
export const LayerProperties: React.FC<PropertyEditing & { layer: Node }> = ({ document, component, layer, disabled, change }) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  // What the list of a layer's field shows. Choosing does nothing by itself: arrows of a keyboard walk a closed list.
  const [picked, setPicked] = React.useState<Record<string, string>>({});
  // The field whose list turns into the name of its property, so that the focus follows.
  const added = React.useRef<string | null>(null);
  React.useEffect(() => {
    const made = added.current ? window.document.getElementById(added.current) : null;
    if (!(made instanceof HTMLInputElement)) return;
    added.current = null;
    made.focus();
  });
  const fields = fieldsOf(component, layer);
  if (fields.length === 0) return <p className="lh-inspector-hint">{t("compprops.layer.nothing")}</p>;
  return (
    <div className="lh-inspector-rows" data-testid="layer-properties">
      {fields.map((field) => {
        const id = `${idPrefix}-${field}`;
        const what = t(FIELD_LABELS[field]);
        const property = drivenBy(component, layer.id.value, field);
        if (property) {
          const key = propertyKey(property);
          return (
            <div key={field} className="lh-inspector-row" data-layer-field={field}>
              <label htmlFor={id}>{what}</label>
              <span className="lh-inspector-token-row">
                <CommitInput
                  id={id}
                  value={property.name}
                  disabled={disabled}
                  onCommit={(name) => change(renameProperty(document, component, key, name), t("compprops.done.renamed", { name }))}
                />
                <button
                  type="button"
                  className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                  disabled={disabled}
                  title={t("compprops.detach", { name: property.name })}
                  aria-label={t("compprops.detach", { name: property.name })}
                  onClick={() => change(detachProperty(document, component, key, layer.id.value, field), t("compprops.done.detached", { name: property.name, layer: layer.name }))}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </span>
            </div>
          );
        }
        const existing = (component.properties ?? []).filter((item) => kindsFor(field).includes(item.type));
        const slot = `${layer.id.value}.${field}`;
        const chosen = picked[slot] ?? "";
        const add = () => {
          if (!chosen) return;
          added.current = id;
          setPicked((now) => ({ ...now, [slot]: "" }));
          if (chosen.startsWith("new:")) {
            change(addProperty(document, component, layer, chosen.slice(4) as ComponentPropertyType), t("compprops.done.added", { layer: layer.name }));
          } else {
            const name = existing.find((item) => propertyKey(item) === chosen)!.name;
            change(attachProperty(document, component, chosen, layer.id.value, field), t("compprops.done.attached", { name, layer: layer.name }));
          }
        };
        return (
          <div key={field} className="lh-inspector-row" data-layer-field={field}>
            <label htmlFor={id}>{what}</label>
            <span className="lh-inspector-token-row">
              <select
                id={id}
                className="lh-inspector-input"
                value={chosen}
                disabled={disabled}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  added.current = null;
                  setPicked((now) => ({ ...now, [slot]: value }));
                }}
              >
                <option value="">{t("compprops.none")}</option>
                {kindsFor(field).map((kind) => (
                  <option key={kind} value={`new:${kind}`}>
                    {t(NEW_LABELS[kind])}
                  </option>
                ))}
                {existing.length > 0 && (
                  <optgroup label={t("compprops.existing")}>
                    {existing.map((item) => (
                      <option key={propertyKey(item)} value={propertyKey(item)}>
                        {item.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              <button type="button" className="lh-inspector-button" disabled={disabled || !chosen} aria-label={t("compprops.addFor", { what })} onClick={add}>
                {t("compprops.choice.add")}
              </button>
            </span>
          </div>
        );
      })}
    </div>
  );
};

const Choices: React.FC<PropertyEditing & { property: ComponentProperty }> = ({ document, component, property, disabled, change }) => {
  const { t } = useI18n();
  const [added, setAdded] = React.useState("");
  const key = propertyKey(property);
  const options = property.options ?? [];
  const add = () => {
    const word = added.trim();
    if (!word) return;
    setAdded("");
    change(addChoice(document, component, key, word), t("compprops.done.choiceAdded", { choice: word }));
  };
  return (
    <details className="lh-property-more" data-testid="property-choices">
      <summary>{t("compprops.choices", { count: options.length })}</summary>
      <ul>
        {options.map((option, index) => (
          // By its place, so that the field and its focus stay when the word changes.
          <li key={index}>
            <CommitInput
              aria-label={t("compprops.choice.name", { number: index + 1, name: property.name })}
              value={option}
              disabled={disabled}
              onCommit={(word) => change(renameChoice(document, component, key, option, word.trim()), t("compprops.done.choiceRenamed", { choice: word.trim() }))}
            />
            <button
              type="button"
              className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
              disabled={disabled || options.length === 1}
              title={t("compprops.choice.remove", { choice: option })}
              aria-label={t("compprops.choice.remove", { choice: option })}
              onClick={() => change(removeChoice(document, component, key, option), t("compprops.done.choiceRemoved", { choice: option }))}
            >
              <X size={14} aria-hidden="true" />
            </button>
          </li>
        ))}
        <li>
          <input
            className="lh-inspector-input"
            aria-label={t("compprops.choice.new", { name: property.name })}
            placeholder={t("compprops.choice.placeholder")}
            value={added}
            disabled={disabled}
            onChange={(event) => setAdded(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              add();
            }}
          />
          <button type="button" className="lh-inspector-button" disabled={disabled || !added.trim()} onClick={add}>
            {t("compprops.choice.add")}
          </button>
        </li>
      </ul>
    </details>
  );
};

const Preferred: React.FC<PropertyEditing & { property: ComponentProperty }> = ({ document, component, property, disabled, change }) => {
  const { t } = useI18n();
  const key = propertyKey(property);
  const chosen = property.preferred ?? [];
  // Only what a copy could be swapped to: not this component, and nothing that has it inside.
  const possible = document.components.filter((item) => item.id.value !== component.id.value && validateOverrideEntry(component, key, item.id.value, document.tokens, document.components).ok);
  return (
    <details className="lh-property-more" data-testid="property-preferred">
      <summary>{t("compprops.preferred", { count: chosen.length })}</summary>
      <p className="lh-inspector-hint">{t("compprops.preferred.hint")}</p>
      <ul>
        {possible.map((item) => (
          <li key={item.id.value}>
            <label className="lh-property-check">
              <input
                type="checkbox"
                checked={chosen.includes(item.id.value)}
                disabled={disabled}
                onChange={(event) =>
                  change(
                    setPreferred(document, component, key, event.currentTarget.checked ? [...chosen, item.id.value] : chosen.filter((id) => id !== item.id.value)),
                    t("compprops.done.preferred", { name: property.name }),
                  )
                }
              />
              <span>{item.name}</span>
            </label>
          </li>
        ))}
      </ul>
    </details>
  );
};

/** All properties of a component in their order, the nested layers whose properties show, and the switches. */
export const PropertyList: React.FC<PropertyEditing> = (editing) => {
  const { document, component, disabled, change } = editing;
  const { t } = useI18n();
  const idPrefix = React.useId();
  const properties = component.properties ?? [];
  const nested = React.useMemo(() => listNestedOverrideTargets(component, document.components).filter((target) => target.fields.length > 0), [component, document.components]);
  const shown = component.nested_properties ?? [];
  const axes = (component.variant_axes ?? []).filter((axis) => axis.values.length === 2);
  return (
    <div className="lh-property-list" data-testid="property-list">
      {properties.length === 0 ? (
        <p className="lh-inspector-hint">{t("compprops.empty")}</p>
      ) : (
        <ol aria-label={t("compprops.list", { name: component.name })}>
          {properties.map((property, index) => {
            const key = propertyKey(property);
            const layers = propertyTargets(property).length;
            return (
              <li key={key} data-property={property.name}>
                <div className="lh-property-head">
                  <CommitInput
                    aria-label={t("compprops.name", { name: property.name })}
                    value={property.name}
                    disabled={disabled}
                    onCommit={(name) => change(renameProperty(document, component, key, name.slice(0, MAX_PROPERTY_NAME)), t("compprops.done.renamed", { name }))}
                  />
                  <button
                    type="button"
                    className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                    disabled={disabled || index === 0}
                    title={t("compprops.up", { name: property.name })}
                    aria-label={t("compprops.up", { name: property.name })}
                    onClick={() => change(moveProperty(document, component, key, -1), t("compprops.done.moved", { name: property.name }))}
                  >
                    <ArrowUp size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                    disabled={disabled || index === properties.length - 1}
                    title={t("compprops.down", { name: property.name })}
                    aria-label={t("compprops.down", { name: property.name })}
                    onClick={() => change(moveProperty(document, component, key, 1), t("compprops.done.moved", { name: property.name }))}
                  >
                    <ArrowDown size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="lh-inspector-button lh-inspector-button--icon lh-surface-tool"
                    disabled={disabled}
                    title={t("compprops.remove", { name: property.name })}
                    aria-label={t("compprops.remove", { name: property.name })}
                    onClick={() => change(removeProperty(document, component, key), t("compprops.done.removed", { name: property.name }))}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                  </button>
                </div>
                <p className="lh-inspector-hint">
                  {t(KIND_LABELS[property.type])}
                  {" · "}
                  {layers === 0 ? t("compprops.noLayer") : t("compprops.layers", { count: layers })}
                </p>
                {property.type === "select" && <Choices {...editing} property={property} />}
                {property.type === "instance" && <Preferred {...editing} property={property} />}
              </li>
            );
          })}
        </ol>
      )}

      {nested.length > 0 && (
        <details className="lh-property-more" data-testid="property-nested">
          <summary>{t("compprops.nested", { count: shown.length })}</summary>
          <p className="lh-inspector-hint">{t("compprops.nested.hint")}</p>
          <ul>
            {nested.map((target) => {
              const path = target.path.map((part) => part.value).join("/");
              return (
                <li key={path}>
                  <label className="lh-property-check">
                    <input
                      type="checkbox"
                      checked={shown.includes(path)}
                      disabled={disabled}
                      onChange={(event) => change(showNested(component, path, event.currentTarget.checked), t("compprops.done.nested", { layer: target.path_names.join(" › ") }))}
                    />
                    <span>
                      {target.path_names.join(" › ")} ({target.component_name})
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {axes.map((axis) => {
        const id = `${idPrefix}-switch-${axis.name}`;
        return (
          <div key={axis.name} className="lh-inspector-row lh-inspector-row--wide" data-switch-axis={axis.name}>
            <label htmlFor={id}>{t("compprops.switch", { axis: axis.name })}</label>
            <select
              id={id}
              className="lh-inspector-input"
              value={axis.switch_on ?? ""}
              disabled={disabled}
              onChange={(event) => change(setSwitch(component, axis.name, event.currentTarget.value || null), t("compprops.done.switch", { axis: axis.name }))}
            >
              <option value="">{t("compprops.switch.list")}</option>
              {axis.values.map((value) => (
                <option key={value} value={value}>
                  {t("compprops.switch.on", { value })}
                </option>
              ))}
            </select>
          </div>
        );
      })}
    </div>
  );
};
