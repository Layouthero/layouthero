// A design on disk: a .lhproj archive as the app downloads it, or the document alone as JSON.
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { inspectRawDocumentForNewerFormat, unpackArchiveBytes, validateStrict, type Document, type ImportArchive } from "@layouthero/core";

export interface Design {
  document: unknown;
  /** Only for a .lhproj: the images, the brief and the manifest it came with. */
  archive?: ImportArchive;
}

/** An archive starts with the length of its first name, so its second byte is 0; JSON text has no such byte. */
const looksPacked = (bytes: Uint8Array): boolean => bytes.byteLength > 4 && bytes[1] === 0;

/** Reads a design from the bytes of `path`. Throws with the reason; an archive is checked as a whole. */
export async function parseDesign(bytes: Uint8Array, path: string): Promise<Design> {
  if (path.toLowerCase().endsWith(".lhproj") || looksPacked(bytes)) {
    const unpacked = await unpackArchiveBytes(bytes);
    if (!unpacked.ok || !unpacked.archive) throw new Error(unpacked.newerFormat?.message ?? `invalid .lhproj archive: ${unpacked.errors.join("; ")}`);
    return { document: unpacked.archive.document, archive: unpacked.archive };
  }
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    throw new Error(`not a .lhproj archive and not a JSON document: ${(error as Error).message}`);
  }
  const { newerFormat } = inspectRawDocumentForNewerFormat(document);
  if (newerFormat) throw new Error(newerFormat.message);
  return { document };
}

/** The real path of a design, links resolved. Throws in words when there is none. */
export function designPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === "ENOENT" ? new Error(`file not found: ${path}`) : error;
  }
}

export async function readDesign(path: string): Promise<Design> {
  const bytes = new Uint8Array(await readFile(designPath(path)));
  return parseDesign(bytes, path);
}

/** A design that passed the document rules. */
export async function readValidDesign(path: string): Promise<{ document: Document; assets?: Record<string, Uint8Array>; assetHashes?: string[] }> {
  const { document, archive } = await readDesign(path);
  const valid = validateStrict(document as never);
  if (!valid.ok) throw new Error(`invalid document: ${valid.error.message}`);
  return { document: valid.value, ...(archive ? { assets: archive.assets, assetHashes: Object.keys(archive.assets) } : {}) };
}
