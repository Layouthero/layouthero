// V5-F14: one row as one file, from the inspector or from an export area: drawn like every picture of the editor,
// named by the same rules as the files of "Export all", and saved at once.
import * as React from "react";
import { exportFileName, PICTURE_MIME_TYPES, rowRequest, type Document, type ExportRow, type LeftOutLayer, type PictureSource } from "@layouthero/core";
import { picturePrivacy } from "@layouthero/export";
import { useI18n } from "../../i18n/index.ts";
import { saveFile } from "../../support/saveFile.ts";
import type { ExportAssetInput } from "../exportAreas.ts";
import { startPicture } from "../exportRunner.ts";

/** The stored files of the design, asked for when a picture is drawn. */
export type ExportFiles = () => ExportAssetInput[] | Promise<ExportAssetInput[]>;

export interface RowExportState {
  /** Which row is drawn now. */
  busy: number | null;
  status: { text: string; isError: boolean } | null;
  run: (source: PictureSource, row: ExportRow, name: string, index: number) => void;
  cancel: () => void;
  /** The private and confidential layers the file of `shown` leaves out, and the person's choice about them. */
  left: LeftOutLayer[];
  included: boolean;
  include: (included: boolean) => void;
}

/** `shown`: what the rows on the screen export, for the note about private layers. */
export function useRowExport(document: Document, pageId: string, files: ExportFiles, shown: PictureSource | null): RowExportState {
  const { t } = useI18n();
  const [busy, setBusy] = React.useState<number | null>(null);
  const [status, setStatus] = React.useState<RowExportState["status"]>(null);
  const running = React.useRef<{ cancel: () => void } | null>(null);
  // The source is a new object on every render of the caller.
  const shownKey = JSON.stringify(shown);
  // Never stored: off until the person says otherwise, and off again for another layer or area.
  const [includedFor, setIncludedFor] = React.useState<string | null>(null);
  const included = includedFor === shownKey;
  const include = (next: boolean): void => setIncludedFor(next ? shownKey : null);
  const left = React.useMemo(() => {
    const source = JSON.parse(shownKey) as PictureSource | null;
    return source ? picturePrivacy(document, pageId, source).left : [];
  }, [document, pageId, shownKey]);
  React.useEffect(() => () => running.current?.cancel(), []);

  const run: RowExportState["run"] = (source, row, name, index) => {
    if (running.current) return;
    const privacy = included ? null : picturePrivacy(document, pageId, source);
    if (privacy && !privacy.source) {
      setStatus({ text: t("exportRows.private", { name }), isError: true });
      return;
    }
    const { request, prefix, suffix } = rowRequest(pageId, privacy?.source ?? source, row);
    const drawn = privacy?.document ?? document;
    let cancelled = false;
    let cancelDraw = (): void => {};
    const token = {
      cancel: () => {
        cancelled = true;
        cancelDraw();
      },
    };
    running.current = token;
    setBusy(index);
    setStatus({ text: t("exportRows.drawing", { name }), isError: false });
    const draw = async (): Promise<void> => {
      const assets = await files();
      if (cancelled) return;
      const picture = startPicture({ document: drawn, request, assets });
      cancelDraw = picture.cancel;
      const result = await picture.promise;
      if (cancelled) return;
      if (!result.ok) {
        setStatus(result.cancelled ? null : { text: result.message, isError: true });
        return;
      }
      const fileName = exportFileName({ name, prefix, suffix, extension: request.format, folders: false, fallback: source.kind === "area" ? "area" : "picture" });
      saveFile(fileName, new Blob([new Uint8Array(result.bytes)], { type: PICTURE_MIME_TYPES[request.format] }));
      setStatus({ text: t("picture.saved", { file: fileName }), isError: false });
    };
    void draw()
      .catch(() => {
        if (!cancelled) setStatus({ text: t("exportRows.failed", { name }), isError: true });
      })
      .finally(() => {
        if (running.current !== token) return;
        running.current = null;
        setBusy(null);
      });
  };

  return { busy, status, run, cancel: () => running.current?.cancel(), left, included, include };
}
