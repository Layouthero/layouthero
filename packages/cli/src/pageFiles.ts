// What an exported page loads beside its own files: the pictures of the design and the fonts its texts are drawn with.
// Without them the page has holes, and its lines break in other places than in the design.
import type { CjkFont, Document } from "@layouthero/core";
import { EMOJI_FONT_FILE, fontVerticalMetrics } from "@layouthero/core";
import { assetFileName, emojiTextOf, subsetEmojiFont, exportFaces, exportProjectFonts, cjkFontPath, cjkFontsOf, subsetCjkFont, fontFilePath, fontNotice, withAssetFileNames, type ExportDiagnostic, type ExportOptions, cutTextOptions, withoutPhotoData, type CutEngine } from "@layouthero/export";
import { readEmojiFont } from "./emojiFont";
import { readCjkFont } from "./cjkFont";
import { imageType } from "./images";

export interface PageFile {
  path: string;
  content: string | Uint8Array;
}

export interface PageFiles {
  /** The document whose pictures have the names of the written files. Export this one. */
  document: Document;
  /** The fonts the written files bring, for the options of the exporters. */
  options: Pick<ExportOptions, "fonts" | "projectFonts" | "fontMetrics" | "cutTexts" | "cutWindows" | "cutPlaces" | "emojiFont" | "cjkFonts">;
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
  /** Opens the engine whose layout says whether a limited text is cut. Without it the exporters write the clamp for every limited text. */
  loadEngine?: () => Promise<CutEngine & { dispose(): void } | null>,
): Promise<PageFiles> {
  const fontHashes = new Set((document.fonts ?? []).map((font) => font.sha256));
  const images = Object.entries(assets).filter(([hash]) => !fontHashes.has(hash));
  // Pages are made to be published: a photo leaves its place, camera and comments behind.
  const unread: string[] = [];
  const pictures = new Map(
    images.map(([hash, bytes]) => {
      const type = imageType(bytes);
      const name = assetFileName(hash, type ?? "");
      const clean = withoutPhotoData(bytes);
      if (!clean && (type === "image/png" || type === "image/jpeg")) unread.push(name);
      return [name, clean ?? bytes];
    }),
  );
  const names = new Map(images.map(([hash], index) => [hash, [...pictures.keys()][index]!]));
  const emojiText = emojiTextOf(document);
  const whole = emojiText ? readEmojiFont() : null;
  const emoji = whole ? subsetEmojiFont(whole, emojiText) : null;
  // Each Japanese and Korean file cut to its letters; one that cannot be read or cut is left out, and a finding says so.
  const asian: Array<{ font: CjkFont; bytes: Uint8Array }> = cjkFontsOf(document).flatMap(({ font, letters }) => {
    const file = readCjkFont(font);
    if (!file) return [];
    try {
      return [{ font, bytes: subsetCjkFont(file, letters) }];
    } catch (error) {
      console.error(`Warning: ${cjkFontPath(font)} is not written: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  });
  const faces = exportFaces(document);
  const files = faces.length > 0 ? await readFonts(faces.map((face) => face.id)) : null;
  const brought = faces.filter((face) => files?.has(face.id));
  // The files of project fonts are assets of the project, under their SHA-256.
  const own = exportProjectFonts(document).filter((font) => assets[font.sha256] !== undefined);
  const metrics = Object.fromEntries(
    own.flatMap((font) => {
      const found = fontVerticalMetrics(assets[font.sha256]!);
      return found ? [[font.sha256, found] as const] : [];
    }),
  );
  let cut: Pick<ExportOptions, "cutTexts" | "cutWindows" | "cutPlaces"> = {};
  if (loadEngine) {
    let engine: (CutEngine & { dispose(): void }) | null = null;
    try {
      engine = await loadEngine();
      if (engine) cut = cutTextOptions(document, engine);
    } catch {
      cut = {};
    } finally {
      engine?.dispose();
    }
  }
  return {
    document: withAssetFileNames(document, names),
    options: {
      ...(brought.length > 0 ? { fonts: brought } : {}),
      ...(own.length > 0 ? { projectFonts: own, fontMetrics: metrics } : {}),
      ...cut,
      ...(emoji ? { emojiFont: true } : {}),
      ...(asian.length > 0 ? { cjkFonts: asian.map((file) => file.font) } : {}),
    },
    with(written) {
      // Two formats written into one folder name the same license file.
      const out: PageFile[] = [...new Map(written.map((file) => [file.path, file])).values()];
      for (const [name, bytes] of pictures) {
        const path = `assets/${name}`;
        if (written.some((file) => file.content.includes(path))) out.push({ path, content: bytes });
      }
      for (const face of brought) out.push({ path: fontFilePath(face), content: files!.get(face.id)! });
      for (const font of own) out.push({ path: fontFilePath(font), content: assets[font.sha256]! });
      if (emoji) out.push({ path: `fonts/${EMOJI_FONT_FILE}`, content: emoji });
      for (const { font, bytes } of asian) out.push({ path: cjkFontPath(font), content: bytes });
      if (brought.length + own.length > 0 || emoji || asian.length > 0) out.push({ path: "fonts/LICENSE.txt", content: fontNotice(brought, own, emoji !== null, asian.map((file) => file.font)) });
      return out;
    },
    findings(diagnostics) {
      return [
        ...diagnostics.filter((entry) => entry.ruleId !== "ASSET_NOT_EMBEDDED" || ![...pictures.keys()].some((name) => entry.message.startsWith(`Asset ${name} is `))),
        ...unread.map((name): ExportDiagnostic => ({
          ruleId: "ASSET_PHOTO_DATA",
          severity: "warning",
          message: `The image file ${name} cannot be read to its end, so it is written as it is. It may say where and with what it was taken.`,
        })),
      ];
    },
  };
}
