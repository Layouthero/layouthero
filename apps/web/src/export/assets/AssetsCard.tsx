// V5-F14: "Assets" in Deliver: every export row, icon and picture of the design once, each with a picture of its
// file, a format and size choice and "Download"; all or a ticked part as one ZIP. The thumbnail is the file itself, so
// where the browser allows it, it can be dragged to the desktop. Nothing is stored in the design.
import * as React from "react";
import { EXPORT_ZIP_LIMITS, gifInfo, snapshotView, withoutPrivateLayers, type Document, type ExportRow } from "@layouthero/core";
import type { MadeFile } from "@layouthero/export/src/assetHandOver";
import { assetExtensions, listAssets, planHandOver, type AssetItem, type HandOverFile } from "@layouthero/export/src/assetPlan";
import { photoMarks, withoutPhotoData, type PhotoMarks } from "@layouthero/export/src/photoBytes";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../../components/Button.tsx";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { useI18n } from "../../i18n/index.ts";
import { layerLabel } from "../../i18n/shownName.ts";
import { coreMessageText } from "../../i18n/coreMessages.ts";
import { storageErrorMessage } from "../../i18n/storageErrors.ts";
import { useNearViewport } from "../../projects/useNearViewport.ts";
import { saveFile } from "../../support/saveFile.ts";
import type { ExportAssetInput } from "../exportAreas.ts";
import { pictureLossLine } from "../pictureLossLine.ts";
import { startAssets, type ExportRun } from "../exportRunner.ts";
import type { AssetsRunResult } from "./assetsRun.ts";
import { ASSET_FORMATS, ASSET_SCALES, assetFileName, assetType, canDragFiles, choiceRows, NO_CHOICE, type AssetChoice } from "./assetChoice.ts";
import "./assets.css";

export interface AssetsCardProps {
  project: LocalProject;
  /** A renderer of the caller's (tests): everything then runs on the page. */
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  /** The switch of the private layers note; off, they and their names are in no file and in no list. */
  includePrivate?: boolean;
}

export const ASSETS_FILE = "assets.zip";
/** Rows shown at once; "Show more" adds as many. */
const PAGE = 100;
/** Thumbnails drawn in one go, and the bytes of them kept. */
const BATCH = 12;
const KEPT_BYTES = 64 * 1024 * 1024;

const UNREAD: PhotoMarks = { place: false, camera: false, extra: true };

const coarseNow = () => window.matchMedia?.("(pointer: coarse)").matches === true;
const mebibytes = (bytes: number): number => Math.ceil(bytes / (1024 * 1024));

/** The file of an item as it was last drawn, shown and dragged. */
interface Drawn {
  signature: string;
  bytes: Uint8Array;
  url: string;
  path: string;
  /** What was said of the file when it was drawn; absent for a picture that goes as it is stored. */
  made?: MadeFile;
}

