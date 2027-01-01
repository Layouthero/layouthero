// What an exported page loads beside its own files: the pictures of the design and the fonts its texts are drawn with.
// Without them the page has holes, and its lines break in other places than in the design.
import type { CjkFont, Document } from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { EMOJI_FONT_FILE, fontVerticalMetrics, gifInfo, parseId } from "@layouthero/core";
import { animatedPictureNames, assetFileName, assetRefsIn, documentSetsSiteSearch, emojiTextOf, prepareSite, stillFileName, subsetEmojiFont, exportFaces, exportProjectFonts, cjkFontPath, cjkFontsOf, subsetCjkFont, fontFilePath, fontNotice, withAssetFileNames, type ExportDiagnostic, type ExportOptions, type PreparedSite, cutTextOptions, withoutPhotoData, type CutEngine } from "@layouthero/export";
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
  options: Pick<ExportOptions, "fonts" | "projectFonts" | "fontMetrics" | "cutTexts" | "cutWindows" | "cutPlaces" | "emojiFont" | "cjkFonts" | "site">;
  /** The files of an export together with the pictures and fonts they ask for. */
  with(files: ReadonlyArray<{ path: string; content: string }>, extraSiteFiles?: ReadonlyArray<{ path: string; bytes: Uint8Array }>): PageFile[];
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
  /** The design as stored, when `document` has lost its private layers: a social picture says why a private frame is not drawn. */
  stored: Document = document,
): Promise<PageFiles> {
  const fontHashes = new Set((document.fonts ?? []).map((font) => font.sha256));
  const images = Object.entries(assets).filter(([hash]) => !fontHashes.has(hash));
  const animatedHashes = new Set(document.animated_pictures ?? []);
  // The names the exporters see: a GIF not in the list takes its first frame's name, as a PNG.
  const names = new Map(images.map(([hash, bytes]) => [hash, assetFileName(hash, imageType(bytes) ?? "")]));
  const animatedNames = animatedPictureNames(document, (hash) => assets[hash], (hash) => names.get(hash));
  // Pages are made to be published: a photo leaves its place, camera and comments behind.
  const unread: string[] = [];
  const pictures = new Map(
    images.map(([hash, bytes]) => {
      const type = imageType(bytes);
      const name = names.get(hash)!;
      const clean = withoutPhotoData(bytes);
      if (!clean && type) unread.push(name);
      return [name, clean ?? bytes];
    }),
  );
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
  // The first frame of every moving picture, drawn by the engine on its logical screen.
  const stills = new Map<string, Uint8Array>();
  let engine: (CutEngine & { dispose(): void }) | null = null;
  if (loadEngine) {
    try {
      engine = await loadEngine();
      if (engine) {
        cut = cutTextOptions(document, engine);
        const renderer = engine as unknown as {
          registerAsset?: (ref: string, bytes: Uint8Array) => { ok: boolean };
          projectShapes?: (document: Document, width: number, height: number) => { png: Uint8Array };
        };
        if (renderer.registerAsset && renderer.projectShapes) {
          for (const [hash, bytes] of images) {
            const info = gifInfo(bytes);
            if (!info || info.frames < 2) continue;
            if (renderer.registerAsset(hash, bytes).ok !== true) continue;
            const still = renderer.projectShapes(stillDocument(hash, info.width, info.height), info.width, info.height).png;
            if (still.length > 0) stills.set(hash, still);
          }
        }
      }
    } catch {
      cut = {};
    }
  }
  // A first frame that cannot be drawn is no file: the picture leaves the list, so no rule asks for it.
  const unstilled: Array<{ name: string; plays: boolean }> = [];
  for (const [hash, bytes] of images) {
    if ((gifInfo(bytes)?.frames ?? 0) < 2 || stills.has(hash)) continue;
    animatedNames.delete(names.get(hash)!);
    unstilled.push({ name: names.get(hash)!, plays: animatedHashes.has(hash) });
  }
  // A picture not in the list is written as its first frame only: its name and its bytes become the still's.
  for (const [hash, bytes] of stills) {
    if (animatedHashes.has(hash)) continue;
    pictures.set(stillFileName(names.get(hash)!), bytes);
    pictures.delete(names.get(hash)!);
    names.set(hash, stillFileName(names.get(hash)!));
  }
  let preparedSite: PreparedSite | null = null;
  try {
    preparedSite = await prepareSite({
      document: stored,
      includePrivate: stored === document,
      assets: Object.fromEntries(images),
      renderer: engine as unknown as RustRenderer | null,
    });
  } finally {
    engine?.dispose();
    engine = null;
  }
  const named = withAssetFileNames(document, names);
  const siteFiles = documentSetsSiteSearch(document) ? preparedSite.files : [];
  return {
    document: named,
    options: {
      ...(animatedNames.size > 0 ? { animatedPictures: animatedNames } : {}),
      ...(brought.length > 0 ? { fonts: brought } : {}),
      ...(own.length > 0 ? { projectFonts: own, fontMetrics: metrics } : {}),
      ...cut,
      ...(emoji ? { emojiFont: true } : {}),
      ...(asian.length > 0 ? { cjkFonts: asian.map((file) => file.font) } : {}),
      ...(documentSetsSiteSearch(document) ? { site: preparedSite } : {}),
    },
    with(written, extraSiteFiles = []) {
      // Two formats written into one folder name the same license file.
      const out: PageFile[] = [...new Map(written.map((file) => [file.path, file])).values()];
      for (const [name, bytes] of pictures) {
        const path = `assets/${name}`;
        if (written.some((file) => file.content.includes(path))) out.push({ path, content: bytes });
      }
      for (const [hash, bytes] of stills) {
        if (!animatedHashes.has(hash)) continue;
        const path = `assets/${stillFileName(names.get(hash)!)}`;
        if (written.some((file) => file.content.includes(path))) out.push({ path, content: bytes });
      }
      // Site files travel beside the website pages that name them, never beside code alone.
      if (written.some((file) => file.path.endsWith(".html") || file.path === "sitemap.xml" || file.path === "robots.txt")) {
        const seen = new Set(out.map((file) => file.path));
        for (const file of [...siteFiles, ...extraSiteFiles]) {
          if (seen.has(file.path)) continue;
          seen.add(file.path);
          out.push({ path: file.path, content: file.bytes });
        }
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
        // Only a picture the pages ask for: one that no layer shows is not written.
        ...unstilled.filter(({ name }) => assetRefsIn(named).has(name)).map(({ name, plays }): ExportDiagnostic => ({
          ruleId: "ASSET_STILL_MISSING",
          severity: "warning",
          message: `The first frame of the image file ${name} cannot be drawn, so ${plays ? "it keeps playing for people who ask for less motion" : "the pages have the moving picture as it is"}.`,
        })),
        ...unread.map((name): ExportDiagnostic => ({
          ruleId: "ASSET_PHOTO_DATA",
          severity: "warning",
          message: `The image file ${name} cannot be read to its end, so it is written as it is. It may say where and with what it was taken.`,
        })),
      ];
    },
  };
}

/** One image layer at the picture's own size, for the engine to draw its first frame. */
function stillDocument(hash: string, width: number, height: number): Document {
  return {
    manifest: {
      format_version: 1,
      document_id: parseId("still-doc"),
      project_id: parseId("still-project"),
      title: "Still",
      created_at: "2026-12-20T00:00:00Z",
      updated_at: "2026-12-20T00:00:00Z",
      pages: [
        {
          id: parseId("page-1"),
          name: "Page",
          nodes: [
            {
              id: parseId("picture"),
              kind: "image",
              name: "Picture",
              parent_id: null,
              children: [],
              visible: true,
              locked: false,
              geometry: { x: 0, y: 0, width, height, rotation: 0 },
              layout: { kind: "none" },
              size_mode: ["fixed", "fixed"] as const,
              min: [0, 0],
              max: [1_000_000, 1_000_000],
              paint: { kind: "none" },
              asset_ref: hash,
              component_ref: null,
              overrides: {},
              semantic_role: null,
            },
          ],
          ordered_root_ids: [parseId("picture")],
        },
      ],
      active_branch: null,
      revision: 1,
    },
    tokens: [],
    components: [],
  };
}
