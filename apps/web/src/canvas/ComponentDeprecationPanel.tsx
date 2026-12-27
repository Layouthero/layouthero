import * as React from "react";
import {
  componentDeprecationReport,
  parseId,
  suggestComponentSelection,
  type Component,
  type Document,
} from "@layouthero/core";
import { useStateOf } from "../components/useStateOf.ts";
import { useI18n } from "../i18n/index.ts";
import { updateComponentCommand, type ComponentCommandResult } from "./componentCommand.ts";

export interface ComponentDeprecationPanelProps {
  document: Document;
  component: Component;
  run: (built: ComponentCommandResult, okMsg: string) => boolean;
  onInsertReplacement: (replacement: Component) => void;
}

/** DS12: deprecation notice, replacement suggestion and editing for one component. */
export const ComponentDeprecationPanel: React.FC<ComponentDeprecationPanelProps> = ({
  document,
  component,
  run,
  onInsertReplacement,
}) => {
  const { t } = useI18n();
  const idPrefix = React.useId();
  // What is typed belongs to the note it stands in for: another component, or a note from outside, starts it again.
  const stored = component.deprecation;
  const of = JSON.stringify([component.id.value, stored?.message, stored?.date, stored?.replacement_id?.value]);
  const [message, setMessage] = useStateOf(of, stored?.message ?? "");
  const [date, setDate] = useStateOf(of, stored?.date ?? "");
  const [replacementId, setReplacementId] = useStateOf(of, stored?.replacement_id?.value ?? "");

  const deprecated = component.deprecation != null;
  const report = deprecated ? componentDeprecationReport(document, component.id) : null;
  const suggestion = suggestComponentSelection(document, component.id);
  const replacement =
    "suggested_id" in suggestion && suggestion.replacement_id
      ? (document.components.find((c) => c.id.value === suggestion.replacement_id) ?? null)
      : null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    run(
      updateComponentCommand({
        document,
        id: component.id.value,
        patch: {
          deprecation: {
            message: message.trim(),
            date: date.trim(),
            replacement_id: replacementId ? parseId(replacementId) : null,
          },
        },
      }),
      t("dep.msg.marked", { name: component.name }),
    );
  };

  return (
    <div className="lh-library-form" data-testid="component-deprecation" role="group" aria-label={t("dep.title")}>
      {report && "instance_ids" in report && (
        <div role="status" data-testid="deprecation-status">
          <p className="lh-library-warning">
            {t("dep.status", { date: report.date, message: report.message, count: report.instance_ids.length })}
          </p>
          {replacement ? (
            <p className="lh-inspector-hint" data-testid="deprecation-replacement">
              {t("dep.recommendedReplacement")} <strong>{replacement.name}</strong>{" "}
              <button
                type="button"
                className="lh-inspector-button"
                onClick={() => onInsertReplacement(replacement)}
              >
                {t("dep.insertReplacement", { name: replacement.name })}
              </button>
            </p>
          ) : (
            <p className="lh-inspector-hint" data-testid="deprecation-no-replacement">
              {t("dep.noReplacement")}
            </p>
          )}
        </div>
      )}
      <form onSubmit={submit}>
        <div className="lh-inspector-grid">
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-dep-msg`}>{t("dep.message")}</label>
            <input
              id={`${idPrefix}-dep-msg`}
              className="lh-inspector-input"
              value={message}
              onChange={(e) => setMessage(e.currentTarget.value)}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor={`${idPrefix}-dep-date`}>{t("dep.date")}</label>
            <input
              id={`${idPrefix}-dep-date`}
              className="lh-inspector-input"
              placeholder="2026-12-31"
              value={date}
              onChange={(e) => setDate(e.currentTarget.value)}
            />
          </div>
          <div className="lh-inspector-field lh-inspector-field--wide">
            <label htmlFor={`${idPrefix}-dep-repl`}>{t("dep.replacement")}</label>
            <select
              id={`${idPrefix}-dep-repl`}
              className="lh-inspector-input"
              value={replacementId}
              onChange={(e) => setReplacementId(e.currentTarget.value)}
            >
              <option value="">{t("dep.noReplacementOption")}</option>
              {document.components
                .filter((c) => c.id.value !== component.id.value)
                .map((c) => (
                  <option key={c.id.value} value={c.id.value}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
        </div>
        <button type="submit" className="lh-inspector-button">
          {deprecated ? t("dep.save") : t("dep.deprecate")}
        </button>
        {deprecated && (
          <button
            type="button"
            className="lh-inspector-button"
            onClick={() =>
              run(
                updateComponentCommand({ document, id: component.id.value, patch: { deprecation: null } }),
                t("dep.msg.restored", { name: component.name }),
              )
            }
          >
            {t("dep.undo")}
          </button>
        )}
      </form>
    </div>
  );
};
