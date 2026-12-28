// The letters of the engine for the text editor on the canvas: without them the browser would write the
// text in a font of the computer, and the text would jump when the editing starts and ends.
import { BUNDLED_FACES, CJK_FONTS, EMOJI_FONT_FAMILY, parseProjectFace, styleFace, type BundledFace, type ProjectFont } from "@layouthero/core";
import { instantiateRustWasmHost, keptCjkFont, keptEmojiFont, keptFontFile, onFontKept } from "@layouthero/renderer";
import { assertWasmBytes, loadCanvasWasmBytes } from "./wasmArtifact.ts";

/** A name no computer has. */
const pageFamily = (family: string): string => `LayoutHero ${family}`;
const FAMILIES = [...new Set(BUNDLED_FACES.map((face) => face.family))];
/**
 * A project file is a family of its own on the page, so two files never stand in for each other. The hyphen matters:
 * Firefox and Safari refuse a `FontFace` with a word of its name that starts with a digit, and most hashes do.
 */
const projectFamily = (sha256: string): string => `font-${sha256.slice(0, 16)}`;

/** The family of one file alone, for a sample that must not be written with another font while the file loads. */
export const fileFontFamily = (sha256: string): string => `"${pageFamily(projectFamily(sha256))}"`;

/** The emoji font alone, as the page knows it. In a chain a sign may go to a text face that has it; alone it stays. */
export function emojiFamilyOnly(): string {
  return `"${pageFamily(EMOJI_FONT_FAMILY)}"`;
}

/**
 * The `font-family` of a text: its own family, the fallback it asks for, then the rest of the chain.
 * With `emoji` the emoji font of the build comes after them: a letter a text face has stays theirs.
 */
export function engineFontFamily(fontId?: string | null, fallbackId?: string | null, emoji?: boolean): string {
  const first = [fontId, fallbackId].flatMap((id) => {
    const project = parseProjectFace(id);
    return project ? [projectFamily(project.sha256)] : BUNDLED_FACES.filter((face) => face.id === id).map((face) => face.family);
  });
  const families = [...new Set([...first, ...FAMILIES]), ...(emoji ? [EMOJI_FONT_FAMILY] : [])].map((family) => `"${pageFamily(family)}"`);
  return [...families, "Inter", "sans-serif"].join(", ");
}

/** A `font-family` of `engineFontFamily` with the emoji font after the text faces, where it does not name it yet. */
export function withEmojiFamily(chain: string): string {
  if (chain.includes(emojiFamilyOnly())) return chain;
  const families = chain.split(", ");
  const at = families.indexOf("Inter");
  families.splice(at < 0 ? families.length : at, 0, emojiFamilyOnly());
  return families.join(", ");
}

/**
 * How the page writes a sample of a text style: with the files the canvas draws it with, once they are loaded.
 * A family neither the engine nor the project has is left to the computer.
 */
export function styleSampleFont(family: string, weight: number, fonts?: readonly ProjectFont[]) {
  const face = styleFace({ font_family: family, font_weight: weight }, fonts);
  return face
    ? { fontFamily: engineFontFamily(face.id), fontWeight: face.weight, fontOpticalSizing: "none" as const }
    : { fontFamily: `${JSON.stringify(family)}, system-ui, sans-serif`, fontWeight: weight };
}

/** The font files of the engine by the id of their face. Rejects when the engine cannot be loaded. */
export async function engineFontFiles(faces: readonly BundledFace[] = BUNDLED_FACES): Promise<Map<string, Uint8Array<ArrayBuffer>>> {
  const files = new Map<string, Uint8Array<ArrayBuffer>>();
  if (faces.length === 0) return files;
  const bytes = await loadCanvasWasmBytes();
  assertWasmBytes(bytes);
  const host = await instantiateRustWasmHost(bytes);
  try {
    for (const face of faces) {
      const file = host.fontBytes?.(BUNDLED_FACES.indexOf(face));
      if (file) files.set(face.id, file);
    }
  } finally {
    host.dispose();
  }
  return files;
}