export function AssetsCard({ project, loadRenderer, includePrivate = false }: AssetsCardProps): React.ReactElement {
  const { t, tCount } = useI18n();
  const id = React.useId();
  const { near, observe } = useNearViewport();
  const open = near.has("card");
  const current = snapshotView(project.commands.getSnapshot());
  const revision = current.manifest.revision;

  const [stored, setStored] = React.useState<ExportAssetInput[] | null>(null);
  const [unticked, setUnticked] = React.useState<ReadonlySet<string>>(() => new Set());
  const [choices, setChoices] = React.useState<ReadonlyMap<string, AssetChoice>>(() => new Map());
  const [shown, setShown] = React.useState(PAGE);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<{ text: string; isError: boolean } | null>(null);
  /** The files of the last download that do not hold everything as it is in the design. */
  const [saidOf, setSaidOf] = React.useState<readonly MadeFile[]>([]);
  const [drawn, setDrawn] = React.useState<ReadonlyMap<string, Drawn>>(() => new Map());
  const [drawing, setDrawing] = React.useState(false);

  const running = React.useRef<ExportRun<AssetsRunResult> | null>(null);
  const thumbs = React.useRef<ExportRun<AssetsRunResult> | null>(null);
  /**
   * Thumbnails that are not made again for this signature: they gave no file, or were let go to stay within
   * `KEPT_BYTES`. A row is near the screen for good once seen, so making one of those again would let another go,
   * and so on without end.
   */
  const failed = React.useRef(new Set<string>());
  const cache = React.useRef(new Map<string, Drawn>());
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    const kept = cache.current;
    return () => {
      mounted.current = false;
      running.current?.cancel();
      thumbs.current?.cancel();
      thumbs.current = null;
      for (const item of kept.values()) URL.revokeObjectURL(item.url);
      kept.clear();
    };
  }, []);

  // The stored files are read when the card is first looked at, and again when the design changed.
  React.useEffect(() => {
    if (!open) return;
    let stale = false;
    void (async () => {
      if (typeof project.session.listAssets !== "function") {
        setStored([]);
        return;
      }
      const found = await project.session.listAssets();
      if (stale || !mounted.current) return;
      if (!found.ok) setStatus({ text: storageErrorMessage(found.error), isError: true });
      else setStored(found.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes })));
    })();
    return () => {
      stale = true;
    };
  }, [open, project.session, revision]);

  // eslint-disable-next-line react-hooks/exhaustive-deps -- a snapshot is one for each revision
  const document: Document = React.useMemo(() => (includePrivate ? current : withoutPrivateLayers(current).document), [revision, includePrivate]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a snapshot is one for each revision
  const items = React.useMemo(() => (open ? listAssets(document, "person") : []), [open, document]);
  const bytesOf = React.useMemo(() => Object.fromEntries((stored ?? []).map((asset) => [asset.sha256, asset.bytes])), [stored]);
  const marks = React.useMemo(() => {
    const found = new Map<string, PhotoMarks>();
    for (const item of items) {
      const bytes = item.asset_ref ? bytesOf[item.asset_ref] : undefined;
      if (!bytes) continue;
      // A file that cannot be read to its end keeps all it has or does not go at all: the person has to be able to say.
      const said = photoMarks(bytes) ?? UNREAD;
      if (said === UNREAD || said.place || said.camera) found.set(item.key, said);
    }
    return found;
  }, [items, bytesOf]);

  const choiceOf = (item: AssetItem): AssetChoice => choices.get(item.key) ?? NO_CHOICE;
  const signature = (item: AssetItem): string => {
    const { format, scale } = choiceOf(item);
    return `${revision} ${format ?? ""} ${scale}`;
  };

  /** The files of some items as they are chosen now, and the design they are drawn from. */
  const plan = (keys: ReadonlySet<string>): { document: Document; files: HandOverFile[] } => {
    const rows = new Map<string, ExportRow[]>();
    for (const [key, choice] of choices) {
      const own = choiceRows(choice);
      if (own) rows.set(key, own);
    }
    return planHandOver(document, { audience: "person", only: keys, rows, extensionOf: assetExtensions(bytesOf) });
  };

  const limits = coarseNow() ? EXPORT_ZIP_LIMITS.touch : EXPORT_ZIP_LIMITS.desktop;
  const startRun = (planned: { document: Document; files: HandOverFile[] }, zip: boolean, onProgress?: (done: number, total: number) => void) =>
    startAssets(
      { ...planned, assets: stored ?? [], limits, zip },
      { ...(loadRenderer ? { loadRenderer } : {}), ...(onProgress ? { onProgress } : {}) },
    );

  const keep = (key: string, value: Drawn): void => {
    const old = cache.current.get(key);
    if (old) URL.revokeObjectURL(old.url);
    cache.current.delete(key);
    cache.current.set(key, value);
    let total = [...cache.current.values()].reduce((sum, item) => sum + item.bytes.byteLength, 0);
    for (const [other, item] of cache.current) {
      if (total <= KEPT_BYTES || other === key) break;
      URL.revokeObjectURL(item.url);
      cache.current.delete(other);
      failed.current.add(`${other} ${item.signature}`);
      total -= item.bytes.byteLength;
    }
    setDrawn(new Map(cache.current));
  };

  const listed = items.slice(0, shown);

  // Thumbnails: the file of each row that was scrolled to. A stored picture that goes as it is needs no engine; the
  // others are drawn a few at a time, never while a download runs.
  React.useEffect(() => {
    if (!stored || busy || drawing) return;
    const wanted = listed.filter((item) => {
      const sign = signature(item);
      return near.has(item.key) && cache.current.get(item.key)?.signature !== sign && !failed.current.has(`${item.key} ${sign}`);
    });
    if (wanted.length === 0) return;
    const asStored = wanted.filter((item) => item.kind === "picture" && !choiceOf(item).format);
    for (const item of asStored) {
      const bytes = bytesOf[item.asset_ref!];
      const copy = bytes && withoutPhotoData(bytes);
      const sign = signature(item);
      if (!copy) {
        failed.current.add(`${item.key} ${sign}`);
        continue;
      }
      const path = `${item.name}.${assetExtensions(bytesOf)(item.asset_ref!)}`;
      keep(item.key, { signature: sign, bytes: copy, url: URL.createObjectURL(new Blob([new Uint8Array(copy)], { type: assetType(path) })), path });
    }
    const batch = wanted.filter((item) => !asStored.includes(item)).slice(0, BATCH);
    if (batch.length === 0) return;
    const signs = new Map(batch.map((item) => [item.key, signature(item)]));
    const planned = plan(new Set(signs.keys()));
    // One file for each item: its first.
    const first = new Map<string, HandOverFile>();
    for (const file of planned.files) if (!first.has(file.key)) first.set(file.key, file);
    const job = startRun({ ...planned, files: [...first.values()] }, false);
    thumbs.current = job;
    setDrawing(true);
    void job.promise
      .catch(() => null)
      .then((result) => {
        if (!mounted.current || thumbs.current !== job) return;
        thumbs.current = null;
        const made = new Map(result?.ok ? result.files.map((file) => [file.path, file.bytes]) : []);
        const said = new Map(result?.ok ? result.made.map((file) => [file.path, file]) : []);
        for (const [key, sign] of signs) {
          const path = first.get(key)?.path;
          const bytes = path ? made.get(path) : undefined;
          if (path && bytes) keep(key, { signature: sign, bytes, url: URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: assetType(path) })), path, made: said.get(path)! });
          else if (!result || result.ok || !result.cancelled) failed.current.add(`${key} ${sign}`);
        }
        setDrawing(false);
      });
  });

  const ticked = items.filter((item) => !unticked.has(item.key));

  const words = (result: Extract<AssetsRunResult, { ok: false }>): { text: string; isError: boolean } => {
    if (result.cancelled) return { text: t("exportAll.cancelled"), isError: false };
    if (result.over) {
      const { drawn: count, total, bytes, limit } = result.over;
      return { text: t("handOver.tooLarge", { drawn: count, total, size: mebibytes(bytes), limit: mebibytes(limit) }), isError: true };
    }
    return { text: t("exportAll.failed"), isError: true };
  };

  /** What a file leaves out or draws another way, in the words of "Export all". */
  const notesOf = (file: MadeFile): string[] => [...(file.losses ?? []).map((loss) => pictureLossLine(t, loss)), ...(file.fontsNotInside ? [t("picture.svgFonts")] : [])];

  /** Makes the files of some items and saves one of them, or one ZIP of all. */
  const download = async (keys: ReadonlySet<string>, asZip: boolean, label: string): Promise<void> => {
    if (busy) return;
    setStatus(null);
    setSaidOf([]);
    const planned = plan(keys);
    const zip = asZip || planned.files.length > 1;
    if (planned.files.length > limits.files) {
      setStatus({ text: t("handOver.tooMany", { count: planned.files.length, limit: limits.files }), isError: true });
      return;
    }
    // The thumbnail of a lone file is that file.
    const only = !zip && planned.files.length === 1 ? items.find((item) => item.key === planned.files[0]!.key) : undefined;
    const ready = only ? cache.current.get(only.key) : undefined;
    if (only && ready && ready.signature === signature(only)) {
      const name = assetFileName(planned.files[0]!.path);
      saveFile(name, new Blob([new Uint8Array(ready.bytes)], { type: assetType(name) }));
      setSaidOf(ready.made ? [ready.made] : []);
      setStatus({ text: t("handOver.saved", { file: name }), isError: false });
      return;
    }
    thumbs.current?.cancel();
    thumbs.current = null;
    setDrawing(false);
    setBusy(label);
    try {
      const job = startRun(planned, zip, (done, total) => {
        if (mounted.current) setStatus({ text: t("exportAll.drawing", { done: Math.min(done + 1, total), total }), isError: false });
      });
      running.current = job;
      const result = await job.promise;
      if (!mounted.current) return;
      if (!result.ok) {
        setStatus(words(result));
        return;
      }
      const missed = result.missing.length > 0 ? ` ${tCount("exportAll.missingCount", result.missing.length)} ${result.missing.map((file) => `${layerLabel(file.name)}: ${coreMessageText(file.reason)}`).join(" ")}` : "";
      if (result.made.length === 0) {
        setStatus({ text: `${t("exportAll.nothing")}${missed}`, isError: true });
        return;
      }
      const name = zip ? ASSETS_FILE : assetFileName(result.files[0]!.path);
      saveFile(name, new Blob([new Uint8Array(zip ? result.zip! : result.files[0]!.bytes)], { type: zip ? "application/zip" : assetType(name) }));
      setSaidOf(result.made);
      setStatus({ text: `${zip ? tCount("exportAll.saved", result.made.length, { file: name }) : t("handOver.saved", { file: name })}${missed}`, isError: false });
    } catch {
      if (mounted.current) setStatus({ text: t("exportAll.failed"), isError: true });
    } finally {
      running.current = null;
      if (mounted.current) setBusy(null);
    }
  };

  const tick = (key: string, on: boolean) =>
    setUnticked((now) => {
      const next = new Set(now);
      if (on) next.delete(key);
      else next.add(key);
      return next;
    });
  const choose = (key: string, change: Partial<AssetChoice>) => setChoices((now) => new Map(now).set(key, { ...(now.get(key) ?? NO_CHOICE), ...change }));

  const drags = canDragFiles(window.navigator.userAgent, coarseNow());
  const kindLine = (item: AssetItem): string => {
    const kind = item.found ? t("handOver.iconFound") : item.kind === "icon" ? t("handOver.icon") : item.kind === "picture" ? t("handOver.picture") : t("handOver.rows");
    const size = `${Math.round(item.width)} × ${Math.round(item.height)}`;
    const bytes = item.asset_ref ? bytesOf[item.asset_ref] : undefined;
    const moves = item.kind === "picture" && bytes ? (gifInfo(bytes)?.frames ?? 0) >= 2 : false;
    return [kind, ...(moves ? [t("handOver.moves")] : []), size, item.page_name, ...(item.uses > 1 ? [tCount("handOver.uses", item.uses)] : [])].join(" · ");
  };
  const ownChoice = (item: AssetItem): string =>
    item.kind === "picture" ? t("handOver.original") : item.kind === "icon" ? "SVG" : t("handOver.asRows", { formats: [...new Set((item.rows ?? []).map((row) => (row.format ?? "png").toUpperCase()))].join(", ") });

  return (
    <article
      ref={observe("card")}
      className="lh-deliver-card lh-hand-over"
      aria-labelledby={id}
      data-testid="assets"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !running.current) return;
        event.preventDefault();
        event.stopPropagation();
        running.current.cancel();
      }}
    >
      <h2 id={id}>{t("handOver.title")}</h2>
      <p>{t("handOver.body")}</p>
      {open && items.length === 0 ? <p className="lh-hint">{t("handOver.empty")}</p> : null}
      {items.length > 0 ? (
        <>
          <div className="lh-hand-over-actions">
            <Button type="button" variant="ghost" onClick={() => setUnticked(unticked.size === 0 ? new Set(items.map((item) => item.key)) : new Set())}>
              {unticked.size === 0 ? t("handOver.selectNone") : t("handOver.selectAll")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={!stored || busy !== null || ticked.length === 0}
              aria-busy={busy === "zip"}
              onClick={() => void download(new Set(ticked.map((item) => item.key)), true, "zip")}
            >
              {ticked.length === items.length ? t("handOver.downloadAll") : tCount("handOver.downloadTicked", ticked.length)}
            </Button>
            {busy ? (
              <Button type="button" variant="ghost" onClick={() => running.current?.cancel()}>
                {t("picture.cancel")}
              </Button>
            ) : null}
          </div>
          {marks.size > 0 ? (
            <p className="lh-hint">{t("handOver.photoData")}</p>
          ) : null}
          {coarseNow() ? null : <p className="lh-hint">{drags ? t("handOver.drag") : t("handOver.noDrag")}</p>}
          {status ? (
            <p role={status.isError ? "alert" : "status"} className={status.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"}>
              {status.text}
            </p>
          ) : null}
          {saidOf.some((file) => notesOf(file).length > 0) ? (
            <ul className="lh-hand-over-said" data-testid="assets-said">
              {saidOf.flatMap((file) =>
                notesOf(file).map((line) => (
                  <li key={`${file.path} ${line}`}>
                    {assetFileName(file.path)}: {line}
                  </li>
                )),
              )}
            </ul>
          ) : null}
          <p className="lh-hint" data-testid="assets-count">{tCount("handOver.count", items.length)}</p>
          <ul className="lh-hand-over-list">
            {listed.map((item) => {
              const picture = drawn.get(item.key);
              const fresh = picture?.signature === signature(item) ? picture : undefined;
              const choice = choiceOf(item);
              const said = marks.get(item.key);
              return (
                <li key={item.key} ref={observe(item.key)} data-asset={item.kind}>
                  <label className="lh-hand-over-tick">
                    <input type="checkbox" checked={!unticked.has(item.key)} aria-label={t("handOver.include", { name: item.name })} onChange={(event) => tick(item.key, event.target.checked)} />
                  </label>
                  <span className="lh-hand-over-thumb">
                    {fresh ? (
                      <img
                        src={fresh.url}
                        alt=""
                        draggable={drags}
                        title={drags ? t("handOver.dragOne") : t("handOver.noDrag")}
                        onDragStart={(event) => {
                          const name = assetFileName(fresh.path);
                          event.dataTransfer.setData("DownloadURL", `${assetType(name)}:${name}:${fresh.url}`);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                      />
                    ) : null}
                  </span>
                  <span className="lh-hand-over-about">
                    <span className="lh-hand-over-name">{layerLabel(item.name)}</span>
                    <span className="lh-hand-over-kind">{kindLine(item)}</span>
                    {item.mark ? <span className="lh-hand-over-mark">{item.mark === "private" ? t("handOver.private") : t("handOver.confidential")}</span> : null}
                    {said?.place ? <span className="lh-hand-over-mark">{t("handOver.hasPlace")}</span> : null}
                    {said?.camera ? <span className="lh-hand-over-mark">{t("handOver.hasCamera")}</span> : null}
                    {(fresh?.made ? notesOf(fresh.made) : []).map((line) => (
                      <span key={line} className="lh-hand-over-kind">
                        {line}
                      </span>
                    ))}
                  </span>
                  <span className="lh-hand-over-controls">
                    <select aria-label={t("handOver.format", { name: item.name })} value={choice.format ?? ""} onChange={(event) => choose(item.key, { format: (event.target.value || null) as AssetChoice["format"] })}>
                      <option value="">{ownChoice(item)}</option>
                      {ASSET_FORMATS.map((format) => (
                        <option key={format} value={format}>
                          {format.toUpperCase()}
                        </option>
                      ))}
                    </select>
                    {choice.format && choice.format !== "svg" ? (
                      <select aria-label={t("handOver.size", { name: item.name })} value={choice.scale} onChange={(event) => choose(item.key, { scale: Number(event.target.value) })}>
                        {ASSET_SCALES.map((scale) => (
                          <option key={scale} value={scale}>
                            {scale}×
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={!stored || busy !== null}
                      aria-busy={busy === item.key}
                      aria-label={t("handOver.downloadOne", { name: item.name })}
                      onClick={() => void download(new Set([item.key]), false, item.key)}
                    >
                      {t("handOver.download")}
                    </Button>
                  </span>
                </li>
              );
            })}
          </ul>
          {items.length > shown ? (
            <Button type="button" variant="ghost" onClick={() => setShown(shown + PAGE)}>
              {t("handOver.showMore", { count: Math.min(PAGE, items.length - shown) })}
            </Button>
          ) : null}
        </>
      ) : null}
    </article>
  );
}
