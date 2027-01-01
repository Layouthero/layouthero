import * as React from "react";
import { Button } from "../components/Button.tsx";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useI18n } from "../i18n/index.ts";

export const OutlineAskDialog: React.FC<{
  kind: "outline-stroke" | "flatten";
  lines: string[];
  extra: number;
  privateCount: number;
  onClose: () => void;
  onConfirm: () => void;
}> = ({ kind, lines, extra, privateCount, onClose, onConfirm }) => {
  const { t, tCount } = useI18n();
  const title = kind === "flatten" ? t("flatten.ask.title") : t("outline.ask.title");
  const confirm = kind === "flatten" ? t("flatten.ask.confirm") : t("outline.ask.confirm");
  return (
    <ConfirmDialog
      open
      title={title}
      onClose={onClose}
      actions={
        <>
          <Button variant="ghost" size="compact" data-autofocus onClick={onClose}>
            {t("pathJoin.cancel")}
          </Button>
          <Button size="compact" onClick={onConfirm}>
            {confirm}
          </Button>
        </>
      }
    >
      <p>{t("outline.ask.body")}</p>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {extra > 0 ? <p>{tCount("outline.ask.more", extra)}</p> : null}
      {privateCount > 0 ? <p>{tCount("outline.ask.private", privateCount)}</p> : null}
    </ConfirmDialog>
  );
};
