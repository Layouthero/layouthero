// V5-F14: "Export all" in Deliver: every export row of the design as one ZIP. The files are listed first, each with
// its folder and name, and with the reason where it will be missing; nothing is drawn before "Download".
import * as React from "react";
import { EXPORT_ZIP_LIMITS, planExportAll, snapshotView, withoutPrivateLayers, type Document } from "@layouthero/core";
import type { MadeEntry } from "@layouthero/export";
import type { RustRenderer } from "@layouthero/renderer";
import { Button } from "../../components/Button.tsx";
import type { LocalProject } from "../../components/LocalProjectContext.ts";
import { coreMessageText } from "../../i18n/coreMessages.ts";
import { useI18n } from "../../i18n/index.ts";
import { layerLabel, pageLabel } from "../../i18n/shownName.ts";
import { storageErrorMessage } from "../../i18n/storageErrors.ts";
import { saveFile } from "../../support/saveFile.ts";
import type { ExportAssetInput } from "../exportAreas.ts";
import { startExportAll, type ExportRun } from "../exportRunner.ts";
import { pictureLossLine } from "../pictureLossLine.ts";
import type { ExportAllRunResult } from "./exportAllRun.ts";
import "./rows.css";

export interface ExportAllCardProps {
  project: LocalProject;
  /** A renderer of the caller's (tests): everything then runs on the page. */
  loadRenderer?: (signal?: AbortSignal) => Promise<RustRenderer>;
  /** The switch of the private layers note; off, they and their names are in no file and in no list. */
  includePrivate?: boolean;
}

export const EXPORT_ALL_FILE = "export-all.zip";

/** A phone has less memory to build a ZIP in. */
const limitsNow = () => (window.matchMedia?.("(pointer: coarse)").matches ? EXPORT_ZIP_LIMITS.touch : EXPORT_ZIP_LIMITS.desktop);

const mebibytes = (bytes: number): number => Math.ceil(bytes / (1024 * 1024));

/** The list as it was shown: "Download" makes exactly these files of exactly this design. */
interface Listed {
  document: Document;
  assets: ExportAssetInput[];
  entries: MadeEntry[];
}

