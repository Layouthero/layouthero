// V5-E02: the bytes of project fonts, kept by their SHA-256 for every renderer of this thread.
//
// Each renderer has engine memory of its own, and many callers project a document without loading any
// asset. A renderer takes the font files its document names from here before it draws.

const files = new Map<string, Uint8Array>();

const listeners = new Set<() => void>();

/** Keep a font file under its SHA-256, so that renderers can draw with it. The same hash is the same file. */
export function keepFontFile(sha256: string, bytes: Uint8Array): void {
  if (files.has(sha256)) return;
  files.set(sha256, bytes);
  for (const listener of listeners) listener();
}

/** Tells of each file that arrives, for those who asked before it was read. Returns the way to stop. */
export function onFontKept(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function keptFontFile(sha256: string): Uint8Array | undefined {
  return files.get(sha256);
}

/** The emoji font of the build once it was read (V5-E03); the engine takes it as the asset of this name. */
let emoji: { asset: string; bytes: Uint8Array } | null = null;

/** Keep the emoji font, so that renderers draw documents that ask for it. The first one stays. */
export function keepEmojiFont(sha256: string, bytes: Uint8Array): void {
  if (emoji) return;
  emoji = { asset: `emoji:${sha256}`, bytes };
  for (const listener of listeners) listener();
}

export function keptEmojiFont(): Uint8Array | undefined {
  return emoji?.bytes;
}

/** The Japanese and Korean files of the build that were read (V5-E03), by the name the engine takes them as. */
const cjk = new Map<string, Uint8Array>();

/** The name the engine takes a CJK file as. */
export const cjkAsset = (font: { language: string; weight: number; sha256: string }): string => `cjk:${font.language}:${font.weight}:${font.sha256}`;

export function keptCjkFont(font: { language: string; weight: number; sha256: string }): Uint8Array | undefined {
  return cjk.get(cjkAsset(font));
}

/** Keep one CJK file, so that renderers draw documents that ask for it. The first one of a language and weight stays. */
export function keepCjkFont(font: { language: string; weight: number; sha256: string }, bytes: Uint8Array): void {
  const asset = cjkAsset(font);
  if (cjk.has(asset)) return;
  cjk.set(asset, bytes);
  for (const listener of listeners) listener();
}

/** Loads into one engine the kept files a document in wire form names and it does not have yet. */
export function fontLoader(put: (asset: string, bytes: Uint8Array) => void): (documentJson: string) => void {
  const loaded = new Set<string>();
  const load = (asset: string, bytes: Uint8Array): void => {
    if (loaded.has(asset)) return;
    loaded.add(asset);
    put(asset, bytes);
  };
  return (documentJson) => {
    for (const [sha256, bytes] of files) {
      if (documentJson.includes(sha256)) load(sha256, bytes);
    }
    // Only a document with the switch has the key; a text that says it is escaped in JSON.
    if (!documentJson.includes('"script_fonts":')) return;
    if (emoji) load(emoji.asset, emoji.bytes);
    for (const [asset, bytes] of cjk) load(asset, bytes);
  };
}
