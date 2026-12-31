// What one layer is in the exported code (`export.elements.1`): its tag, or "Automatic", and a role for what
// no tag says.
import * as React from "react";
import { ELEMENT_ROLES, normalizedElement, type Document, type ElementRole, type ElementSettings, type ElementTag, type Node } from "@layouthero/core";
import { elementChoice } from "@layouthero/export";
import { useI18n } from "../i18n/index.ts";
import { elementName, roleName, tagChoiceName } from "../i18n/elementNames.ts";
import { InspectorSection } from "./InspectorSection.tsx";
import type { NodeCommandResult } from "./nodeCommand.ts";
import "./element.css";

export const ElementField: React.FC<{
  document: Document;
  node: Node;
  disabled: boolean;
  apply: (built: NodeCommandResult) => boolean;
}> = ({ document, node, disabled, apply }) => {
  const { t } = useI18n();
  const choice = React.useMemo(() => elementChoice(document, node.id.value), [document, node.id.value]);
  if (!choice) return null;
  const { tags, automatic, written, record, inherited } = choice;

  const set = (next: ElementSettings) => {
    // A tag the layer no longer takes (an instance swapped to another kind) is not written again: the export
    // ignores it, and the document would refuse the whole record with it.
    const { tag, submit, ...rest } = next;
    const fits = tag === undefined || tags.includes(tag);
    apply({
      ok: true,
      batch: {
        expected_revision: document.manifest.revision,
        operations: [{ kind: "UpdateNode", id: node.id, patch: { element: normalizedElement(fits ? next : rest) ?? null } }],
      },
    });
  };
  const setTag = (tag: ElementTag | undefined) => {
    const { tag: _, submit, ...rest } = record ?? {};
    set({ ...rest, ...(tag ? { tag } : {}), ...(submit && (tag ?? automatic) === "button" ? { submit } : {}) });
  };

  const own = record?.tag;
  // Sending that the component says cannot be taken back on an instance.
  const sentByComponent = inherited?.submit === true;
  // A button by its role alone needs the tag written for the document to keep that it sends.
  const setSubmit = (send: boolean) => set({ ...record, ...(send && (own ?? inherited?.tag) !== "button" ? { tag: "button" as const } : {}), submit: send || undefined });
  // The heading names only what was chosen. "Paragraph" or "Box" there for every layer would read like the part
  // of that name below; what the export chooses by itself stands in the list.
  const note = record ? [elementName(t, own ?? (automatic as ElementTag)), record.role && roleName(t, record.role)].filter(Boolean).join(", ") : undefined;
  return (
    <InspectorSection id="element" title={t("element.heading")} open={Boolean(record)} note={note}>
      {tags.length > 0 ? (
        <label className="lh-element-row">
          <span>{t("element.tag")}</span>
          <select className="lh-inspector-input" data-element-tag value={own ?? ""} disabled={disabled} onChange={(event) => setTag((event.currentTarget.value || undefined) as ElementTag | undefined)}>
            <option value="">{t("element.automatic", { name: elementName(t, automatic as ElementTag) })}</option>
            {tags.map((tag) => (
              <option key={tag} value={tag}>{tagChoiceName(t, tag)}</option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="lh-element-row">
        <span>{t("element.role")}</span>
        <select className="lh-inspector-input" data-element-role value={record?.role ?? ""} disabled={disabled} onChange={(event) => set({ ...record, role: (event.currentTarget.value || undefined) as ElementRole | undefined })}>
          <option value="">{inherited?.role ? t("element.automatic", { name: roleName(t, inherited.role) }) : t("element.role.none")}</option>
          {ELEMENT_ROLES.map((role) => (
            <option key={role} value={role}>{roleName(t, role)}</option>
          ))}
        </select>
      </label>
      {written === "button" ? (
        <label className="lh-element-check">
          <input type="checkbox" data-element-submit checked={record?.submit === true || sentByComponent} disabled={disabled || sentByComponent} onChange={(event) => setSubmit(event.currentTarget.checked)} />
          {t("element.submit")}
        </label>
      ) : null}
      {own && written !== own ? <p className="lh-inspector-hint" data-element-written>{t("element.writtenAs", { name: elementName(t, written as ElementTag) })}</p> : null}
    </InspectorSection>
  );
};
