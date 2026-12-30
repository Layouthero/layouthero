// A design on disk: a .lhproj archive as the app downloads it, or the document alone as JSON.
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { EMOJI_FONT, inspectRawDocumentForNewerFormat, parseDocumentJson, unpackArchiveBytes, validateStrict, type Document, type ImportArchive } from "@layouthero/core";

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
    const design = { document: unpacked.archive.document, archive: unpacked.archive };
    await keepFontFiles(design);
    await keepScriptFonts(design.document);
    return design;
  }
  let document: unknown;
  try {
    document = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    throw new Error(`not a .lhproj archive and not a JSON document: ${(error as Error).message}`);
  }
  const { newerFormat } = inspectRawDocumentForNewerFormat(document);
  if (newerFormat) throw new Error(newerFormat.message);
  document = withIdObjects(document);
  await keepScriptFonts(document);
  return { document };
}

const hasPlainIds = (document: unknown): boolean => typeof (document as { manifest?: { document_id?: unknown } } | null)?.manifest?.document_id === "string";

/** The core writes an id as plain text ("n-1"); every command reads ids as objects. A document that breaks a rule stays as it is. */
function withIdObjects(document: unknown): unknown {
  if (!hasPlainIds(document)) return document;
  const parsed = parseDocumentJson(JSON.stringify(document));
  return parsed.ok ? parsed.value : document;
}

/** The fonts of the build that `document` turns on, for every renderer this command opens from now on. */
export async function keepScriptFonts(document: unknown): Promise<void> {
  await keepEmoji(document);
  await keepCjk(document);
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

/** The font files a .lhproj brings, for every renderer this command opens. */
async function keepFontFiles({ document, archive }: Design): Promise<void> {
  const fonts = (document as { fonts?: unknown }).fonts;
  if (!archive || !Array.isArray(fonts) || fonts.length === 0) return;
  const { keepFontFile } = await import("@layouthero/renderer");
  for (const font of fonts as Array<{ sha256?: unknown }>) {
    const bytes = typeof font?.sha256 === "string" ? archive.assets[font.sha256] : undefined;
    if (bytes) keepFontFile(font.sha256 as string, bytes);
  }
}

/** The emoji font of the build, for every renderer this command opens, when the design draws color emoji. */
async function keepEmoji(document: unknown): Promise<void> {
  if ((document as { script_fonts?: { emoji?: unknown } } | null)?.script_fonts?.emoji !== true) return;
  const { readEmojiFont } = await import("./emojiFont");
  const bytes = readEmojiFont();
  if (!bytes) return;
  const { keepEmojiFont } = await import("@layouthero/renderer");
  keepEmojiFont(EMOJI_FONT.sha256, bytes);
}

/** The Japanese and Korean files the design needs, for every renderer this command opens. */
async function keepCjk(document: unknown): Promise<void> {
  if ((document as { script_fonts?: { cjk?: unknown } } | null)?.script_fonts?.cjk === undefined) return;
  const [{ cjkFontsOf }, { readCjkFont }, { keepCjkFont }] = await Promise.all([import("@layouthero/export"), import("./cjkFont"), import("@layouthero/renderer")]);
  // A file that cannot be read as a document yet is refused by the check that follows.
  let needed: ReturnType<typeof cjkFontsOf> = [];
  try {
    needed = cjkFontsOf(document as Document);
  } catch {
    return;
  }
  for (const { font } of needed) {
    const bytes = readCjkFont(font);
    if (bytes) keepCjkFont(font, bytes);
  }
}

/** A design that passed the document rules. */
export async function readValidDesign(path: string): Promise<{ document: Document; assets?: Record<string, Uint8Array>; assetHashes?: string[] }> {
  const { document, archive } = await readDesign(path);
  // Ids are still plain text only where the document breaks another rule: that one is told.
  const valid = hasPlainIds(document) ? parseDocumentJson(JSON.stringify(document)) : validateStrict(document as never);
  if (!valid.ok) throw new Error(`invalid document: ${valid.error.message}`);
  return { document: valid.value, ...(archive ? { assets: archive.assets, assetHashes: Object.keys(archive.assets) } : {}) };
}
