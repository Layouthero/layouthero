// V5-F14: the chosen layers as a PNG, or as SVG code, on the clipboard. The write starts in the same press that asked for it and is
// given the picture as a promise, which is what Safari allows.
import { readPictureRequest, type Document } from "@layouthero/core";
import { picturePrivacy } from "@layouthero/export";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { getLocaleSnapshot, translateCount, translateNow } from "../i18n/index.ts";
import { layerWords } from "../i18n/shownName.ts";
import { copyText } from "./copyText.ts";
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

/**
 * A copy is an export: private and confidential layers stay out, and the export window is where they are
 * taken. What goes to the engine, or why nothing is copied.
 */
function copied({ document, pageId, layerIds }: CopyPictureInput) {
  const privacy = picturePrivacy(document, pageId, { kind: "layers", layer_ids: [...layerIds] });
  if (!privacy.source) {
    const first = document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.find((node) => node.id.value === layerIds[0]);
    const name = layerIds.length === 1 && first ? first.name : translateCount(getLocaleSnapshot(), "picture.layers", layerIds.length);
    return { ok: false as const, message: translateNow("picture.private.notCopied", { name }) };
  }
  // What goes on the clipboard: the chosen layers without the private ones.
  const kept = new Set(privacy.source.kind === "layers" ? privacy.source.layer_ids : []);
  const onPage = new Set(document.manifest.pages.find((page) => page.id.value === pageId)?.nodes.map((node) => node.id.value));
  return {
    ok: true as const,
    document: privacy.document,
    source: privacy.source,
    drawn: layerIds.filter((id) => kept.has(id) || !onPage.has(id)),
    leftOut: privacy.left.length > 0 ? ` ${translateNow("picture.private.leftOut", { names: layerWords(privacy.left) })}` : "",
  };
}

export function copyPicture(input: CopyPictureInput): Promise<CopyOutcome> {
  const { document, pageId, assetUrls } = input;
  const refused: CopyOutcome = { ok: false, message: translateNow("picture.copyRefused") };
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return Promise.resolve(refused);
  const sent = copied(input);
  if (!sent.ok) return Promise.resolve(sent);
  const { drawn, leftOut } = sent;
  const read = readPictureRequest({ page_id: pageId, source: sent.source });
  if (!read.ok) return Promise.resolve({ ok: false, message: coreMessageText(read.message) });

  let made: PictureRunResult | null = null;
  const blob = startPicture({ document: sent.document, request: read.request, assets: pictureAssets(document, pageId, assetUrls) }).promise.then((result) => {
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

/** The code of an SVG as clipboard text, and as an SVG picture where the browser takes one; that it does not never fails the copy. */
export async function copySvgCode(code: string): Promise<boolean> {
  const image = "image/svg+xml";
  const takes = typeof ClipboardItem !== "undefined" && (ClipboardItem as { supports?: (type: string) => boolean }).supports?.(image) === true;
  if (takes && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([code], { type: "text/plain" }), [image]: new Blob([code], { type: image }) })]);
      return true;
    } catch {
      // The text alone, below.
    }
  }
  return copyText(code);
}

/** The chosen layers as SVG code, with the settings an export has when nothing is chosen. */
export function copySvg(input: CopyPictureInput): Promise<CopyOutcome> {
  const { document, pageId, assetUrls } = input;
  const refused: CopyOutcome = { ok: false, message: translateNow("picture.copySvgRefused") };
  const sent = copied(input);
  if (!sent.ok) return Promise.resolve(sent);
  const { drawn, leftOut } = sent;
  const read = readPictureRequest({ page_id: pageId, source: sent.source, format: "svg" });
  if (!read.ok) return Promise.resolve({ ok: false, message: coreMessageText(read.message) });

  let made: PictureRunResult | null = null;
  const code = startPicture({ document: sent.document, request: read.request, assets: pictureAssets(document, pageId, assetUrls) }).promise.then((result) => {
    made = result;
    if (!result.ok) throw new Error(result.message);
    return new TextDecoder().decode(result.bytes);
  });
  // A browser that refuses at once never asks for the code; its failure is told below.
  code.catch(() => {});
  const outcome = (): CopyOutcome => {
    const result = made as PictureRunResult | null;
    if (result && !result.ok) return { ok: false, message: result.message };
    if (!result) return refused;
    const lost = result.losses?.filter((loss) => !loss.shapes).length ?? 0;
    const said = translateNow("picture.copiedSvg", { name: copiedName(result, drawn) });
    const counted = lost ? `${said} ${translateCount(getLocaleSnapshot(), "picture.copiedSvg.lost", lost)}` : said;
    return { ok: true, message: naming(counted, result) + leftOut };
  };
  const asText = () =>
    code.then(
      (text) => copyText(text).then((copied) => (copied ? outcome() : refused)),
      () => outcome(),
    );
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return asText();
  const blob = code.then((text) => new Blob([text], { type: "text/plain" }));
  blob.catch(() => {});
  return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]).then(outcome, asText);
}
