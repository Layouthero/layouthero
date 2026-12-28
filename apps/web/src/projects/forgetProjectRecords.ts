// M5-03.02: what this browser keeps about one project outside the project database. Called after a
// permanent delete; AI memory is cleared by the caller (forgetAiProject).
import { writeInstalled } from "../extensions/extensionStore.ts";
import { forgetLastContext } from "../lastContext.ts";
import { clearEditorReturn } from "../play/editorReturn.ts";
import { deleteDiskConnection } from "../storage/diskFile.ts";
import { defaultRecoveryStorage, removeAllRecoveryCopies } from "../storage/recoveryCopy.ts";
import { forgetTutorialRecord } from "../tutorial.ts";

export function forgetProjectRecords(projectId: string): void {
  forgetLastContext(projectId);
  forgetTutorialRecord(projectId);
  removeAllRecoveryCopies(defaultRecoveryStorage(), projectId);
  clearEditorReturn(projectId);
  writeInstalled(projectId, null);
  void deleteDiskConnection(projectId);
}
