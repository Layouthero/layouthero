import type { Document } from "@layouthero/core";
import { keepCjkFont, keepEmojiFont, keepFontFile, type ProjectedNode, type RendererDiagnostic, type RustRenderer } from "@layouthero/renderer";

export type PictureAssetPayload =
  | { kind: "bytes"; sha256: string; bytes: Uint8Array }
  | { kind: "rgba"; sha256: string; width: number; height: number; rgba: Uint8Array };

export type PictureFontPayload =
  | { type: "font"; sha256: string; bytes: Uint8Array }
  | { type: "emoji-font"; sha256: string; bytes: Uint8Array }
  | { type: "cjk-font"; language: string; weight: number; sha256: string; bytes: Uint8Array };

export type PagePictureRequest =
  | {
      type: "render";
      id: number;
      wasmBytes: Uint8Array;
      document: Document;
      width: number;
      height: number;
      assets: PictureAssetPayload[];
      fonts: PictureFontPayload[];
    }
  | {
      type: "region";
      id: number;
      document: Document;
      width: number;
      height: number;
      region: { x: number; y: number; width: number; height: number; scale: number };
    };

export type PagePictureReply =
  | {
      type: "rendered";
      id: number;
      png: Uint8Array;
      width: number;
      height: number;
      nodes: ProjectedNode[];
      diagnostics: RendererDiagnostic[];
    }
  | {
      type: "region";
      id: number;
      png: Uint8Array | null;
    }
  | { type: "failed"; id: number; message: string };

/** Worker-side renderer host for page thumbnails and zoomed detail crops. */
export function createPagePictureHost(
  post: (reply: PagePictureReply) => void,
  openRenderer: (wasmBytes: Uint8Array) => Promise<RustRenderer>,
): (message: PagePictureRequest) => Promise<void> {
  let renderer: RustRenderer | null = null;

  return async (message) => {
    try {
      if (message.type === "render") {
        renderer?.dispose();
        renderer = null;
        for (const font of message.fonts) {
          if (font.type === "font") keepFontFile(font.sha256, font.bytes);
          else if (font.type === "emoji-font") keepEmojiFont(font.sha256, font.bytes);
          else keepCjkFont(font, font.bytes);
        }
        renderer = await openRenderer(message.wasmBytes);
        for (const asset of message.assets) {
          if (asset.kind === "bytes") renderer.registerAsset?.(asset.sha256, asset.bytes);
          else renderer.registerAssetRgba?.(asset.sha256, asset.width, asset.height, asset.rgba);
        }
        const scene = renderer.projectShapes(message.document, message.width, message.height);
        post({
          type: "rendered",
          id: message.id,
          png: scene.png,
          width: scene.width,
          height: scene.height,
          nodes: scene.nodes,
          diagnostics: scene.diagnostics,
        });
        return;
      }
      if (!renderer || !renderer.projectShapesRegion) {
        post({ type: "region", id: message.id, png: null });
        return;
      }
      const { png } = renderer.projectShapesRegion(message.document, message.width, message.height, message.region);
      post({ type: "region", id: message.id, png: png && png.byteLength > 0 ? png : null });
    } catch (error) {
      post({
        type: "failed",
        id: message.id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  };
}
