import { saveFile } from "../support/saveFile.ts";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import { snapshotView } from "@layouthero/core";
import { buildExportBundle } from "../export/exportBundle.ts";

/**
 * Download the open project as .lhproj through the Deliver export path (`buildExportBundle`),
 * which packs the document, its assets and the brief. No second exporter.
 */
export async function downloadLhproj(project: Pick<LocalProject, "commands" | "session">): Promise<boolean> {
  try {
    const result = await buildExportBundle(snapshotView(project.commands.getSnapshot()), project.session);
    if (!result.ok) return false;
    const file = result.value.files.find((entry) => entry.kind === "lhproj");
    if (!file?.bytes) return false;
    const buffer = new ArrayBuffer(file.bytes.byteLength);
    new Uint8Array(buffer).set(file.bytes);
    saveFile(file.path, new Blob([buffer], { type: file.mimeType }));
    return true;
  } catch {
    return false;
  }
}
