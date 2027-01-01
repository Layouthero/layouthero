// The social picture as a frame: drawn by the picture export, from the document without its private layers.
import * as React from "react";
import { readPictureRequest, withoutPrivateLayers, type Document } from "@layouthero/core";
import { startPicture } from "../export/exportRunner.ts";
import { useI18n } from "../i18n/index.ts";
import { dataUrl } from "./fields.tsx";
import type { SiteAssets } from "./siteFields.ts";

/** Enough for the preview in a window 560 px wide on a screen with two pixels to a px. */
const PREVIEW_WIDTH = 960;

export const FramePreview: React.FC<{ document: Document; pageId: string; frameId: string; assets: SiteAssets }> = ({ document, pageId, frameId, assets }) => {
  const { t } = useI18n();
  const [url, setUrl] = React.useState("");
  const load = React.useRef(assets.load);
  load.current = assets.load;
  React.useEffect(() => {
    setUrl("");
    const read = readPictureRequest({ page_id: pageId, source: { kind: "layers", layer_ids: [frameId] }, format: "png", size: { by: "width", value: PREVIEW_WIDTH }, outside: false });
    if (!read.ok) return undefined;
    let current = true;
    let cancel = (): void => {};
    const draw = async () => {
      const listed = await load.current();
      if (!current) return;
      const files = listed.ok ? listed.value.assets.map(({ sha256, mimeType, bytes }) => ({ sha256, mimeType, bytes })) : [];
      const run = startPicture({ document: withoutPrivateLayers(document).document, request: read.request, assets: files });
      cancel = run.cancel;
      const made = await run.promise;
      if (current && made.ok) setUrl(dataUrl(made.mimeType, made.bytes));
    };
    void draw();
    return () => {
      current = false;
      cancel();
    };
  }, [document, pageId, frameId]);
  return url ? <img className="lh-site-picture" src={url} alt={t("pageSettings.picture.preview")} /> : null;
};