const added = new Set<string>();

/** Adds to the page the files of the project's fonts that are at hand, each once. */
export function loadProjectFaces(fonts: readonly ProjectFont[] = []): void {
  if (typeof FontFace !== "function" || !document.fonts?.add) return;
  for (const font of fonts) {
    const file = keptFontFile(font.sha256);
    if (!file || added.has(font.sha256)) continue;
    added.add(font.sha256);
    const weight = font.weight_range ? font.weight_range.join(" ") : String(font.weight);
    document.fonts.add(new FontFace(pageFamily(projectFamily(font.sha256)), file.slice(), { weight, style: "normal" }));
  }
}

/**
 * The face of a file that is only looked at and is not in the project: on the page until the function this returns
 * is called. Rejects when the browser cannot use the file, so that nothing else is written in its place.
 */
export async function addSampleFace(sha256: string, bytes: Uint8Array, weight: string): Promise<() => void> {
  if (typeof FontFace !== "function" || !document.fonts?.add) return () => {};
  const face = new FontFace(pageFamily(projectFamily(sha256)), bytes.slice(), { weight, style: "normal" });
  await face.load();
  document.fonts.add(face);
  return () => void document.fonts.delete(face);
}

/** The family of the Japanese or Korean files as the page knows them. */
export const cjkFamily = (language: string): string => pageFamily(`CJK ${language}`);

/** A `font-family` of `engineFontFamily` with the files of `language` where the engine has them: after the text faces. */
export function withCjkFamily(chain: string, language: string): string {
  const families = chain.split(", ");
  const at = families.findIndex((family) => family === "Inter" || family === emojiFamilyOnly());
  families.splice(at < 0 ? families.length : at, 0, `"${cjkFamily(language)}"`);
  return families.join(", ");
}

const addedCjk = new Set<string>();

/** Adds to the page the Japanese and Korean files that were read for the canvas (V5-E03). */
export function loadCjkFaces(): void {
  if (typeof FontFace !== "function" || !document.fonts?.add) return;
  for (const font of CJK_FONTS) {
    const file = keptCjkFont(font);
    if (!file || addedCjk.has(font.sha256)) continue;
    addedCjk.add(font.sha256);
    // As the engine: weights above 500 take the Bold file.
    document.fonts.add(new FontFace(cjkFamily(font.language), file.slice(), { weight: font.weight === 400 ? "1 500" : "501 1000" }));
  }
}

let emojiAdded = false;

/** Adds the emoji font to the page once it was read for the canvas (V5-E03). */
export function loadEmojiFace(): void {
  const file = keptEmojiFont();
  if (!file || emojiAdded || typeof FontFace !== "function" || !document.fonts?.add) return;
  emojiAdded = true;
  document.fonts.add(new FontFace(pageFamily(EMOJI_FONT_FAMILY), file.slice()));
}

/** Adds the files of the project and the fonts of the build now, and each one that is read later. Returns the way to stop. */
export function followProjectFaces(fonts?: readonly ProjectFont[]): () => void {
  const load = () => {
    loadProjectFaces(fonts);
    loadEmojiFace();
    loadCjkFaces();
  };
  load();
  return onFontKept(load);
}

let loading: Promise<void> | null = null;

/** Adds the faces to the page once. Without them the editor falls back to a font of the computer. */
export function loadEngineFaces(): Promise<void> {
  if (typeof FontFace !== "function" || !document.fonts?.add) return Promise.resolve();
  loading ??= engineFontFiles()
    .then((files) => {
      for (const { id, family, weight } of BUNDLED_FACES) {
        const file = files.get(id);
        if (file) document.fonts.add(new FontFace(pageFamily(family), file, { weight: String(weight), style: "normal" }));
      }
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}
