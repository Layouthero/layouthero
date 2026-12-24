import { instantiateRustWasmHost, type RustWasmHost } from "@layouthero/renderer";
import { assertWasmBytes, loadCanvasWasmBytes } from "./wasmArtifact.ts";

export interface FallbackFontOption {
  id: string;
  name: string;
}

/** Bundled faces from the engine's registry (`lh_fallback_fonts`), or `null` when the host lacks the export. */
export function fallbackFontsFromHost(host: RustWasmHost): FallbackFontOption[] | null {
  try {
    const listed = host.fallbackFonts?.();
    return listed?.ok ? listed.fonts : null;
  } catch {
    return null;
  }
}

let shared: Promise<FallbackFontOption[] | null> | null = null;

/** One engine instance, loaded on first need from the same `/lh_adapter.wasm` the canvas uses. */
export function loadFallbackFonts(): Promise<FallbackFontOption[] | null> {
  shared ??= loadCanvasWasmBytes()
    .then(async (bytes) => {
      assertWasmBytes(bytes);
      const host = await instantiateRustWasmHost(bytes);
      try {
        return fallbackFontsFromHost(host);
      } finally {
        host.dispose();
      }
    })
    .catch(() => null);
  return shared;
}

/** Test seam: replace the loaded list (or reset with `undefined`). */
export function setFallbackFontsForTests(fonts: FallbackFontOption[] | null | undefined): void {
  shared = fonts === undefined ? null : Promise.resolve(fonts);
}
