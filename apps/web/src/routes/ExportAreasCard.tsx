import { saveFile } from "../support/saveFile.ts";
import { commandErrorText, unexpectedErrorText } from "../i18n/commandErrors.ts";
import { coreMessageText } from "../i18n/coreMessages.ts";
import { formatBytes } from "../components/formatBytes.ts";
import { formatLocaleNumber } from "../i18n/format.ts";
import { LocaleNumberInput, numberDraft } from "../components/LocaleNumberInput.tsx";
import { writeZip, type ZipEntry } from "../export/zip.ts";
import { storageErrorMessage } from "../i18n/storageErrors.ts";
import * as React from "react";
import {
  createExportAreaCommand,
  nextExportAreaName,
  deleteExportAreaCommand,
  updateExportAreaCommand,
  EXPORT_AREA_SCALES,
  snapshotView,
  withoutPrivateLayers,
  type ExportAreaScale,
  type PictureSource,
} from "@layouthero/core";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../components/Button.tsx";
import { onePiece, useI18n } from "../i18n/index.ts";
import { layerWord, pageLabel } from "../i18n/shownName.ts";
import type { LocalProject } from "../components/LocalProjectContext.ts";
import {
  type ExportAreaRasterFile,
  type ExportAreaWarning,
  type ExportAssetInput,
  type ExportAreaManifest,
} from "../export/exportAreas.ts";
import { ExportFrames } from "./ExportFrames.tsx";
import { PictureExportDialog } from "../export/PictureExportDialog.tsx";
import { startExportAreas, startPdf, type ExportRun, type ExportRunInfo } from "../export/exportRunner.ts";

export interface ExportAreasCardProps {
  project: LocalProject;
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  /** When off, the pictures and the PDF are made from the document with private layers left out. */
  includePrivate?: boolean;
}

interface RunProgress {
  kind: "export" | "pdf";
  done: number;
  total: number;
  areaName: string;
}

interface ExportAreasState {
  files: ExportAreaRasterFile[];
  manifest: ExportAreaManifest;
  manifestText: string;
}

/** The shadows one area cuts: said once, however many layers, scales and files it is about. */
interface ShadowCut {
  areaId: string;
  areaName: string;
  layers: string[];
  scales: number[];
  cut: ShadowWarning["cut"];
}

type ShadowWarning = Extract<ExportAreaWarning, { kind: "shadow-clipped" }>;

function collectCuts(runs: ReadonlyArray<{ scale: number; warnings: readonly ExportAreaWarning[] }>): ShadowCut[] {
  const cuts = new Map<string, ShadowCut>();
  for (const { scale, warnings } of runs) {
    for (const warning of warnings) {
      if (warning.kind !== "shadow-clipped") continue;
      const known = cuts.get(warning.areaId) ?? { areaId: warning.areaId, areaName: warning.areaName, layers: [], scales: [], cut: { left: 0, top: 0, right: 0, bottom: 0 } };
      if (!known.layers.includes(warning.nodeName)) known.layers.push(warning.nodeName);
      if (!known.scales.includes(scale)) known.scales.push(scale);
      for (const side of ["left", "top", "right", "bottom"] as const) known.cut[side] = Math.max(known.cut[side], warning.cut[side]);
      cuts.set(warning.areaId, known);
    }
  }
  return [...cuts.values()];
}

/** The layers one area is saved without, said once for all its scales. */
function collectLeftOut(runs: ReadonlyArray<{ warnings: readonly ExportAreaWarning[] }>): Array<{ areaId: string; areaName: string; layers: string[] }> {
  const areas = new Map<string, { areaId: string; areaName: string; layers: string[] }>();
  for (const { warnings } of runs) {
    for (const warning of warnings) {
      if (warning.kind === "layers-left-out") areas.set(warning.areaId, warning);
    }
  }
  return [...areas.values()];
}

const DOWNLOAD_GAP_MS = 150;

function downloadPng(file: ExportAreasState["files"][number]): void {
  // A slash in the name of an area makes a folder in a ZIP; one file on its own cannot have it.
  saveFile(file.fileName.replaceAll("/", "_"), new Blob([new Uint8Array(file.bytes).buffer], { type: file.mimeType }));
}

/** Only the scales the export pipeline supports; anything else falls back to 2×. */
function parseExportScale(raw: string): ExportAreaScale {
  const value = Number(raw);
  return EXPORT_AREA_SCALES.find((option) => option === value) ?? 2;
}

