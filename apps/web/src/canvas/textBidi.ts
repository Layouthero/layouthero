import { instantiateRustWasmHost, type RustWasmHost } from "@layouthero/renderer";
import type { BidiResolver } from "@layouthero/core";
import { assertWasmBytes, loadCanvasWasmBytes } from "./wasmArtifact.ts";

/** Hebrew, Arabic, Syriac, Thaana, NKo and their presentation forms. */
const RTL_CHARACTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/u;

export function hasRtlCharacters(text: string): boolean {
  return RTL_CHARACTER.test(text);
}

/** Bidi levels for a paragraph from the Rust text engine (`lh_bidi`), or `null` when it fails. */
export function bidiResolverFromHost(host: RustWasmHost): BidiResolver {
  return (paragraph) => {
    try {
      const resolved = host.bidiLevels?.(paragraph, "auto");
      return resolved?.ok ? { base_level: resolved.base_level, levels: resolved.levels } : null;
    } catch {
      return null;
    }
  };
}

let shared: Promise<BidiResolver | null> | null = null;

/**
 * One engine instance for caret movement, loaded on first need from the same `/lh_adapter.wasm`
 * the canvas renderer uses. Resolves to `null` when the artifact is missing; the editor then keeps
 * the browser's own caret movement.
 */
export function loadEngineBidi(): Promise<BidiResolver | null> {
  shared ??= loadCanvasWasmBytes()
    .then(async (bytes) => {
      assertWasmBytes(bytes);
      return bidiResolverFromHost(await instantiateRustWasmHost(bytes));
    })
    .catch(() => null);
  return shared;
}