export function ExportAllCard({ project, loadRenderer, includePrivate = false }: ExportAllCardProps): React.ReactElement {
  const { t, tCount } = useI18n();
  const id = React.useId();
  const [listed, setListed] = React.useState<Listed | null>(null);
  const [busy, setBusy] = React.useState<"checking" | "making" | null>(null);
  const [progress, setProgress] = React.useState<{ done: number; total: number } | null>(null);
  const [status, setStatus] = React.useState<{ text: string; isError: boolean } | null>(null);
  const running = React.useRef<ExportRun<ExportAllRunResult> | null>(null);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      running.current?.cancel();
    };
  }, []);

  const exportedDocument = (): Document => {
    const snapshot = snapshotView(project.commands.getSnapshot());
    return includePrivate ? snapshot : withoutPrivateLayers(snapshot).document;
  };
  const current = exportedDocument();
  const count = planExportAll(current).length;
  const limits = limitsNow();

  /** Runs one job; null when it was cancelled, failed or the card is gone, with the words already said. */
  const run = async (input: Listed, check: boolean): Promise<Extract<ExportAllRunResult, { ok: true }> | null> => {
    const job = startExportAll(
      { document: input.document, entries: input.entries, assets: input.assets, limits, check },
      {
        ...(loadRenderer ? { loadRenderer } : {}),
        onProgress: (done, total) => {
          if (mounted.current) setProgress({ done, total });
        },
      },
    );
    running.current = job;
    const result = await job.promise;
    if (!mounted.current) return null;
    if (result.ok) return result;
    if (result.cancelled) setStatus({ text: t("exportAll.cancelled"), isError: false });
    else if (result.over) {
      const { drawn, total, bytes, limit } = result.over;
      setStatus({ text: t("exportAll.tooLarge", { drawn, total, size: mebibytes(bytes), limit: mebibytes(limit) }), isError: true });
    } else setStatus({ text: t("exportAll.failed"), isError: true });
    return null;
  };

  const work = async (kind: "checking" | "making", task: () => Promise<void>): Promise<void> => {
    if (busy) return;
    setBusy(kind);
    setStatus(null);
    try {
      await task();
    } catch {
      if (mounted.current) setStatus({ text: t("exportAll.failed"), isError: true });
    } finally {
      running.current = null;
      if (mounted.current) {
        setBusy(null);
        setProgress(null);
      }
    }
  };

  const list = (said?: string) =>
    work("checking", async () => {
      setListed(null);
      let assets: ExportAssetInput[] = [];
      if (typeof project.session.listAssets === "function") {
        const found = await project.session.listAssets();
        if (!found.ok) {
          if (mounted.current) setStatus({ text: storageErrorMessage(found.error), isError: true });
          return;
        }
        assets = found.value.assets.map((asset) => ({ sha256: asset.sha256, mimeType: asset.mimeType, bytes: asset.bytes }));
      }
      const document = exportedDocument();
      const input = { document, assets, entries: planExportAll(document) };
      const result = await run(input, true);
      if (result?.kind !== "checked") return;
      setListed({ ...input, entries: result.entries });
      if (said) setStatus({ text: said, isError: false });
    });

  const download = (input: Listed) => {
    // Areas are deleted and renamed on the same screen: a list of an older design is made again, not exported.
    if (snapshotView(project.commands.getSnapshot()).manifest.revision !== input.document.manifest.revision) return list(t("exportAll.changed"));
    return work("making", async () => {
      const result = await run(input, false);
      if (result?.kind !== "made") return;
      // A file may turn out to be missing only when it is drawn: the list then says so.
      const reasons = new Map(result.missing.map((entry) => [entry.path, entry.missing]));
      setListed({ ...input, entries: input.entries.map((entry) => (reasons.has(entry.path) ? { ...entry, missing: reasons.get(entry.path)! } : entry)) });
      if (result.files.length === 0) {
        setStatus({ text: t("exportAll.nothing"), isError: true });
        return;
      }
      saveFile(EXPORT_ALL_FILE, new Blob([new Uint8Array(result.zip)], { type: "application/zip" }));
      const saved = tCount("exportAll.saved", result.files.length, { file: EXPORT_ALL_FILE });
      setStatus({ text: result.missing.length > 0 ? `${saved} ${tCount("exportAll.missingCount", result.missing.length)}` : saved, isError: false });
    });
  };

  const missing = listed?.entries.filter((entry) => entry.missing).length ?? 0;
  const tooMany = count > limits.files;

  return (
    <article
      className="lh-deliver-card lh-export-all"
      aria-labelledby={id}
      data-testid="export-all"
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !running.current) return;
        event.preventDefault();
        event.stopPropagation();
        running.current.cancel();
      }}
    >
      <h2 id={id}>{t("exportAll.title")}</h2>
      <p>{t("exportAll.body")}</p>
      {count === 0 ? (
        <p className="lh-hint">{t("exportAll.empty")}</p>
      ) : tooMany ? (
        <p role="alert" className="lh-inspector-status lh-inspector-status--error">
          {t("exportAll.tooMany", { count, limit: limits.files })}
        </p>
      ) : (
        <div className="lh-export-all-actions">
          {/* Once the list is there, "Download" is what comes next. */}
          <Button type="button" variant={listed ? "ghost" : "primary"} disabled={busy !== null} aria-busy={busy === "checking"} onClick={() => void list()}>
            {tCount("exportAll.list", count)}
          </Button>
          {listed ? (
            <Button type="button" variant="primary" disabled={busy !== null || missing === listed.entries.length} aria-busy={busy === "making"} onClick={() => void download(listed)}>
              {t("exportAll.download")}
            </Button>
          ) : null}
          {busy ? (
            <Button type="button" variant="ghost" onClick={() => running.current?.cancel()}>
              {t("picture.cancel")}
            </Button>
          ) : null}
        </div>
      )}
      {busy ? (
        <p role="status" className="lh-inspector-status">
          {busy === "checking" || !progress ? t("exportAll.checking") : t("exportAll.drawing", { done: Math.min(progress.done + 1, progress.total), total: progress.total })}
        </p>
      ) : status ? (
        <p role={status.isError ? "alert" : "status"} className={status.isError ? "lh-inspector-status lh-inspector-status--error" : "lh-inspector-status"}>
          {status.text}
        </p>
      ) : null}
      {listed ? (
        <>
          <p>
            {tCount("exportAll.count", listed.entries.length - missing)}
            {missing > 0 ? ` ${tCount("exportAll.missingCount", missing)}` : ""}
          </p>
          <ul className="lh-export-all-list" data-testid="export-all-list">
            {listed.entries.map((entry) => (
              <li key={entry.path} data-missing={entry.missing ? "" : undefined}>
                <span className="lh-export-all-path">{entry.path}</span>
                <span className="lh-export-all-from">
                  {layerLabel(entry.name)} · {pageLabel(entry.page_name)}
                </span>
                {entry.missing ? <span className="lh-export-all-reason">{t("exportAll.missing", { reason: coreMessageText(entry.missing) })}</span> : null}
                {entry.losses?.map((loss) => (
                  <span key={`${loss.layer} ${loss.what} ${loss.picture}`} className="lh-export-all-reason">
                    {pictureLossLine(t, loss)}
                  </span>
                ))}
                {entry.fontsNotInside ? <span className="lh-export-all-reason">{t("picture.svgFonts")}</span> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </article>
  );
}
