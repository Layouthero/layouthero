import { openRustRenderer, type RustRenderer } from "@layouthero/renderer";
import { readAppVersion, versionedAssetUrl } from "../offline/version.ts";

export const WASM_ASSET_PATH = "/lh_adapter.wasm";

export function wasmMissingDiagnostic(status: number | null): string {
  const reason = status === null ? "the request failed" : `HTTP ${status}`;
  return (
    `Rust renderer WASM is unavailable (${reason}). ` +
    "Build lh-adapter for wasm32-unknown-unknown. " +
    "Vite serves target/wasm32-unknown-unknown/release/lh_adapter.wasm at /lh_adapter.wasm when that file exists. " +
    "apps/web/scripts/copy-wasm.mjs copies the same artifact into the ignored dist directory."
  );
}

export function assertWasmBytes(bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8) {
    throw new Error(`${wasmMissingDiagnostic(null)} The artifact is empty or truncated.`);
  }
  const magic = bytes[0] === 0 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d;
  if (!magic) {
    throw new Error("Renderer artifact is not a WebAssembly module (missing \\0asm header).");
  }
}

export async function openCanvasRenderer(bytes: Uint8Array): Promise<RustRenderer> {
  assertWasmBytes(bytes);
  return openRustRenderer(bytes);
}

/**
 * PF16/D72: the artifact is ~9.6 MB. Fetching it into a new buffer on every editor open (and again for
 * the font list and the bidi resolver) left ~12 MB per open resident in the browser's renderer process
 * until a plateau near 20 opens (+190 MB). One in-flight/finished fetch per versioned URL is shared; a
 * failed fetch is never cached, so Retry still reaches the network. Callers must treat the bytes as
 * read-only (the engine host copies them).
 */
let sharedWasm: { url: string; bytes: Promise<Uint8Array> } | null = null;

async function fetchWasmBytes(url: string): Promise<Uint8Array> {
  let response: Response;
  try {
    // No per-caller signal: the request is shared. Each caller observes its own signal below.
    response = await fetch(url);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`${wasmMissingDiagnostic(null)} ${detail}`);
  }
  if (!response.ok) {
    throw new Error(wasmMissingDiagnostic(response.status));
  }
  return new Uint8Array(await response.arrayBuffer());
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

export async function loadCanvasWasmBytes(signal?: AbortSignal): Promise<Uint8Array> {
  if (signal?.aborted) throw abortReason(signal);
  const url = versionedAssetUrl(WASM_ASSET_PATH, readAppVersion());
  if (!sharedWasm || sharedWasm.url !== url) {
    const bytes = fetchWasmBytes(url);
    const entry = { url, bytes };
    sharedWasm = entry;
    bytes.catch(() => {
      if (sharedWasm === entry) sharedWasm = null;
    });
  }
  const pending = sharedWasm.bytes;
  if (!signal) return pending;
  return new Promise<Uint8Array>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(
      (bytes) => {
        signal.removeEventListener("abort", onAbort);
        resolve(bytes);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** Test seam: forget the shared artifact bytes. */
export function resetCanvasWasmBytesForTests(): void {
  sharedWasm = null;
}

export async function loadCanvasRenderer(signal?: AbortSignal): Promise<RustRenderer> {
  return openCanvasRenderer(await loadCanvasWasmBytes(signal));
}
