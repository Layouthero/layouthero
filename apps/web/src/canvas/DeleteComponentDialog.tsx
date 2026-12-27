// V5-F10 (0.3.7, C012): delete a component, with everything that holds it listed first.
import * as React from "react";
import type { Component, Document } from "@layouthero/core";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import { deleteComponentCommand, deleteComponentPlan, describeDeletePlace, describeDeletePlaceGroup, groupDeletePlaces, type DeleteComponentResult } from "./deleteComponent.ts";
import "./deleteComponent.css";

export interface DeleteComponentDialogProps {
  open: boolean;
  document: Document;
  component: Component;
  onClose: () => void;
  /** Applies the batch; the text says why it could not. */
  onDelete: (built: Extract<DeleteComponentResult, { ok: true }>) => string | null;
}

export const DeleteComponentDialog: React.FC<DeleteComponentDialogProps> = ({ open, document, component, onClose, onDelete }) => {
  const { t, tCount } = useI18n();
  const [targetId, setTargetId] = React.useState("");
  const [said, setSaid] = React.useState<string | null>(null);
  const plan = React.useMemo(() => deleteComponentPlan(document, component.id.value), [document, component.id.value]);
  const others = document.components.filter((item) => item.id.value !== component.id.value);
  const title = t("delete.windowTitle", { name: component.name });

  if (!open) return null;
  const run = (action: "detach-and-delete" | "detach-only" | "replace") => {
    const built = deleteComponentCommand({
      document,
      componentId: component.id.value,
      action,
      ...(action === "replace" ? { targetComponentId: targetId } : {}),
    });
    if (!built.ok) {
      setSaid(built.message);
      return;
    }
    const fault = onDelete(built);
    if (fault === null) onClose();
    else setSaid(fault);
  };

  return (
    <EditorDialog open title={title} onClose={onClose} className="lh-editor-dialog--delete-component">
      <div className="lh-delete-component">
        <h2 tabIndex={-1} data-autofocus>{title}</h2>
        {plan.kind === "missing" ? null : plan.kind === "pinned-only" ? (
          <p role="alert">{t("delete.pinned")}</p>
        ) : plan.kind === "refused" ? (
          <div role="alert">
            {plan.places.length === 1 ? (
              <p>{describeDeletePlace(plan.places[0]!, component.name, t)}</p>
            ) : (
              (() => {
                let shown = 0;
                const groups = groupDeletePlaces(plan.places).map((group) => {
                  const described = describeDeletePlaceGroup(group.kind, group.places, component.name, t);
                  const items = described.items.slice(0, Math.max(0, 6 - shown));
                  shown += items.length;
                  return { heading: described.heading, items };
                });
                const total = groupDeletePlaces(plan.places).reduce((sum, group) => sum + group.places.length, 0);
                return (
                  <div className="lh-delete-component-places">
                    {groups.filter((group) => group.items.length > 0).map((group, index) => (
                      <div key={index}>
                        <p className="lh-delete-component-places-heading">{group.heading}</p>
                        <ul>{group.items.map((item, itemIndex) => <li key={itemIndex}>{item}</li>)}</ul>
                      </div>
                    ))}
                    {total > 6 ? <p>{tCount("delete.more", total - 6)}</p> : null}
                  </div>
                );
              })()
            )}
          </div>
        ) : (
          <>
            <p>{tCount("delete.holds", plan.instanceIds.length)}</p>
            {plan.variantLinks > 0 ? <p>{tCount("delete.links", plan.variantLinks)}</p> : null}
            {plan.hasSource ? <p>{t("delete.source")}</p> : null}
            <button type="button" className="lh-inspector-button lh-inspector-button--danger" onClick={() => run("detach-and-delete")}>
              {tCount("delete.detachDelete", plan.instanceIds.length)}
            </button>
            {others.length > 0 ? (
              <>
                <label className="lh-inspector-field">
                  {t("delete.replaceWith")}
                  <select className="lh-inspector-input" value={targetId} onChange={(event) => setTargetId(event.currentTarget.value)}>
                    <option value="">{t("delete.chooseComponent")}</option>
                    {others.map((item) => (
                      <option key={item.id.value} value={item.id.value}>{item.name}</option>
                    ))}
                  </select>
                </label>
                <button type="button" className="lh-inspector-button" disabled={!targetId} onClick={() => run("replace")}>
                  {tCount("delete.replaceAndDelete", plan.instanceIds.length)}
                </button>
              </>
            ) : null}
            <button type="button" className="lh-inspector-button" onClick={() => run("detach-only")}>
              {tCount("delete.detachOnly", plan.instanceIds.length)}
            </button>
          </>
        )}
        {said ? <p role="alert" className="lh-insert-fault">{said}</p> : null}
        <div className="lh-editor-dialog-actions">
          <button type="button" className="lh-button lh-button--ghost lh-button--compact" onClick={onClose}>
            {plan.kind === "ready" ? t("delete.cancel") : t("delete.close")}
          </button>
        </div>
      </div>
    </EditorDialog>
  );
};
