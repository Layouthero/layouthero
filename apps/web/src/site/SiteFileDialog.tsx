// V5-W03, "Site file": one custom text file beside the exported website pages.
import * as React from "react";
import { MAX_SITE_FILE_BYTES, siteFileByteLength, siteFileTextError, withoutLeadingBom, type Document, type Operation } from "@layouthero/core";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { formatBytes } from "../components/formatBytes.ts";
import { useStateOf } from "../components/useStateOf.ts";
import { commandErrorText } from "../i18n/commandErrors.ts";
import { useI18n } from "../i18n/index.ts";
import { FileButton } from "./fields.tsx";
import { siteBatch, type SiteApply } from "./siteFields.ts";

export interface SiteFileDialogProps {
  /** Path being edited (case-matched), `""` for a new file, or `null` when closed. */
  editingPath: string | null;
  document: Document;
  onApply: SiteApply;
  onClose: () => void;
}

export const SiteFileDialog: React.FC<SiteFileDialogProps> = (props) =>
  props.editingPath === null ? null : <Form key={props.editingPath || "__new__"} {...props} editingPath={props.editingPath} />;

const Form: React.FC<Omit<SiteFileDialogProps, "editingPath"> & { editingPath: string }> = ({ editingPath, document, onApply, onClose }) => {
  const { t, locale } = useI18n();
  const ids = React.useId();
  const isNew = editingPath === "";
  const files = document.manifest.site?.files ?? [];
  const storedFile = isNew ? undefined : files.find((file) => file.path.toLowerCase() === editingPath.toLowerCase());
  const lastStored = React.useRef(storedFile ?? { path: "", text: "" });
  if (storedFile) lastStored.current = storedFile;

  const [path, setPath] = useStateOf(lastStored.current.path, lastStored.current.path);
  const [text, setText] = useStateOf(lastStored.current.text, lastStored.current.text);
  const [error, setError] = React.useState<{ text: string; path?: true; body?: true } | null>(null);
  const [askDiscard, setAskDiscard] = React.useState(false);

  const latest = React.useRef(document);
  latest.current = document;
  const open = React.useRef(true);
  React.useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const deletedMeanwhile = !isNew && storedFile === undefined;
  const cleanText = withoutLeadingBom(text);
  const byteSize = siteFileByteLength(cleanText);
  const dirty = storedFile
    ? path !== storedFile.path || cleanText !== storedFile.text
    : !isNew
      ? path !== lastStored.current.path || cleanText !== lastStored.current.text
      : path !== "" || text !== "";

  const requestClose = () => {
    if (dirty) setAskDiscard(true);
    else onClose();
  };

  const readFromFile = async (file: File) => {
    if (file.size > MAX_SITE_FILE_BYTES) {
      return setError({
        text: t("import.tooLarge", { size: formatBytes(file.size, locale), max: formatBytes(MAX_SITE_FILE_BYTES, locale) }),
      });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!open.current) return;
    if (bytes.byteLength > MAX_SITE_FILE_BYTES) {
      return setError({
        text: t("import.tooLarge", { size: formatBytes(bytes.byteLength, locale), max: formatBytes(MAX_SITE_FILE_BYTES, locale) }),
      });
    }
    let decoded: string;
    try {
      decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return setError({ text: t("siteFile.notUtf8") });
    }
    const nextText = withoutLeadingBom(decoded);
    const textErr = siteFileTextError(nextText, "manifest.site.files.text");
    if (textErr) {
      return setError({ text: commandErrorText({ code: "VALIDATION", message: textErr }) });
    }
    setError(null);
    setText(nextText);
    if (path === "") setPath(file.name);
  };

  const save = (event: React.FormEvent) => {
    event.preventDefault();
    const nextPath = path.trim();
    const nextLower = nextPath.toLowerCase();
    const currentLower = storedFile?.path.toLowerCase() ?? editingPath.toLowerCase();
    if (nextPath !== "" && files.some((file) => file.path.toLowerCase() === nextLower && (isNew || file.path.toLowerCase() !== currentLower))) {
      return setError({ text: t("siteFile.duplicate"), path: true });
    }
    if (storedFile && nextPath === storedFile.path && cleanText === storedFile.text) {
      return onClose();
    }
    const operations: Operation[] =
      storedFile && nextPath !== storedFile.path
        ? [
            { kind: "DeleteSiteFile", path: storedFile.path },
            { kind: "PutSiteFile", path: nextPath, text: cleanText },
          ]
        : [{ kind: "PutSiteFile", path: nextPath, text: cleanText }];

    const result = onApply(siteBatch(latest.current, operations));
    if (!result.ok) {
      const developer = (result.error.details as { developerMessage?: string } | undefined)?.developerMessage ?? result.error.message;
      const isTextError = developer.startsWith("manifest.site.files.text") || developer.includes("bytes in total");
      return setError({
        text: commandErrorText(result.error),
        ...(isTextError ? { body: true } : { path: true }),
      });
    }
    onClose();
  };

  const trimmedPath = path.trim();
  const lowerPath = trimmedPath.toLowerCase();
  const replacesRobots = lowerPath === "robots.txt";
  const replacesSitemap = lowerPath === "sitemap.xml";
  const hasDotPart = trimmedPath.split("/").some((part) => part.length > 1 && part.startsWith("."));
  const runsAsCode = /\.(html?|xhtml|m?js|svg)$/.test(lowerPath);

  const form = `${ids}-form`;
  const pathDescribedBy = error?.path ? `${ids}-error ${ids}-path-hint` : `${ids}-path-hint`;
  const textDescribedBy = error?.body ? `${ids}-error ${ids}-size` : `${ids}-size`;

  return (
    <>
      <ConfirmDialog
        open
        onClose={requestClose}
        title={t("siteFile.title")}
        size="medium"
        actions={
          <>
            <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" onClick={requestClose}>{t("siteFields.cancel")}</button>
            <button type="submit" form={form} className="lh-button lh-button--primary lh-button--comfortable">{t("siteFields.save")}</button>
          </>
        }
      >
        <form id={form} className="lh-site-form" noValidate onSubmit={save}>
          {error ? <p id={`${ids}-error`} className="lh-field-error" role="alert">{error.text}</p> : null}
          {deletedMeanwhile ? <p className="lh-inspector-hint" role="status">{t("siteFile.deletedOutside")}</p> : null}
          <div className="lh-field">
            <label htmlFor={`${ids}-path`}>{t("siteFile.path")}</label>
            <input
              id={`${ids}-path`}
              data-autofocus=""
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={path}
              placeholder="llms.txt"
              aria-describedby={pathDescribedBy}
              aria-invalid={error?.path}
              onChange={(event) => {
                setPath(event.currentTarget.value);
                setError(null);
              }}
            />
            <p id={`${ids}-path-hint`} className="lh-inspector-hint">{t("siteFile.path.hint")}</p>
            {replacesRobots ? <p className="lh-inspector-hint" role="status">{t("exportDiag.siteFileReplacesRobots")}</p> : null}
            {replacesSitemap ? <p className="lh-inspector-hint" role="status">{t("exportDiag.siteFileReplacesSitemap")}</p> : null}
            {hasDotPart ? <p className="lh-inspector-hint" role="status">{t("exportDiag.siteFileDotHidden")}</p> : null}
            {runsAsCode ? <p className="lh-inspector-hint" role="status">{t("siteFile.info.codeRuns")}</p> : null}
          </div>
          <div className="lh-site-row">
            <FileButton label={t("siteFile.read")} onFile={(file) => void readFromFile(file)} />
          </div>
          <div className="lh-field">
            <label htmlFor={`${ids}-text`}>{t("siteFile.text")}</label>
            <textarea
              id={`${ids}-text`}
              className="lh-site-file-text"
              rows={14}
              dir="ltr"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={text}
              aria-describedby={textDescribedBy}
              aria-invalid={error?.body}
              onChange={(event) => {
                setText(event.currentTarget.value);
                setError(null);
              }}
            />
            <p id={`${ids}-size`} className="lh-inspector-hint lh-site-count">
              {t("siteFile.size", { size: formatBytes(byteSize, locale), max: formatBytes(MAX_SITE_FILE_BYTES, locale) })}
            </p>
          </div>
        </form>
      </ConfirmDialog>
      <ConfirmDialog
        open={askDiscard}
        onClose={() => setAskDiscard(false)}
        title={t("siteFile.discardTitle")}
        tone="danger"
        actions={
          <>
            <button type="button" className="lh-button lh-button--ghost lh-button--comfortable" data-autofocus="" onClick={() => setAskDiscard(false)}>
              {t("siteFile.keep")}
            </button>
            <button type="button" className="lh-button lh-button--danger lh-button--comfortable" onClick={() => { setAskDiscard(false); onClose(); }}>
              {t("siteFile.discard")}
            </button>
          </>
        }
      >
        <p>{t("siteFile.discardBody")}</p>
      </ConfirmDialog>
    </>
  );
};
