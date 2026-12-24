import { saveFile } from "../support/saveFile.ts";
import type { StorageResult, IndexedDbCheckpointRepository } from "../storage/index.ts";
import { projectFileName } from "../export/fileName.ts";
import { packProject } from "../export/packProject.ts";
import { writeZip, type ZipEntry } from "../export/zip.ts";

type Repository = Pick<IndexedDbCheckpointRepository, "listProjects" | "open" | "listProjectAssets" | "getProjectBrief">;

export interface ProjectCopies {
  /** One `.lhproj` for each project that could be read. */
  entries: ZipEntry[];
  /** Titles of the projects without a copy, or with an image that could not be read. */
  failed: string[];
}

/** Copies of every project of the list, with images and brief. It only reads. */
export async function collectProjectCopies(repository: Repository): Promise<StorageResult<ProjectCopies>> {
  const listed = await repository.listProjects();
  if (!listed.ok) return listed;
  const entries: ZipEntry[] = [];
  const failed: string[] = [];
  const names = new Set<string>();
  for (const { projectId, title } of listed.value) {
    const [opened, assets, brief] = await Promise.all([repository.open(projectId), repository.listProjectAssets(projectId), repository.getProjectBrief(projectId)]);
    const packed = opened.ok && assets.ok && brief.ok ? await packProject(opened.value.document, assets.value.assets, brief.value?.brief) : null;
    if (!packed?.ok || (assets.ok && assets.value.rejected.length > 0)) failed.push(title);
    if (!opened.ok || !packed?.ok) continue;
    const base = projectFileName(opened.value.document.manifest.title);
    let path = `${base}.lhproj`;
    for (let copy = 2; names.has(path.toLowerCase()); copy += 1) path = `${base}-${copy}.lhproj`;
    names.add(path.toLowerCase());
    entries.push({ path, bytes: packed.bytes });
  }
  return { ok: true, value: { entries, failed } };
}

/** Hands one ZIP with a `.lhproj` of every project to the browser. */
export async function downloadProjectCopies(repository: Repository, now = new Date()): Promise<{ saved: number; failed: string[] } | null> {
  try {
    const copies = await collectProjectCopies(repository);
    if (!copies.ok) return null;
    const { entries, failed } = copies.value;
    if (entries.length > 0) {
      saveFile(`layouthero-projects-${now.toISOString().slice(0, 10)}.zip`, new Blob([writeZip(entries) as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
    }
    return { saved: entries.length, failed };
  } catch {
    return null;
  }
}
