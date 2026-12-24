import * as React from "react";
import {
  listNestedOverrideTargets,
  resolveNestedOverridePath,
  type Component,
  type Document,
  type Node,
} from "@layouthero/core";
import { useI18n } from "../i18n/index.ts";

export interface InstanceNestedPanelProps {
  document: Document;
  component: Component;
  node: Node;
  disabled: boolean;
  onSet: (key: string, value: boolean | string) => void;
  onReset: (key: string) => void;
}

/** Text field that commits one override on Enter/blur and reverts on Escape. */
const CommitText: React.FC<{
  id: string;
  label: string;
  value: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}> = ({ id, label, value, disabled, onCommit }) => {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const commit = () => {
    if (draft !== value) onCommit(draft);
  };
  return (
    <input
      id={id}
      aria-label={label}
      className="lh-inspector-input"
      value={draft}
      data-idle={draft === value ? "" : undefined}
      disabled={disabled}
      onChange={(e) => setDraft(e.currentTarget.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.stopPropagation();
          setDraft(value);
        }
      }}
    />
  );
};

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
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  const targets = React.useMemo(
    () => listNestedOverrideTargets(component, document.components),
    [component, document.components],
  );
  const orphaned = React.useMemo(
    () =>
      Object.keys(node.overrides)
        .filter((key) => key.includes("/"))
        .flatMap((key) => {
          const resolved = resolveNestedOverridePath(component, key, document.components);
          return resolved.ok ? [] : [{ key, error: resolved.error, orphaned: resolved.orphaned }];
        }),
    [component, document.components, node.overrides],
  );
  if (targets.length === 0 && orphaned.length === 0) return null;
  return (
    <div className="lh-inspector-field" data-testid="instance-nested" role="group" aria-label={t("instNested.title")}>
      <span className="lh-inspector-group-label">{t("instNested.title")}</span>
      <p className="lh-inspector-hint">{t("instNested.hint")}</p>
      {targets.map((target) => {
        const pathId = target.path.map((p) => p.value).join("/");
        const fields = target.fields;
        return (
          <fieldset key={pathId} className="lh-override-row" data-testid="nested-target" data-path={pathId}>
            <legend>
              {target.path_names.join(" › ")} ({target.component_name})
            </legend>
            <p className="lh-inspector-hint">{t("instNested.path", { path: pathId })}</p>
            {fields.length === 0 && <p className="lh-inspector-hint">{t("instNested.noFields")}</p>}
            {fields.map((field) => {
              const overridden = Object.prototype.hasOwnProperty.call(node.overrides, field.full_key);
              const value = overridden
                ? node.overrides[field.full_key]
                : (target.template_overrides[field.name] ?? field.default);
              const inputId = `${idPrefix}-${field.full_key}`;
              const name = t("instNested.fieldName", { field: field.name, path: pathId });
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
                        onClick={() => onReset(field.full_key)}
                      >
                        {t("instNested.resetShort")}
                      </button>
                    )}
                  </div>
                  {field.type === "boolean" && (
                    <input
                      id={inputId}
                      aria-label={name}
                      type="checkbox"
                      checked={value === true}
                      disabled={disabled}
                      onChange={(e) => onSet(field.full_key, e.currentTarget.checked)}
                    />
                  )}
                  {field.type === "text" && (
                    <CommitText
                      id={inputId}
                      label={name}
                      value={typeof value === "string" ? value : ""}
                      disabled={disabled}
                      onCommit={(next) => onSet(field.full_key, next)}
                    />
                  )}
                  {field.type === "select" && (
                    <select
                      id={inputId}
                      aria-label={name}
                      className="lh-inspector-input"
                      value={typeof value === "string" ? value : ""}
                      disabled={disabled}
                      onChange={(e) => onSet(field.full_key, e.currentTarget.value)}
                    >
                      {(field.options ?? []).map((option) => (
                        <option key={option} value={option}>
                          {option}
                        </option>
                      ))}
                    </select>
                  )}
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
                  onClick={() => onReset(entry.key)}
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
