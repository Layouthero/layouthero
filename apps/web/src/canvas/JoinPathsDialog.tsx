// V5-F07: what is asked before two path layers become one: the second one's looks are gone after it.
import * as React from "react";
import { Button } from "../components/Button.tsx";
import { EditorDialog } from "../editor/EditorDialog.tsx";
import { useI18n } from "../i18n/index.ts";
import type { PathJoinLosses } from "./pathJoin.ts";

export const JoinPathsDialog: React.FC<{ losses: PathJoinLosses; onClose: () => void; onConfirm: () => void }> = ({ losses, onClose, onConfirm }) => {
  const { t } = useI18n();
  const { name, into, overrides, links } = losses;
  return (
    <EditorDialog open title={t("pathJoin.title")} onClose={onClose}>
      <div className="lh-command-palette">
        <h2>{t("pathJoin.title")}</h2>
        <p>{t("pathJoin.body", { name, into })}</p>
        {overrides > 0 || links > 0 ? <p>{t("pathJoin.losses", { name, overrides, links })}</p> : null}
        <div className="lh-editor-actions">
          <Button variant="ghost" size="compact" data-autofocus onClick={onClose}>
            {t("pathJoin.cancel")}
          </Button>
          <Button size="compact" onClick={onConfirm}>
            {t("pathJoin.confirm")}
          </Button>
        </div>
      </div>
    </EditorDialog>
  );
};
