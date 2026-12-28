import * as React from "react";
import { useI18n } from "../i18n/index.ts";
import type { DiskFileUiState } from "../editor/diskFileActions.ts";

/** The file's name and state in the top bar, or on its own line under it where the header is too narrow. */
export const DiskFileStatus: React.FC<{ state: DiskFileUiState; onAllow?: () => void }> = ({ state, onAllow }) => {
  const { t } = useI18n();
  if (state.kind === "unsupported" || state.kind === "unconnected") return null;
  return (
    <span className="lh-disk-file-status" data-disk-state={state.kind}>
      <span className="lh-disk-file-name" title={state.fileName}>{state.fileName}</span>
      <span>{t(state.kind === "saved" ? "diskFile.saved" : state.kind === "notWritten" ? "diskFile.notWritten" : "diskFile.notConnected")}</span>
      {state.kind === "notConnected" && onAllow ? (
        <button type="button" className="lh-button lh-button--compact" onClick={onAllow}>
          {t("diskFile.allow")}
        </button>
      ) : null}
    </span>
  );
};
