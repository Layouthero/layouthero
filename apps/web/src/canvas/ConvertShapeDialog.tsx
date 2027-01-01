// V5-F07: what is asked before a shape becomes an ordinary path: the values are gone after it.
import * as React from "react";
import type { LayerShape } from "@layouthero/core";
import { Button } from "../components/Button.tsx";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";

export interface ConvertShapeDialogProps {
  open: boolean;
  name: string;
  /** What the shape is: the question names the values that go. */
  kind: LayerShape["kind"];
  onClose: () => void;
  onConfirm: () => void;
}

export const ConvertShapeDialog: React.FC<ConvertShapeDialogProps> = ({ open, name, kind, onClose, onConfirm }) => {
  const { t } = useI18n();
  return (
    <EditorDialog open={open} title={t("shape.convert.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("shape.convert.title")}</h2>
        <p>{t(`shape.convert.body.${kind}`, { name })}</p>
        <div className="lh-editor-actions">
          <Button variant="ghost" size="compact" data-autofocus onClick={onClose}>
            {t("shape.convert.cancel")}
          </Button>
          <Button size="compact" onClick={onConfirm}>
            {t("shape.convert.confirm")}
          </Button>
        </div>
      </div>
    </EditorDialog>
  );
};
