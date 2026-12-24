// The letters of the engine for the text editor on the canvas: without them the browser would write the
// text in a font of the computer, and the text would jump when the editing starts and ends.
import { BUNDLED_FACES, type BundledFace } from "@layouthero/core";
import { instantiateRustWasmHost } from "@layouthero/renderer";
import { assertWasmBytes, loadCanvasWasmBytes } from "./wasmArtifact.ts";

/** A name no computer has. */
const pageFamily = (family: string): string => `LayoutHero ${family}`;
const FAMILIES = [...new Set(BUNDLED_FACES.map((face) => face.family))];

/** The `font-family` of a text: its own family, the fallback it asks for, then the rest of the chain. */
export function engineFontFamily(fontId?: string | null, fallbackId?: string | null): string {
  const first = [fontId, fallbackId].flatMap((id) => BUNDLED_FACES.filter((face) => face.id === id)).map((face) => face.family);
  const families = [...new Set([...first, ...FAMILIES])].map((family) => `"${pageFamily(family)}"`);
  return [...families, "Inter", "sans-serif"].join(", ");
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
