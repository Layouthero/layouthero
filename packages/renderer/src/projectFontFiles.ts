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

/** Loads into one engine the kept files a document in wire form names and it does not have yet. */
export function fontLoader(put: (sha256: string, bytes: Uint8Array) => void): (documentJson: string) => void {
  const loaded = new Set<string>();
  return (documentJson) => {
    for (const [sha256, bytes] of files) {
      if (loaded.has(sha256) || !documentJson.includes(sha256)) continue;
      loaded.add(sha256);
      put(sha256, bytes);
    }
  };
}
