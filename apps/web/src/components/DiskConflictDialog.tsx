import * as React from "react";
import { ConfirmDialog } from "./ConfirmDialog.tsx";
import { Button } from "./Button.tsx";
import { pluralLayers, translateCount, useI18n } from "../i18n/index.ts";
import { formatWhen } from "../i18n/format.ts";
import type { DiskConflictSides, DiskSide } from "../editor/diskConflictSides.ts";

/** The changed-on-disk question. Every button says what is lost, in the text it is described by. */
export const DiskConflictDialog: React.FC<{
  fileName: string | null;
  /** What each of the two versions holds. */
  sides?: DiskConflictSides | null;
  /** An answer is being carried out. */
  busy?: boolean;
  onKeepMine: () => void;
  onSaveAs: () => void;
  onOpenDisk: () => void;
  onCancel: () => void;
}> = ({ fileName, sides = null, busy = false, onKeepMine, onSaveAs, onOpenDisk, onCancel }) => {
  const { t, locale } = useI18n();
  const says = (side: DiskSide) =>
    t("diskFile.side", {
      title: side.title,
      pages: translateCount(locale, "diskFile.pages", side.pages),
      layers: pluralLayers(side.layers, locale),
      when: formatWhen(side.updatedAt, locale),
    });
  const id = React.useId();
  const choices = [
    { key: "keep", label: t("diskFile.keepMine"), loses: t("diskFile.keepMineHint"), run: onKeepMine },
    { key: "disk", label: t("diskFile.openDiskVersion"), loses: t("diskFile.openDiskVersionHint"), run: onOpenDisk },
    { key: "as", label: t("command.saveAs"), loses: t("diskFile.saveAsHint"), run: onSaveAs },
  ];
  const button = (key: string, variant: "ghost" | "danger") => {
    const choice = choices.find((entry) => entry.key === key)!;
    return (
      <Button variant={variant} disabled={busy} onClick={choice.run} aria-describedby={`${id}-${key}`}>
        {choice.label}
      </Button>
    );
  };
  return (
    <ConfirmDialog
      open={fileName !== null}
      onClose={onCancel}
      title={fileName ? t(sides?.anotherTab ? "diskFile.writtenByAnotherTab" : "diskFile.changedOnDisk", { name: fileName }) : ""}
      tone="danger"
      actions={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy} data-autofocus>
            {t("sections.cancel")}
          </Button>
          {button("as", "ghost")}
          {button("disk", "ghost")}
          {button("keep", "danger")}
        </>
      }
    >
      {sides ? (
        <dl className="lh-disk-conflict lh-disk-conflict-sides">
          <dt>{t("diskFile.inFile")}</dt>
          <dd>{sides.file ? says(sides.file) : t(sides.read ? "diskFile.sideUnreadable" : "diskFile.sideNotRead")}</dd>
          <dt>{t("diskFile.inBrowser")}</dt>
          <dd>{says(sides.browser)}</dd>
        </dl>
      ) : null}
      <dl className="lh-disk-conflict">
        {choices.map((choice) => (
          <React.Fragment key={choice.key}>
            <dt>{choice.label}</dt>
            <dd id={`${id}-${choice.key}`}>{choice.loses}</dd>
          </React.Fragment>
        ))}
      </dl>
    </ConfirmDialog>
  );
};
