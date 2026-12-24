// What an exported page loads beside its own files: the pictures of the design and the fonts its texts are drawn with.
// Without them the page has holes, and its lines break in other places than in the design.
import type { Document } from "@layouthero/core";
import { assetFileName, exportFaces, fontFilePath, fontNotice, withAssetFileNames, type ExportDiagnostic, type ExportOptions } from "@layouthero/export";
import { imageType } from "./images";

export interface PageFile {
  path: string;
  content: string | Uint8Array;
}

export interface PageFiles {
  /** The document whose pictures have the names of the written files. Export this one. */
  document: Document;
  /** The fonts the written files bring, for the options of the exporters. */
  options: Pick<ExportOptions, "fonts">;
  /** The files of an export together with the pictures and fonts they ask for. */
  with(files: ReadonlyArray<{ path: string; content: string }>): PageFile[];
  /** The findings of an export without those about a picture that is written. */
  findings(diagnostics: readonly ExportDiagnostic[]): ExportDiagnostic[];
}

/**
 * `assets` are the pictures of a .lhproj by their hash; a design in JSON has none.
 * `readFonts` gives the font files by the id of their face, or null when there is no engine to read them from.
 */
export async function pageFiles(
  document: Document,
  assets: Record<string, Uint8Array> = {},
  readFonts: (ids: readonly string[]) => Promise<ReadonlyMap<string, Uint8Array> | null>,
): Promise<PageFiles> {
  const pictures = new Map(Object.entries(assets).map(([hash, bytes]) => [assetFileName(hash, imageType(bytes) ?? ""), bytes]));
  const names = new Map(Object.keys(assets).map((hash, index) => [hash, [...pictures.keys()][index]!]));
  const faces = exportFaces(document);
  const files = faces.length > 0 ? await readFonts(faces.map((face) => face.id)) : null;
  const brought = faces.filter((face) => files?.has(face.id));
  return {
    document: withAssetFileNames(document, names),
    options: brought.length > 0 ? { fonts: brought } : {},
    with(written) {
      const out: PageFile[] = [...written];
      for (const [name, bytes] of pictures) {
        const path = `assets/${name}`;
        if (written.some((file) => file.content.includes(path))) out.push({ path, content: bytes });
      }
      for (const face of brought) out.push({ path: fontFilePath(face), content: files!.get(face.id)! });
      if (brought.length > 0) out.push({ path: "fonts/LICENSE.txt", content: fontNotice(brought) });
      return out;
    },
    findings(diagnostics) {
      return diagnostics.filter((entry) => entry.ruleId !== "ASSET_NOT_EMBEDDED" || ![...pictures.keys()].some((name) => entry.message.startsWith(`Asset ${name} is `)));
    },
  };
}
