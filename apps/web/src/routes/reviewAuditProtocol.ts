import type { Document } from "@layouthero/core";
import {
  createScopedReview,
  projectLayoutBoxes,
  rerunScope,
  type QualityOptions,
  type ScopedReviewState,
} from "@layouthero/quality";
import { keepCjkFont, keepEmojiFont, keepFontFile, type RustRenderer } from "@layouthero/renderer";
import { layoutOnlyEngine } from "../canvas/layoutProjections.ts";

export type ReviewAuditRequest =
  | { type: "init"; wasmBytes: Uint8Array }
  | { type: "font"; sha256: string; bytes: Uint8Array }
  | { type: "emoji-font"; sha256: string; bytes: Uint8Array }
  | { type: "cjk-font"; language: string; weight: number; sha256: string; bytes: Uint8Array }
  | { type: "full"; run: number; document: Document; assetHashes: string[] | undefined }
  | {
      type: "scope";
      run: number;
      state: ScopedReviewState;
      document: Document;
      scopeKey: string;
      assetHashes: string[] | undefined;
    };

export type ReviewAuditReply =
  | { type: "ready"; run: number; scoped: ScopedReviewState; measured: boolean }
  /** The engine did not open here: the page measures on its own thread instead of judging unmeasured. */
  | { type: "unavailable"; run: number }
  | { type: "failed"; run: number; message: string };

/** Worker message handler: compiles WASM once, registers fonts, and runs scoped review off the main thread. */
export function createReviewAuditHost(
  post: (reply: ReviewAuditReply) => void,
  openRenderer: (wasmBytes: Uint8Array) => Promise<RustRenderer>,
): (message: ReviewAuditRequest) => Promise<void> {
  let rendererPromise: Promise<RustRenderer | null> = Promise.resolve(null);

  return async (message) => {
    if (message.type === "init") {
      rendererPromise = openRenderer(message.wasmBytes).catch(() => null);
      return;
    }
    if (message.type === "font") {
      keepFontFile(message.sha256, message.bytes);
      return;
    }
    if (message.type === "emoji-font") {
      keepEmojiFont(message.sha256, message.bytes);
      return;
    }
    if (message.type === "cjk-font") {
      keepCjkFont(message, message.bytes);
      return;
    }
    try {
      const renderer = await rendererPromise;
      if (!renderer) {
        post({ type: "unavailable", run: message.run });
        return;
      }
      const options: QualityOptions = {
        assetHashes: message.assetHashes,
        layoutProjections: projectLayoutBoxes(layoutOnlyEngine(renderer), message.document),
      };
      const scoped =
        message.type === "full"
          ? createScopedReview(message.document, options)
          : rerunScope(message.state, message.document, message.scopeKey, options);
      post({ type: "ready", run: message.run, scoped, measured: true });
    } catch (error) {
      post({
        type: "failed",
        run: message.run,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
