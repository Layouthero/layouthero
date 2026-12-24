import { saveFile } from "../support/saveFile.ts";
import type { ProjectStorageSession } from "../storage/index.ts";

/** Hands the recovery copy to the browser as a file. */
export function downloadRecoveryJson(json: string, projectId: string): void {
  saveFile(`layouthero-recovery-${encodeURIComponent(projectId)}.json`, new Blob([json], { type: "application/json" }));
}

export async function downloadRecovery(
  session: Pick<ProjectStorageSession, "exportRecovery">,
  projectId: string,
): Promise<boolean> {
  try {
    const result = await session.exportRecovery();
    if (!result.ok) return false;
    downloadRecoveryJson(result.value.json, projectId);
    return true;
  } catch {
    return false;
  }
}
