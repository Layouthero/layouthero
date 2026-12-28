// SE10: the exported page as a person will get it, in a sandboxed frame. The project's text and markup are treated
// as hostile: the frame has an opaque origin, no network, and one script of ours (see packages/export
// previewIsolation). It receives the page and a one-time token, and all it can do to the app is say "loaded".
import * as React from "react";
import { createPreviewSession } from "@layouthero/export";
import { useI18n } from "../i18n/index.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { useSpace } from "../play/usePlayView.ts";
import type { ExportBundle, PageImage } from "./exportBundle.ts";

/** The frame has no network, so images and fonts travel inside the page; beyond this many characters they are left out. */
const MAX_INLINE_CHARS = 32 * 1024 * 1024;

function dataUrl(image: PageImage): string {
  let binary = "";
  for (let i = 0; i < image.bytes.length; i += 0x8000) binary += String.fromCharCode(...image.bytes.subarray(i, i + 0x8000));
  return `data:${image.mimeType};base64,${btoa(binary)}`;
}

export function inlineImages(html: string, images: readonly PageImage[], limit = MAX_INLINE_CHARS): { html: string; skipped: number } {
  let skipped = 0;
  let room = limit;
  for (const image of images) {
    const parts = html.split(image.path);
    if (parts.length === 1) continue;
    const size = Math.ceil(image.bytes.length / 3) * 4 * (parts.length - 1);
    if (!/^(image\/[a-z+]+|font\/(?:ttf|otf))$/.test(image.mimeType) || size > room) {
      skipped += 1;
      continue;
    }
    room -= size;
    html = parts.join(dataUrl(image));
  }
  return { html, skipped };
}

/** On a narrower card than this the page is shown as a phone shows it, not as a small picture of a wide one. */
const LEAST_ROOM_TO_SCALE = 600;

function PreviewFrame({ bundle, html, widths, choice }: { bundle: ExportBundle; html: string; /** Which page is shown, chosen beside what is said about it. */ choice: React.ReactNode; /** The widths the page is made for, from the narrowest. */ widths: readonly number[] }) {
  const { t, locale } = useI18n();
  const place = React.useRef<HTMLElement | null>(null);
  const [placeRef, space] = useSpace(place);
  const roomy = space !== null && space.width >= LEAST_ROOM_TO_SCALE;
  const width = roomy ? (widths.at(-1) ?? 0) : widths.length > 1 ? widths[0]! : 0;
  const scale = space && width > space.width ? space.width / width : null;
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = React.useState(false);
  const { session, attributes, skipped } = React.useMemo(() => {
    const page = inlineImages(html, bundle.images);
    const created = createPreviewSession({
      html: page.html,
      // The preview shows; it has no way to change the project.
      store: { getRevision: () => bundle.revision, applyBatch: () => { throw new Error("the preview is read-only"); } },
    });
    return { session: created, attributes: created.iframeAttributes(), skipped: page.skipped };
  }, [bundle, html]);

  React.useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      // Any window can post here: only this very frame, with its opaque origin and its token, is heard.
      if (event.source === null || event.source !== frame.current?.contentWindow) return;
      if (session.handleMessage({ origin: event.origin, data: event.data }).handled) setReady(true);
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [session]);

  return (
    <>
      <div className="lh-export-preview-bar">
      {choice}
      <p role="status" className="lh-hint" data-testid="export-preview-status" data-ready={ready ? "true" : "false"}>
        {ready ? t("deliver.preview.ready", { revision: bundle.revision }) : t("deliver.preview.loading")}
        {scale !== null ? ` ${t("deliver.preview.scaled", { width: formatLocaleNumber(width, locale), percent: formatLocaleNumber(Math.round(scale * 100), locale) })}` : null}
      </p>
      </div>
      {skipped > 0 ? <p className="lh-hint">{t("deliver.preview.imagesSkipped", { count: skipped })}</p> : null}
      <div className="lh-export-preview" ref={placeRef}>
      <iframe
        ref={frame}
        style={scale !== null && space ? { width: `${width}px`, height: `${space.height / scale}px`, transform: `scale(${scale})` } : undefined}
        data-testid="export-preview"
        title={t("deliver.preview.frame", { revision: bundle.revision })}
        sandbox={attributes.sandbox}
        referrerPolicy="no-referrer"
        srcDoc={attributes.srcdoc}
      />
      </div>
    </>
  );
}

export function ExportPreview({ bundle, pageIndex = 0, pageWidths = [], screen }: {
  bundle: ExportBundle;
  /** The page to begin with. */
  pageIndex?: number;
  /** How wide each page is, in the order of the pages. */
  pageWidths?: readonly number[];
  /** The screen on that page that fits the window: where there is one, it is what is recommended to download. */
  screen?: string;
}) {
  const { t } = useI18n();
  const [chosen, setChosen] = React.useState("");
  // One HTML file per page of the project, in the order of its pages.
  const pages = [
    ...bundle.files.filter((file) => file.kind === "html").map((file, index) => ({ key: file.path, name: file.pageName || file.path, html: file.text ?? "", screen: "", widths: pageWidths.slice(index, index + 1) })),
    ...bundle.fitted.pages.map((file) => ({ key: `fit/${file.path}`, name: t("deliver.preview.fitted", { name: file.screen }), html: file.html, screen: file.screen, widths: bundle.fitted.screens.find((item) => item.name === file.screen)?.variants.map((variant) => variant.width) ?? [] })),
  ];
  const page = pages.find((item) => item.key === chosen) ?? (screen ? pages.find((item) => item.screen === screen) : undefined) ?? pages[pageIndex] ?? pages[0];
  return (
    <PreviewFrame
      key={page?.key}
      bundle={bundle}
      html={page?.html ?? ""}
      widths={page?.widths ?? []}
      choice={pages.length > 1 ? (
        <label className="lh-code-layer lh-export-page">
          <span>{t("deliver.preview.page")}</span>
          <select className="lh-inspector-input" value={page?.key} title={page?.name} onChange={(event) => setChosen(event.currentTarget.value)}>
            {pages.map((item) => (
              <option key={item.key} value={item.key}>
                {item.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    />
  );
}
