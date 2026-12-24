import * as React from "react";
import { storageStatusText } from "./messages.ts";
import { useI18n } from "../i18n/index.ts";
import type { ProjectSessionState } from "../storage/index.ts";

/** The line about the save. When it failed, the bar above the work says why and what to do: one word is enough here. */
export const StorageStatusLine: React.FC<{
  state: ProjectSessionState | null;
}> = ({ state }) => {
  const { t } = useI18n();
  const status = storageStatusText(state);
  const alarm = status.alert;
  return (
    <>
      <span
        className={status.dataLoss ? "lh-data-loss" : undefined}
        data-loss={status.dataLoss ? "true" : undefined}
        role={alarm ? "alert" : "status"}
      >
        {status.text}
      </span>
      {alarm ? (
        <span className="lh-statusbar-unsaved" aria-hidden="true" title={status.text}>
          {t(state?.dirty === false ? "messages.storage.behind" : "messages.storage.unsaved")}
        </span>
      ) : null}
    </>
  );
};
