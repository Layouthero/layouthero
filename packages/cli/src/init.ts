// `layouthero init`: a blank project, the same as the app's own, as a .lhproj file in the folder a person names.
import { closeSync, mkdirSync, openSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { FORMAT_VERSION, createId, packArchive, validateStrict, type Document } from "@layouthero/core";

function blankDocument(title: string): Document {
  const now = new Date().toISOString();
  const valid = validateStrict({
    manifest: {
      format_version: FORMAT_VERSION, document_id: createId(), project_id: createId(), title, created_at: now, updated_at: now,
      pages: [{ id: createId(), name: "Page 1", nodes: [], ordered_root_ids: [] }], active_branch: null, revision: 1,
    },
    tokens: [], components: [],
  });
  if (!valid.ok) throw new Error(valid.error.message);
  return valid.value;
}

/** Creates the folder when needed and writes the project; the path of the file. A file that is there is never replaced. */
export async function initProject(dir: string): Promise<string> {
  const folder = resolve(dir);
  const title = basename(folder) || "project";
  const file = join(folder, `${title}.lhproj`);
  const packed = await packArchive({ document: blankDocument(title), assets: {}, manifest: { assets: {} } });
  if (!packed.ok || !packed.bytes) throw new Error(`could not pack the project: ${packed.errors.join("; ")}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isDirectory() === false) throw new Error(`${dir} is not a folder; nothing was written`);
  mkdirSync(folder, { recursive: true });
  let handle: number;
  try {
    handle = openSync(file, "wx"); // also refuses a link, wherever it leads
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "EEXIST" ? new Error(`${file} already exists; nothing was written`) : error;
  }
  try {
    writeFileSync(handle, packed.bytes);
  } catch (error) {
    rmSync(file, { force: true });
    throw error;
  } finally {
    closeSync(handle);
  }
  return file;
}
