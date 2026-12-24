import type { MessageKey } from "../i18n/index.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { getLocaleSnapshot, translate } from "../i18n/index.ts";
import type { ProjectSessionState } from "../storage/index.ts";

export interface StorageStatusLine {
  text: string;
  alert: boolean;
  /** Quota and other messages that must stay fully readable. Never shorten these. */
  dataLoss: boolean;
}

function line(key: MessageKey, alert: boolean, dataLoss = false): StorageStatusLine {
  return { text: translate(getLocaleSnapshot(), key), alert, dataLoss };
}

export function commandConflictMessage(error: { code: string; message: string }): string | null {
  const locale = getLocaleSnapshot();
  switch (error.code) {
    case "REVISION_CONFLICT":
      return translate(locale, "messages.conflict.revision", { message: commandErrorText(error) });
    case "FORBIDDEN":
      return translate(locale, "messages.conflict.forbidden");
    case "NOTHING_TO_UNDO":
      return translate(locale, "messages.conflict.nothingUndo");
    case "NOTHING_TO_REDO":
      return translate(locale, "messages.conflict.nothingRedo");
    default:
      return null;
  }
}

export function isBlockingCommandCode(code: string): boolean {
  return code === "REVISION_CONFLICT" || code === "FORBIDDEN";
}

export function storageStatusText(state: ProjectSessionState | null): StorageStatusLine {
  if (!state) return line("messages.storage.opening", false);
  if (state.status === "conflict") {
    if (!state.dirty) return line("messages.storage.newerElsewhere", true);
    // Everything of this tab is in the copy: nothing is at risk until the next edit.
    if (state.copiedRevision === state.documentRevision) return line("messages.storage.copied", false);
    if (state.lastError?.code === "TAB_CONFLICT") return line("messages.storage.tabConflict", true);
    if (state.lastError?.code === "REVISION_CONFLICT") {
      return line("messages.storage.revisionConflict", true);
    }
    return line("messages.storage.changesElsewhere", true);
  }
  if (state.status === "error") {
    if (state.lastError?.code === "QUOTA_EXCEEDED") return line("messages.storage.quota", true, true);
    return line("messages.storage.saveFailed", true);
  }
  if (state.status === "saving") return line("messages.storage.saving", false);
  if (state.dirty) return line("messages.storage.dirty", false);
  return line("messages.storage.saved", false);
}
