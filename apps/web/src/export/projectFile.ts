import { saveFile } from "../support/saveFile.ts";
import type { Document } from "@layouthero/core";
import { translateNow } from "../i18n/index.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import type { LoadedAsset, StorageResult, StoredBriefRecord } from "../storage/index.ts";
import { projectFileName } from "./fileName.ts";
import { packProject } from "./packProject.ts";

/** Where the parts of a project file come from, besides the document. */
export interface ProjectFileSource {
  load(): Promise<StorageResult<{ assets: readonly LoadedAsset[] }>>;
  loadBrief?(): Promise<StorageResult<StoredBriefRecord | null>>;
}

/** Saves the project as one `.lhproj` file, with its images and its plan (D21), and says how it went. */
export async function downloadProjectFile(document: Document, source: ProjectFileSource): Promise<{ ok: boolean; message: string }> {
  const loaded = await source.load();
  if (!loaded.ok) return { ok: false, message: translateNow("design.export.assetsFailed", { message: storageErrorMessage(loaded.error) }) };
  const brief = source.loadBrief ? await source.loadBrief() : null;
  // The plan is never left out silently.
  if (brief && !brief.ok) return { ok: false, message: translateNow("exportBundle.err.nieUdaloSieOdczytacBriefu", { message: storageErrorMessage(brief.error) }) };
  const packed = await packProject(document, loaded.value.assets, brief?.ok ? brief.value?.brief : undefined);
  if (!packed.ok) return { ok: false, message: translateNow("design.export.failed") };
  saveFile(`${projectFileName(document.manifest.title)}.lhproj`, new Blob([packed.bytes], { type: "application/octet-stream" }));
  return { ok: true, message: translateNow("design.export.done") };
}