export const ExportAreasCard: React.FC<ExportAreasCardProps> = ({ project, loadRenderer, includePrivate = false }) => {
  const { t, tCount, locale } = useI18n();
  const [document, setDocument] = React.useState(() => snapshotView(project.commands.getSnapshot()));
  // Commands and the list of areas work on the whole document; only what is drawn uses the reduced one.
  const reduced = React.useMemo(() => withoutPrivateLayers(document), [document]);
  const exportDocument = includePrivate ? document : reduced.document;
  const initialPageId = document.manifest.pages[0]?.id.value ?? "";
  const [pageId, setPageId] = React.useState(initialPageId);
  const [name, setName] = React.useState("");
  const [x, setX] = React.useState("0");
  const [y, setY] = React.useState("0");
  const [width, setWidth] = React.useState("120");
  const [height, setHeight] = React.useState("80");
  const [format, setFormat] = React.useState<"png" | "pdf">("png");
  const [scale, setScale] = React.useState<ExportAreaScale>(2);
  const [includeShadows, setIncludeShadows] = React.useState(true);
  const [status, setStatus] = React.useState<{ text: string; isError: boolean } | null>(null);
  /** V5-F14: the area or frame the export window is open for: any format and size of it. */
  const [pictured, setPictured] = React.useState<PictureSource | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const [exported, setExported] = React.useState<ExportAreasState | null>(null);
  const [cuts, setCuts] = React.useState<ShadowCut[]>([]);
  const [leftOut, setLeftOut] = React.useState<ReturnType<typeof collectLeftOut>>([]);
  const [progress, setProgress] = React.useState<RunProgress | null>(null);
  const [runner, setRunner] = React.useState<ExportRunInfo | null>(null);
  // PF23: the run in progress (export or PDF); Cancel and Escape stop it.
  const activeRun = React.useRef<ExportRun<unknown> | null>(null);

  const pages = document.manifest.pages;
  const page = pages.find((item) => item.id.value === pageId) ?? pages[0] ?? null;
  const areas = page?.export_areas ?? [];

  const publish = React.useCallback(
    (nextDocument: ReturnType<typeof snapshotView>) => {
      setDocument(nextDocument);
      const session = project.session;
      if (session && typeof session.markDirty === "function") {
        const points = typeof session.getNamedPoints === "function" ? session.getNamedPoints() : undefined;
        session.markDirty(nextDocument, project.commands.exportHistory(), points);
      }
    },
    [project],
  );

  const createArea = (areaName: string, rect: { x: number; y: number; width: number; height: number }): boolean => {
    if (!page) return false;
    const created = createExportAreaCommand({
      document,
      pageId: page.id.value,
      name: areaName || nextExportAreaName(document, page.id.value, t("exportAreas.defaultName")),
      rect,
    });
    if (!created.ok) {
      setStatus({ text: coreMessageText(created.message), isError: true });
      return false;
    }
    const applied = project.commands.applyBatch(created.batch);
    if (!applied.ok) {
      setStatus({ text: commandErrorText(applied.error), isError: true });
      return false;
    }
    publish(snapshotView(project.commands.getSnapshot()));
    setStatus({ text: t("exportAreas.msg.added", { name: areaName || t("exportAreas.defaultName") }), isError: false });
    return true;
  };

  const addArea = () => {
    setStatus(null);
    if ([x, y, width, height].some((raw) => Number.isNaN(numberDraft(raw, locale)))) {
      setStatus({ text: t("number.invalid"), isError: true });
      return;
    }
    const rect = { x: numberDraft(x, locale), y: numberDraft(y, locale), width: numberDraft(width, locale), height: numberDraft(height, locale) };
    if (createArea(name.trim(), rect)) setName("");
  };

  /** The frames of the page, each one a picture that is one press away. From the reduced document, so a frame
   *  that is left out is not offered when the choice is off, and its picture is drawn from the same document. */
  const exportPage = exportDocument.manifest.pages.find((item) => item.id.value === pageId) ?? null;
  const frames = (exportPage?.ordered_root_ids ?? []).flatMap((id) => {
    const node = exportPage?.nodes.find((item) => item.id.value === id.value);
    if (!node || node.kind !== "frame" || !node.visible) return [];
    const left = Math.floor(node.geometry.x);
    const top = Math.floor(node.geometry.y);
    const rect = { x: left, y: top, width: Math.ceil(node.geometry.x + node.geometry.width) - left, height: Math.ceil(node.geometry.y + node.geometry.height) - top };
    if (rect.width <= 0 || rect.height <= 0) return [];
    const added = areas.find((area) => area.rect.x === rect.x && area.rect.y === rect.y && area.rect.width === rect.width && area.rect.height === rect.height)?.id.value;
    return [{ id: id.value, name: node.name.trim(), rect, added }];
  });

  const removeArea = (areaId: string) => {
    if (!page) return;
    setStatus(null);
    const built = deleteExportAreaCommand({ document, pageId: page.id.value, areaId });
    if (!built.ok) {
      setStatus({ text: coreMessageText(built.message), isError: true });
      return;
    }
    const applied = project.commands.applyBatch(built.batch);
    if (!applied.ok) {
      setStatus({ text: commandErrorText(applied.error), isError: true });
      return;
    }
    const next = snapshotView(project.commands.getSnapshot());
    publish(next);
    setStatus({ text: t("exportAreas.msg.removed"), isError: false });
  };

  const enlargeArea = ({ areaId, areaName, cut }: ShadowCut) => {
    const area = areas.find((item) => item.id.value === areaId);
    if (!page || !area) return;
    const { rect } = area;
    const built = updateExportAreaCommand({
      document,
      pageId: page.id.value,
      areaId,
      rect: { x: rect.x - cut.left, y: rect.y - cut.top, width: rect.width + cut.left + cut.right, height: rect.height + cut.top + cut.bottom },
    });
    if (!built.ok) {
      setStatus({ text: coreMessageText(built.message), isError: true });
      return;
    }
    const applied = project.commands.applyBatch(built.batch);
    if (!applied.ok) {
      setStatus({ text: commandErrorText(applied.error), isError: true });
      return;
    }
    publish(snapshotView(project.commands.getSnapshot()));
    setCuts((prev) => prev.filter((item) => item.areaId !== areaId));
    // The files on the list show the smaller area.
    setExported(null);
    setStatus({ text: t("exportAreas.msg.enlarged", { name: areaName }), isError: false });
  };

  // A change of the choice takes away files made before, and stops a run in progress.
  React.useEffect(() => {
    activeRun.current?.cancel();
    setExported(null);
    setCuts([]);
    setLeftOut([]);
    setProgress(null);
    setExporting(false);
    // Only the choice clears the files; the first run of the effect has nothing to clear.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includePrivate]);

  // Rendering may finish after the card unmounts; never set state then.
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      activeRun.current?.cancel();
    };
  }, []);

  // The choice as it stands now, for runs that awaited while it changed: a run that started
  // under one choice must not save a file made for the other one.
  const includePrivateRef = React.useRef(includePrivate);
  includePrivateRef.current = includePrivate;
  const choiceChanged = (startedWith: boolean) => includePrivateRef.current !== startedWith;

  const cancelRun = () => activeRun.current?.cancel();
  /** One page per area, in the order of the list; the page is the area's 1x size, the chosen scale is how sharp it is. */
  const downloadPdf = async (files: ExportAreasState["files"], startedWith: boolean) => {
    if (choiceChanged(startedWith)) return;
    const run = startPdf(
      files.map((file) => ({ png: file.bytes, widthPx: file.width / file.scale, heightPx: file.height / file.scale })),
      {
        onProgress: (done, total) => {
          if (mounted.current) setProgress({ kind: "pdf", done, total, areaName: "" });
        },
      },
    );
    activeRun.current = run;
    setRunner({ ...run.info });
    setProgress({ kind: "pdf", done: 0, total: files.length, areaName: "" });
    const failed = (message: string) => setStatus({ text: t("exportAreas.msg.pdfFailed", { message }), isError: true });
    try {
      const result = await run.promise;
      if (!mounted.current) return;
      if (result.ok) {
        if (choiceChanged(startedWith)) return;
        saveFile("export-areas.pdf", new Blob([new Uint8Array(result.bytes).buffer], { type: "application/pdf" }));
        setStatus({ text: tCount("exportAreas.msg.pdfReady", files.length), isError: false });
      } else if (result.cancelled) {
        setStatus({ text: t("exportAreas.pdfErr.cancelled"), isError: false });
      } else {
        failed(result.code === "failed" ? unexpectedErrorText() : t(`exportAreas.pdfErr.${result.code}`));
      }
    } catch {
      if (mounted.current) failed(unexpectedErrorText());
    } finally {
      if (activeRun.current === run) activeRun.current = null;
    }
  };

  // D34: image fills and layers need the stored asset bytes. A failed read stops the export.
  const loadAssets = async (): Promise<ExportAssetInput[] | null> => {
    if (typeof project.session.listAssets !== "function") return [];
    const listed = await project.session.listAssets();
    if (!listed.ok) {
      if (mounted.current) {
        setStatus({ text: t("exportAreas.msg.renderFailed", { message: storageErrorMessage(listed.error) }), isError: true });
      }
      return null;
    }
    return listed.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes }));
  };

  // X.08: every area at 1x, 2x and 3x in one archive. A scale too large for one PNG is left out and named;
  // after any other error nothing is downloaded.
  const downloadPackage = async () => {
    if (!page) return;
    const startedWith = includePrivateRef.current;
    setStatus(null);
    setExporting(true);
    try {
      const assets = await loadAssets();
      if (!assets || choiceChanged(startedWith)) return;
      const entries: ZipEntry[] = [];
      const skipped: ExportAreaScale[] = [];
      const notes = new Set<string>();
      const runs: Array<{ scale: number; warnings: ExportAreaWarning[] }> = [];
      for (const packageScale of [1, 2, 3] as const) {
        const run = startExportAreas(
          { document: exportDocument, pageId: page.id.value, scale: packageScale, assets, includeShadows },
          {
            ...(loadRenderer ? { loadRenderer } : {}),
            onProgress: (next) => {
              if (mounted.current) setProgress({ kind: "export", ...next });
            },
          },
        );
        activeRun.current = run;
        setRunner({ ...run.info });
        const result = await run.promise;
        if (!mounted.current || choiceChanged(startedWith)) return;
        if (!result.ok && result.tooLarge && entries.length > 0) {
          skipped.push(packageScale);
          notes.add(result.error);
          continue;
        }
        if (!result.ok) {
          setStatus({ text: result.error, isError: !result.cancelled });
          return;
        }
        runs.push({ scale: packageScale, warnings: result.warnings });
        for (const file of result.files) {
          entries.push({ path: file.fileName.replace(/\.png$/i, `@${packageScale}x.png`), bytes: file.bytes });
        }
      }
      if (choiceChanged(startedWith)) return;
      saveFile("export-areas-1x-3x.zip", new Blob([new Uint8Array(writeZip(entries)).buffer], { type: "application/zip" }));
      const count = entries.length;
      const scales = skipped.map((item) => `${item}×`).join(", ");
      const ready = skipped.length > 0 ? tCount("exportAreas.msg.packagePartial", count, { scales }) : tCount("exportAreas.msg.packageReady", count);
      setCuts(collectCuts(runs));
      setLeftOut(collectLeftOut(runs));
      setStatus({ text: [ready, ...notes].join(" "), isError: false });
    } catch {
      if (mounted.current) {
        setStatus({ text: t("exportAreas.msg.renderFailed", { message: unexpectedErrorText() }), isError: true });
      }
    } finally {
      activeRun.current = null;
      if (mounted.current) {
        setExporting(false);
        setProgress(null);
      }
    }
  };

  /** Makes every area of the list and saves it: a PNG each, or one PDF. */
  const take = async () => {
    if (!page) return;
    const startedWith = includePrivateRef.current;
    setStatus(null);
    setExporting(true);
    let run: ExportRun<Awaited<ReturnType<typeof startExportAreas>["promise"]>> | null = null;
    try {
      const assets = await loadAssets();
      if (!assets || choiceChanged(startedWith)) return;
      const total = areas.length;
      run = startExportAreas(
        { document: exportDocument, pageId: page.id.value, scale, assets, includeShadows },
        {
          ...(loadRenderer ? { loadRenderer } : {}),
          onProgress: (next) => {
            if (mounted.current) setProgress({ kind: "export", ...next });
          },
        },
      );
      activeRun.current = run;
      setRunner({ ...run.info });
      setProgress({ kind: "export", done: 0, total, areaName: areas[0]?.name ?? "" });
      const result = await run.promise;
      if (!mounted.current || choiceChanged(startedWith)) return;
      setRunner({ ...run.info });
      if (!result.ok) {
        setStatus({ text: result.error, isError: !result.cancelled });
        return;
      }
      setCuts(collectCuts([{ scale, warnings: result.warnings }]));
      setLeftOut(collectLeftOut([result]));
      if (format === "pdf") {
        await downloadPdf(result.files, startedWith);
        return;
      }
      setExported({
        files: result.files,
        manifest: result.manifest,
        manifestText: result.manifestText,
      });
      for (const [index, file] of result.files.entries()) {
        if (choiceChanged(startedWith)) return;
        // A browser drops some of the files that start in the same moment.
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS));
        if (choiceChanged(startedWith)) return;
        downloadPng(file);
      }
      if (!mounted.current) return;
      setStatus({ text: tCount("exportAreas.msg.exported", result.files.length, { scale: formatLocaleNumber(scale, locale) }), isError: false });
    } catch (cause) {
      if (!mounted.current) return;
      setStatus({
        text: t("exportAreas.msg.renderFailed", { message: unexpectedErrorText() }),
        isError: true,
      });
    } finally {
      if (run && activeRun.current === run) activeRun.current = null;
      if (mounted.current) {
        setExporting(false);
        setProgress(null);
      }
    }
  };

  const busy = exporting;
  const progressText = progress
    ? progress.kind === "pdf"
      ? t("exportAreas.progress.pdfText", { done: progress.done, total: progress.total })
      : progress.done >= progress.total
        ? t("exportAreas.progress.done", { done: progress.done, total: progress.total })
        : t("exportAreas.progress.text", { done: progress.done + 1, total: progress.total, areaName: progress.areaName })
    : "";

  return (
    <article
      className="lh-deliver-card"
      aria-labelledby="deliver-export-areas-heading"
      data-testid="export-areas-card"
      onKeyDown={(event) => {
        if (event.key === "Escape" && busy && activeRun.current) {
          event.stopPropagation();
          cancelRun();
        }
      }}
    >
      <h2 id="deliver-export-areas-heading">{t("exportAreas.title")}</h2>
      {page && pictured && (pictured.kind === "area" ? areas.some((area) => area.id.value === pictured.area_id) : frames.some((frame) => pictured.layer_ids.includes(frame.id))) ? (
        <PictureExportDialog
          document={document}
          pageId={page.id.value}
          source={pictured}
          includePrivate={includePrivate}
          assets={async () => {
            const stored = await loadAssets();
            // The card says what went wrong with the storage; the window draws nothing that lacks a file.
            return stored ?? [];
          }}
          onClose={() => setPictured(null)}
        />
      ) : null}
      {/* Seen from 481 px up: on a phone the line by the buttons says the same. */}
      <p className="lh-export-areas-intro">{t("exportAreas.intro")}</p>
      <div className="lh-export-areas">
      <div className="lh-export-areas-what">
      {pages.length > 1 ? (
        <div className="lh-inspector-field">
          <label htmlFor="export-area-page">{t("exportAreas.page")}</label>
          <select
            id="export-area-page"
            className="lh-inspector-input"
            title={page ? onePiece(pageLabel(page.name)) : ""}
            value={page?.id.value ?? ""}
            onChange={(event) => {
              setPageId(event.currentTarget.value);
              setExported(null);
            }}
          >
            {pages.map((item) => (
              <option key={item.id.value} value={item.id.value}>
                {onePiece(pageLabel(item.name))}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {frames.length > 0 ? (
        <ExportFrames
          key={String(includePrivate)}
          project={project}
          frames={frames}
          reduce={includePrivate ? undefined : (document) => withoutPrivateLayers(document).document}
          onPress={(frame) => {
            if (frame.added) return removeArea(frame.added);
            setStatus(null);
            createArea(frame.name, frame.rect);
          }}
          onPicture={(frame) => setPictured({ kind: "layers", layer_ids: [frame.id] })}
        />
      ) : null}
      {areas.length === 0 ? null : (
        <ul className="lh-export-files" aria-label={t("exportAreas.title")} data-testid="export-area-list">
          {areas.map((area) => (
            <li key={area.id.value}>
              <span className="lh-layer-name">{onePiece(area.name)}</span>
              <span className="lh-export-meta">
                {area.rect.x}, {area.rect.y} · {`${area.rect.width}\u00a0×\u00a0${area.rect.height}`}
              </span>
              {/* One cell of the row for both, or the second goes to a row of its own. */}
              <span className="lh-export-area-actions">
                <Button variant="ghost" size="compact" aria-haspopup="dialog" aria-label={t("exportAreas.pictureLabel", { name: area.name })} onClick={() => setPictured({ kind: "area", area_id: area.id.value })}>
                  {t("exportAreas.picture")}
                </Button>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("exportAreas.removeLabel", { name: area.name })}
                  onClick={() => removeArea(area.id.value)}
                >
                  {t("sections.delete")}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <details className="lh-export-single" open={frames.length === 0 || undefined}>
        <summary>{t("exportAreas.own")}</summary>
        <div className="lh-export-area-form">
          <div className="lh-inspector-field">
            <label htmlFor="export-area-name">{t("exportAreas.name")}</label>
            <input
              id="export-area-name"
              className="lh-inspector-input"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor="export-area-x">X</label>
            <LocaleNumberInput
              id="export-area-x"
              className="lh-inspector-input"
              value={x}
              onChange={setX}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor="export-area-y">Y</label>
            <LocaleNumberInput
              id="export-area-y"
              className="lh-inspector-input"
              value={y}
              onChange={setY}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor="export-area-width">{t("inspector.width")}</label>
            <LocaleNumberInput
              id="export-area-width"
              className="lh-inspector-input"
              value={width}
              onChange={setWidth}
            />
          </div>
          <div className="lh-inspector-field">
            <label htmlFor="export-area-height">{t("inspector.height")}</label>
            <LocaleNumberInput
              id="export-area-height"
              className="lh-inspector-input"
              value={height}
              onChange={setHeight}
            />
          </div>
          <Button variant="ghost" disabled={!page} onClick={addArea}>
            {t("exportAreas.add")}
          </Button>
        </div>
      </details>
      </div>
      {/* How the pictures are made and the way to take them stand beside the pictures, not under the last of them. */}
      <div className="lh-export-areas-how">
      <div className="lh-inspector-field">
        <span className="lh-field-name" id="export-area-format">{t("exportAreas.format")}</span>
        <div className="lh-segmented" role="group" aria-labelledby="export-area-format" data-testid="export-area-format">
          {(["png", "pdf"] as const).map((option) => (
            <button key={option} type="button" aria-pressed={option === format} disabled={busy} onClick={() => { setFormat(option); setStatus(null); }}>
              {option.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="lh-inspector-field">
        <label htmlFor="export-area-scale">{t("exportAreas.scale")}</label>
        <select
          id="export-area-scale"
          className="lh-inspector-input"
          value={scale}
          onChange={(event) => setScale(parseExportScale(event.currentTarget.value))}
        >
          {EXPORT_AREA_SCALES.map((option) => (
            <option key={option} value={option}>
              {onePiece(`${formatLocaleNumber(option, locale)}×`)}
            </option>
          ))}
        </select>
      </div>
      <label className="lh-checkbox">
        <input
          type="checkbox"
          data-testid="export-area-shadows"
          checked={includeShadows}
          onChange={(event) => setIncludeShadows(event.currentTarget.checked)}
        />
        {t("exportAreas.includeShadows")}
      </label>
      {format === "pdf" ? <p className="lh-hint" data-testid="export-area-pdf-note">{t("exportAreas.pdfNote")}</p> : null}
      <div className="lh-editor-actions">
        <Button
          variant="primary"
          data-testid="export-area-take"
          disabled={!page || busy || areas.length === 0}
          aria-describedby={areas.length === 0 ? "export-area-empty" : undefined}
          aria-busy={busy}
          onClick={() => void take()}
        >
          {areas.length === 0 ? t(`exportAreas.take.${format}`) : tCount(`exportAreas.take.${format}`, areas.length)}
        </Button>
        {format === "png" ? (
          <Button
            variant="ghost"
            data-testid="export-area-package"
            disabled={!page || busy || areas.length === 0}
            aria-describedby={areas.length === 0 ? "export-area-empty" : undefined}
            onClick={() => void downloadPackage()}
          >
            {t("exportAreas.package")}
          </Button>
        ) : null}
      </div>
      {/* Why the buttons above are off. */}
      {areas.length === 0 ? (
        <p className="lh-hint" id="export-area-empty" data-testid="export-area-empty">
          {t("exportAreas.why")}
        </p>
      ) : null}
      {/* Pictures carry none of what the web download writes (export.elements.1, export.reading.1). */}
      <p className="lh-hint" data-testid="export-area-semantics-note">{t("exportAreas.semanticsNote")}</p>
      {progress ? (
        <div className="lh-export-progress" data-testid="export-area-progress">
          <progress
            max={Math.max(1, progress.total)}
            value={Math.min(progress.done, Math.max(1, progress.total))}
            role="progressbar"
            aria-label={t(progress.kind === "pdf" ? "exportAreas.progress.pdfLabel" : "exportAreas.progress.label")}
            aria-valuemin={0}
            aria-valuemax={Math.max(1, progress.total)}
            aria-valuenow={Math.min(progress.done, Math.max(1, progress.total))}
            aria-valuetext={progressText}
          />
          <span className="lh-export-meta" aria-live="polite">
            {progressText}
          </span>
          <Button
            variant="ghost"
            size="compact"
            data-testid="export-area-cancel"
            aria-label={t(progress.kind === "pdf" ? "exportAreas.cancelPdf" : "exportAreas.cancelExport")}
            onClick={cancelRun}
          >
            {t("exportAreas.cancel")}
          </Button>
        </div>
      ) : null}
      {runner && busy ? (
        <p className="lh-hint" data-testid="export-area-runner" data-runner={runner.runner}>
          {runner.runner === "worker" ? t("exportAreas.runner.worker") : t(`exportAreas.runner.main.${runner.reason ?? "main-thread-requested"}`)}
        </p>
      ) : null}
      {status ? (
        <p
          role={status.isError ? "alert" : "status"}
          className={status.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"}
          data-testid="export-area-status"
        >
          {status.text}
        </p>
      ) : null}
      {leftOut.length > 0 ? (
        <ul className="lh-export-cuts" role="alert" data-testid="export-area-left-out">
          {leftOut.map((item) => (
            <li key={item.areaId}>
              <span>{t("exportAreas.leftOut", { areaName: item.areaName, layers: item.layers.map(layerWord).join(", ") })}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {cuts.length > 0 ? (
        <ul className="lh-export-cuts" data-testid="export-area-cuts">
          {cuts.map((item) => (
            <li key={item.areaId}>
              <span>
                {t("exportAreas.cut", {
                  areaName: item.areaName,
                  layers: item.layers.map(layerWord).join(", "),
                  scales: item.scales.map((value) => `${formatLocaleNumber(value, locale)}×`).join(", "),
                })}
              </span>
              <Button variant="ghost" size="compact" disabled={busy} aria-label={t("exportAreas.enlargeLabel", { name: item.areaName })} onClick={() => enlargeArea(item)}>
                {t("exportAreas.enlarge")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {exported && format === "png" ? (
        <div data-testid="export-area-result">
          <ul className="lh-export-files" aria-label={t("exportAreas.filesLabel")} data-testid="export-area-files">
            {exported.files.map((file) => (
              <li key={file.fileName} data-testid={`export-area-file-${file.fileName}`}>
                <span className="lh-export-path">{file.fileName}</span>
                <span className="lh-export-meta">
                  {onePiece(`${file.width}\u00a0×\u00a0${file.height}`)} PNG · {formatBytes(file.byteSize, locale)} · {onePiece(`${formatLocaleNumber(file.scale, locale)}×`)}
                </span>
                <Button
                  variant="ghost"
                  size="compact"
                  aria-label={t("exportAreas.download", { file: file.fileName })}
                  onClick={() => downloadPng(file)}
                >
                  {t("deliver.downloadShort")}
                </Button>
              </li>
            ))}
          </ul>
          <details className="lh-technical-details">
            <summary>{t("state.technicalDetails")}</summary>
            <pre data-testid="export-area-manifest" className="lh-export-manifest">
              {exported.manifestText}
            </pre>
            <Button
              variant="ghost"
              size="compact"
              onClick={() =>
                saveFile(
                  "export-areas-manifest.json",
                  new Blob([exported.manifestText], { type: "application/json;charset=utf-8" }),
                )
              }
            >
              {t("exportAreas.downloadManifest")}
            </Button>
          </details>
        </div>
      ) : null}
      </div>
      </div>
    </article>
  );
};
