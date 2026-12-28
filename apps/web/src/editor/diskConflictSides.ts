/**
 * What the changed-on-disk question says about each of the two versions, so that the person chooses between things
 * they can tell apart.
 */
import type { Document } from "@layouthero/core";
import { sha256Hex, writtenByAnotherTab, type DiskFileConnection } from "../storage/diskFile.ts";
import { readProjectArchive } from "../storage/indexedDbRepository.ts";
import { MAX_ARCHIVE_FILE_BYTES } from "../storage/assets.ts";

export interface DiskSide {
  title: string;
  updatedAt: string;
  pages: number;
  layers: number;
}

export interface DiskConflictSides {
  /** `null`: the file cannot be read as a project here. */
  file: DiskSide | null;
  browser: DiskSide;
  /** What the file holds was written by another tab of LayoutHero. */
  anotherTab: boolean;
  /** `false`: the browser gave none of the file's bytes, so nobody has seen what it holds. */
  read: boolean;
}

export function diskSide(document: Document): DiskSide {
  const { title, updated_at: updatedAt, pages } = document.manifest;
  return { title, updatedAt, pages: pages.length, layers: pages.reduce((sum, page) => sum + page.nodes.length, 0) };
}

/** Reads the file once: what it holds, and the hash by which "Keep mine" knows it is still that. */
export async function readDiskVersion(
  connection: DiskFileConnection,
): Promise<{ hash: string | null; file: DiskSide | null; anotherTab: boolean; read: boolean }> {
  const unknown = { hash: null, file: null, anotherTab: false, read: false };
  try {
    const bytes = new Uint8Array(await (await connection.handle.getFile()).arrayBuffer());
    const hash = await sha256Hex(bytes);
    const anotherTab = await writtenByAnotherTab(connection.projectId, hash);
    const read = bytes.byteLength > MAX_ARCHIVE_FILE_BYTES ? null : await readProjectArchive(bytes).catch(() => null);
    return { hash, file: read?.ok ? diskSide(read.value.document) : null, anotherTab, read: true };
  } catch {
    return unknown;
  }
}
