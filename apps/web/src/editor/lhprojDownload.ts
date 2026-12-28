import { saveFile } from "../support/saveFile.ts";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import { canonicalJson, decodeArchiveBytes, snapshotView, type Document } from "@layouthero/core";
import { buildExportBundle } from "../export/exportBundle.ts";
import { projectFileName } from "../export/fileName.ts";
import { packProject } from "../export/packProject.ts";
import { diskStamp } from "../storage/diskFile.ts";

/**
 * The .lhproj bytes of the open project: the document, its images and its plan, packed by `packProject`. Nothing
 * else of the Deliver bundle is built, since this runs at every save to a file. Private layers are in it.
 * `stamp` and `documentRevision` say what of the project these bytes hold.
 */
export async function buildLhprojBytes(
  project: Pick<LocalProject, "commands" | "session">,
): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string; documentRevision: number; stamp: string } | null> {
  try {
    const document = snapshotView(project.commands.getSnapshot()) as Document;
    // Before the pictures are read: one added meanwhile leaves the stamp behind, never ahead.
    const hashes = await project.session.listAssetHashes();
    if (!hashes.ok) return null;
    const [assets, brief] = await Promise.all([project.session.listAssets(), project.session.loadBrief()]);
    // A file without a picture or without the plan is not the project: nothing is written.
    if (!assets.ok || !brief.ok) return null;
    const packed = await packProject(document, assets.value.assets, brief.value?.brief);
    if (!packed.ok) return null;
    return {
      bytes: packed.bytes,
      fileName: `${projectFileName(document.manifest.title)}.lhproj`,
      mimeType: "application/octet-stream",
      documentRevision: document.manifest.revision,
      stamp: diskStamp(document, brief.value?.revision ?? 0, hashes.value),
    };
  } catch {
    return null;
  }
}

/**
 * A JSON entry of an archive in one spelling: keys sorted and empty (`null`) fields left out, as the browser's
 * storage hands a document back with both changed, and the manifest without what follows from the spelling.
 * Nothing else is taken for equal: a field this build does not know makes the file another one.
 */
function inOneSpelling(name: string, data: Uint8Array): string {
  const value: unknown = JSON.parse(new TextDecoder().decode(data));
  if (name === "manifest.json") {
    const manifest = value as Record<string, Record<string, unknown> | undefined>;
    for (const summary of ["document", "tokens", "dependencies", "brief"]) delete manifest[summary]?.sha256;
    delete manifest.document?.byte_size;
    delete manifest.brief?.byte_size;
  }
  return canonicalJson(JSON.parse(JSON.stringify(value), (_key, item: unknown) => (item === null ? undefined : item)));
}

/** Whether two .lhproj hold the same project: their bytes may differ for it. */
export function holdSameProject(a: Uint8Array, b: Uint8Array): boolean {
  const [first, second] = [decodeArchiveBytes(a), decodeArchiveBytes(b)];
  if (!first.ok || !second.ok || first.entries.length !== second.entries.length) return false;
  const others = new Map(second.entries.map((entry) => [entry.name, entry.data]));
  try {
    return first.entries.every(({ name, data }) => {
      const other = others.get(name);
      if (!other) return false;
      if (name.endsWith(".json")) return inOneSpelling(name, data) === inOneSpelling(name, other);
      return data.byteLength === other.byteLength && data.every((byte, index) => byte === other[index]);
    });
  } catch {
    return false;
  }
}

/**
 * Download the open project as .lhproj through the Deliver export path (`buildExportBundle`),
 * which packs the document, its assets and the brief. No second exporter: the bundle and
 * `buildLhprojBytes` both end in `packProject`.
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
