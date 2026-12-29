// V5-F11 (0.4.10): Save as style, from the command list. The same look `StyleFields` saves, in one step.
import * as React from "react";
import { STYLE_FIELD, STYLE_KINDS, type Node, type Operation, type StyleKind } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { Button } from "../components/Button.tsx";
import { useI18n } from "../i18n/index.ts";
import { canIncludeCorners, styleFrom } from "./styleEdits.ts";

export interface SaveStyleDialogProps {
  node: Node;
  onClose: () => void;
  apply: (operations: Operation[], message: string) => boolean;
}

export function SaveStyleDialog({ node, onClose, apply }: SaveStyleDialogProps) {
  const { t } = useI18n();
  const kinds = STYLE_KINDS.filter((kind) => styleFrom(node, kind, "-") !== null);
  const [kind, setKind] = React.useState<StyleKind>(kinds[0] ?? "appearance");
  const [name, setName] = React.useState("");
  const [includeCorners, setIncludeCorners] = React.useState(kinds[0] ? canIncludeCorners(node, kinds[0]) : false);
  const showCorners = canIncludeCorners(node, kind);
  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    const style = styleFrom(node, kind, trimmed, { includeCorners });
    if (!style) return;
    const operations: Operation[] = [
      { kind: "CreateStyle", style },
      { kind: "UpdateNode", id: node.id, patch: { [STYLE_FIELD[kind]]: style.id.value } },
    ];
    if (apply(operations, t("styles.saved", { name: trimmed }))) onClose();
  };
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title={t("saveStyle.title")}
      actions={
        <>
          <Button variant="ghost" onClick={onClose}>{t("tokens.modes.cancel")}</Button>
          <Button type="submit" form="save-style-form">{t("tokens.modes.save")}</Button>
        </>
      }
    >
      <form id="save-style-form" className="lh-library-form" onSubmit={save}>
        {kinds.length > 1 ? (
          <div className="lh-inspector-row">
            <label htmlFor="save-style-kind">{t("saveStyle.kind")}</label>
            <select id="save-style-kind" className="lh-inspector-input" value={kind} onChange={(event) => {
              const next = event.currentTarget.value as StyleKind;
              setKind(next);
              setIncludeCorners(canIncludeCorners(node, next));
            }}>
              {kinds.map((item) => <option key={item} value={item}>{t(`styles.kind.${item}`)}</option>)}
            </select>
          </div>
        ) : null}
        <div className="lh-inspector-row">
          <label htmlFor="save-style-name">{t("styles.name")}</label>
          <input id="save-style-name" className="lh-inspector-input" autoFocus value={name} onChange={(event) => setName(event.currentTarget.value)} />
        </div>
        {showCorners ? (
          <label className="lh-library-check">
            <input type="checkbox" checked={includeCorners} onChange={(event) => setIncludeCorners(event.currentTarget.checked)} />
            {t("styles.includeCorners")}
          </label>
        ) : null}
      </form>
    </ConfirmDialog>
  );
}
