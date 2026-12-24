import * as React from "react";
import { X } from "lucide-react";
import type { NoticeLevel } from "../editor/useEditorSession.ts";
import { useI18n } from "../i18n/index.ts";

/**
 * The message at the bottom of the window. A failure looks different, is read out at once and stays until it is closed;
 * the others leave by themselves. Give it a key with the text: a new message is a new element, so that it is announced
 * and shown for its whole time.
 */
export const Notice: React.FC<{ level?: NoticeLevel; onClose?: () => void; children: string }> = ({ level = "info", onClose, children }) => {
  const { t } = useI18n();
  return (
    <div className={`lh-toast lh-toast--${level}`}>
      <p role={level === "error" ? "alert" : "status"} data-testid="editor-notice">
        {children}
      </p>
      {level === "error" && onClose ? (
        <button type="button" className="lh-icon-btn" aria-label={t("editor.closeNotice")} title={t("editor.closeNotice")} onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
};
