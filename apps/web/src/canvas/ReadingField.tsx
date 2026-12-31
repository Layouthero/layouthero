// What a screen reader hears of one layer (`export.reading.1`): what a picture shows, the name of a control, a
// landmark or a drawing, and whether a picture says nothing or a tab is the chosen one.
import * as React from "react";
import {
  MAX_ACCESSIBLE_LABEL, MAX_ALT_TEXT, normalizedAccessibility,
  type AccessibilitySettings, type Document, type Node,
} from "@layouthero/core";
import { accessibilityChoice } from "@layouthero/export";
import { useI18n } from "../i18n/index.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";
import "./element.css";

/**
 * A text that is stored when it is left, or with Enter, which keeps the keyboard in it; Escape takes back what was typed. A press on the canvas
 * can take the selection, and the field with it, without leaving the field first: what was typed is stored then.
 */
export const DraftText: React.FC<{
  value: string;
  maxLength: number;
  lines?: number;
  disabled: boolean;
  placeholder?: string | undefined;
  onCommit: (value: string) => void;
  "data-field": string;
  "aria-label"?: string;
}> = ({ value, maxLength, lines, disabled, placeholder, onCommit, ...rest }) => {
  const [draft, setDraft] = React.useState(value);
  React.useEffect(() => setDraft(value), [value]);
  const typed = React.useRef({ draft, value, onCommit });
  typed.current = { draft, value, onCommit };
  const commit = () => {
    const now = typed.current;
    if (now.draft === now.value) return;
    // Marked first, so that leaving and going away do not store it twice.
    now.value = now.draft;
    now.onCommit(now.draft);
  };
  const last = React.useRef(commit);
  last.current = commit;
  React.useLayoutEffect(() => () => last.current(), []);
  const props = {
    ...rest,
    className: "lh-inspector-input",
    value: draft,
    maxLength,
    placeholder,
    disabled,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(event.currentTarget.value),
    onBlur: commit,
    onKeyDown: (event: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        commit();
      } else if (event.key === "Escape" && draft !== value) {
        event.stopPropagation();
        setDraft(value);
      }
    },
  };
  return lines ? <textarea {...props} rows={lines} /> : <input {...props} />;
};

export const ReadingField: React.FC<{
  document: Document;
  node: Node;
  disabled: boolean;
  apply: (built: NodeCommandResult) => boolean;
}> = ({ document, node, disabled, apply }) => {
  const { t } = useI18n();
  const choice = React.useMemo(() => accessibilityChoice(document, node.id.value), [document, node.id.value]);
  if (!choice || !(choice.alt || choice.label || choice.decorative || choice.selected)) return null;
  const { record, inherited, needsOwn, withheld } = choice;

  const set = (change: AccessibilitySettings) => {
    const next = normalizedAccessibility({ ...record, ...change });
    // Nothing new to store, so no step to undo.
    if (JSON.stringify(next ?? null) === JSON.stringify(normalizedAccessibility(record) ?? null)) return;
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: [{ kind: "UpdateNode", id: node.id, patch: { accessibility: next ?? null } }],
      },
    });
  };
  // What the component says cannot be taken back on an instance.
  const hidden = record?.decorative === true || inherited?.decorative === true;
  const chosen = record?.selected === true || inherited?.selected === true;
  const fromComponent = (value: string | undefined) => (value === undefined ? undefined : t("reading.fromComponent", { text: value }));
  const note = hidden ? t("reading.decorative") : (record?.alt ?? record?.label);

  return (
    <InspectorSection id="reading" title={t("reading.heading")} open={choice.alt || Boolean(record) || needsOwn} note={note}>
      {needsOwn ? <p className="lh-inspector-hint" data-reading-needs role="status">{t("reading.needsOwn")}</p> : null}
      {choice.alt ? (
        <label className="lh-element-row">
          <span>{t("reading.alt")}</span>
          <DraftText key={`alt-${node.id.value}`} data-field="alt" lines={3} maxLength={MAX_ALT_TEXT} disabled={disabled || hidden} value={record?.alt ?? ""} placeholder={fromComponent(inherited?.alt)} onCommit={(alt) => set({ alt })} />
        </label>
      ) : null}
      {choice.label ? (
        <label className="lh-element-row">
          <span>{t("reading.label")}</span>
          <DraftText key={`label-${node.id.value}`} data-field="label" maxLength={MAX_ACCESSIBLE_LABEL} disabled={disabled} value={record?.label ?? ""} placeholder={fromComponent(inherited?.label)} onCommit={(label) => set({ label })} />
        </label>
      ) : null}
      {choice.decorative ? (
        <label className="lh-element-check">
          <input type="checkbox" data-field="decorative" checked={hidden} disabled={disabled || inherited?.decorative === true} onChange={(event) => set({ decorative: event.currentTarget.checked || undefined } as AccessibilitySettings)} />
          {t("reading.decorative")}
        </label>
      ) : null}
      {choice.selected ? (
        <label className="lh-element-check">
          <input type="checkbox" data-field="selected" checked={chosen} disabled={disabled || inherited?.selected === true} onChange={(event) => set({ selected: event.currentTarget.checked || undefined } as AccessibilitySettings)} />
          {t("reading.selected")}
        </label>
      ) : null}
      {withheld ? <p className="lh-inspector-hint" data-reading-private>{t("reading.private")}</p> : null}
    </InspectorSection>
  );
};
