// V5-F14: the chosen layers as a PNG on the clipboard. The write starts in the same press that asked for it and is
// given the picture as a promise, which is what Safari allows.
import { readPictureRequest, type Document } from "@layouthero/core";
import { picturePrivacy } from "@layouthero/export";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { getLocaleSnapshot, translateCount, translateNow } from "../i18n/index.ts";
import type { PictureRunResult } from "./exportPicture.ts";
import { startPicture } from "./exportRunner.ts";
import { pictureAssets } from "./pictureAssets.ts";

export interface CopyPictureInput {
  document: Document;
  pageId: string;
  layerIds: readonly string[];
  assetUrls: Readonly<Record<string, string>>;
}

/** What to tell the person. */
export interface CopyOutcome {
  ok: boolean;
  message: string;
}

/** What was copied: the layer by name, or how many; hidden ones are not among them. */
const copiedName = ({ name, hidden }: { name: string; hidden?: readonly string[] }, layerIds: readonly string[]): string => {
  const copied = layerIds.length - (hidden?.length ?? 0);
  return copied > 1 ? translateCount(getLocaleSnapshot(), "picture.layers", copied) : name;
};

/** The message, followed by the layers that are not in the picture: hidden ones, and ones that could not be drawn. */
const naming = (message: string, { hidden, leftOut }: { hidden?: readonly string[]; leftOut?: readonly string[] }): string =>
  [
    message,
    ...(hidden?.length ? [translateNow("picture.hiddenLeftOut", { names: hidden.join(", ") })] : []),
    ...(leftOut?.length ? [translateNow("picture.leftOut", { names: leftOut.join(", ") })] : []),
  ].join(" ");

export function copyPicture({ document, pageId, layerIds, assetUrls }: CopyPictureInput): Promise<CopyOutcome> {
  const refused: CopyOutcome = { ok: false, message: translateNow("picture.copyRefused") };
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return Promise.resolve(refused);
  // A copy is an export: private and confidential layers stay out, and the export window is where they are taken.
  const privacy = picturePrivacy(document, pageId, { kind: "layers", layer_ids: [...layerIds] });
  if (!privacy.source) {
    const first = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((node) => node.id.value === layerIds[0]);
    const name = layerIds.length === 1 && first ? first.name : translateCount(getLocaleSnapshot(), "picture.layers", layerIds.length);
    return Promise.resolve({ ok: false, message: translateNow("picture.private.notCopied", { name }) });
  }
  const leftOut = privacy.left.length > 0 ? ` ${translateNow("picture.private.leftOut", { names: privacy.left.map((layer) => layer.name).join(", ") })}` : "";
  const read = readPictureRequest({ page_id: pageId, source: privacy.source });
  if (!read.ok) return Promise.resolve({ ok: false, message: coreMessageText(read.message) });

  // What goes on the clipboard: the chosen layers without the private ones.
  const kept = new Set(privacy.source.kind === "layers" ? privacy.source.layer_ids : []);
  const onPage = new Set(document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.map((node) => node.id.value));
  const drawn = layerIds.filter((id) => kept.has(id) || !onPage.has(id));
  let made: PictureRunResult | null = null;
  const blob = startPicture({ document: privacy.document, request: read.request, assets: pictureAssets(document, pageId, assetUrls) }).promise.then((result) => {
    made = result;
    if (!result.ok) throw new Error(result.message);
    return new Blob([new Uint8Array(result.bytes)], { type: result.mimeType });
  });
  // A browser that refuses at once never asks for the picture; its failure is told below.
  blob.catch(() => {});
  const outcome = (): CopyOutcome => {
    const result = made as PictureRunResult | null;
    if (result && !result.ok) return { ok: false, message: result.message };
    return result ? { ok: true, message: naming(translateNow("picture.copied", { name: copiedName(result, drawn), width: result.width, height: result.height }), result) + leftOut } : refused;
  };
  return navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]).then(outcome, () =>
    blob.then(
      () => refused,
      () => outcome(),
    ),
  );
}
